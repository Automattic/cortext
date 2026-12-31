<?php
/**
 * What it takes to turn a Markdown file into a document, whichever way the
 * file gets here: brought in once, or kept in a folder.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\Abilities\Abilities;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;
use WP_Error;

final class FileReading {

	/**
	 * Front matter entries that say something about the document itself, so
	 * none is a property.
	 */
	public const RESERVED = array( 'id', 'cortext_id', 'title', 'created', 'author', 'icon', 'cover', 'published', 'draft', 'archived', 'frozen', 'singular', 'kind_of', 'layout' );

	/**
	 * What to ask back when saving. The whole document would render its text,
	 * and WordPress asks other sites about the addresses in it to do so.
	 */
	private const ONLY_ID = array( '_fields' => 'id' );

	/**
	 * Whether a file holds text.
	 *
	 * @param string $contents What the file holds.
	 */
	public static function is_text( string $contents ): bool {
		return ! str_contains( $contents, "\0" ) && mb_check_encoding( $contents, 'UTF-8' );
	}

	/**
	 * Runs something with HTML cleaned as for someone who can't post any
	 * HTML, whoever is asking: the file may be anyone's.
	 *
	 * @template T
	 * @param callable():T $callback What to run.
	 * @return T
	 */
	public static function with_clean_html( callable $callback ) {
		$clean = static fn( array $caps, string $cap ): array => 'unfiltered_html' === $cap ? array( 'do_not_allow' ) : $caps;
		add_filter( 'map_meta_cap', $clean, 10, 2 );
		kses_init();
		try {
			return $callback();
		} finally {
			remove_filter( 'map_meta_cap', $clean, 10 );
			kses_init();
		}
	}

	/**
	 * An icon in a file as it's stored, or empty when it isn't one. A bare
	 * emoji, as other apps write it, is one too.
	 *
	 * @param mixed $icon The entry.
	 */
	public static function icon( $icon ): string {
		if ( is_string( $icon ) && preg_match( '/^[^\p{L}\p{N}\p{P}\s]+$/u', $icon ) ) {
			$icon = array(
				'type'  => 'emoji',
				'value' => $icon,
			);
		}
		if ( ! is_array( $icon ) ) {
			return '';
		}
		if ( 'image' === ( $icon['type'] ?? '' ) ) {
			$icon = array(
				'type' => 'image',
				'id'   => self::image( $icon['url'] ?? null ),
			);
			if ( 0 === $icon['id'] ) {
				return '';
			}
		}
		return DocumentIdentity::sanitize( (string) wp_json_encode( $icon, JSON_UNESCAPED_UNICODE ) );
	}

	/**
	 * The image in Cortext an address in a file is for, or 0.
	 *
	 * @param mixed $url Address.
	 */
	public static function image( $url ): int {
		$id = is_string( $url ) ? Uploads::of_url( $url ) : 0;
		return $id > 0 && wp_attachment_is_image( $id ) && current_user_can( 'read_post', $id ) ? $id : 0;
	}

	/**
	 * Adds an empty private document, in a collection or under a page.
	 *
	 * @param string $title  Title.
	 * @param int    $holder Collection or page it goes in, or 0 for neither.
	 * @return int|WP_Error Its ID.
	 */
	public static function insert( string $title, int $holder ) {
		$place   = Document::is_collection( $holder ) ? 'cortext_trait' : 'parent';
		$created = Abilities::dispatch(
			'POST',
			'/wp/v2/crtxt_documents',
			self::ONLY_ID + array(
				'title'  => $title,
				'status' => 'private',
				$place   => $holder,
			)
		);
		return is_wp_error( $created ) ? $created : (int) $created['id'];
	}

	/**
	 * Block markup for the body of a file, cleaned and ready to save.
	 *
	 * @param string           $body     Markdown, without front matter.
	 * @param MarkdownToBlocks $reader   Reads the Markdown.
	 * @param bool             $has_icon Whether the document has an icon.
	 * @param bool             $has_cover Whether it has a cover.
	 * @param string           $title    Title a first heading is dropped for
	 *                                   when it only repeats it, or empty to
	 *                                   keep every heading.
	 */
	public static function content( string $body, MarkdownToBlocks $reader, bool $has_icon = false, bool $has_cover = false, string $title = '' ): string {
		$blocks = $reader->convert( '' === $title ? $body : self::without_title( $body, $title ) );
		return self::clean( Blocks::normalize( DocumentIdentity::with_identity_blocks( $blocks, $has_icon, $has_cover ) ) );
	}

	/**
	 * A body without the heading it opens with, when that heading says the
	 * title again and nothing else.
	 *
	 * @param string $body  Markdown.
	 * @param string $title Title.
	 */
	private static function without_title( string $body, string $title ): string {
		if ( ! preg_match( '/^(?:[ \t]*\R)*(?: {0,3}#[ \t]+([^\r\n]+?)(?:[ \t]+#+)?[ \t]*| {0,3}([^\s#>][^\r\n]*?)[ \t]*\R {0,3}=+[ \t]*)(?:\R|$)/', $body, $found ) ) {
			return $body;
		}
		$heading = '' === $found[1] ? $found[2] : $found[1];
		$heading = (string) preg_replace( '/\\\\([[:punct:]])/', '$1', $heading );
		return trim( $title ) === trim( $heading ) ? substr( $body, strlen( $found[0] ) ) : $body;
	}

	/**
	 * Block markup without what its author couldn't post. Block by block,
	 * since cleaning it whole gives up on long documents.
	 *
	 * @param string $content Block markup.
	 */
	public static function clean( string $content ): string {
		return implode(
			"\n\n",
			array_map(
				static fn( string $block ): string => wp_unslash( wp_filter_post_kses( wp_slash( $block ) ) ),
				array_map( 'serialize_block', Blocks::parse( $content ) )
			)
		);
	}

	/**
	 * When a file says its document was created, for the REST API, or null
	 * when it says nothing that reads as a date.
	 *
	 * @param mixed $created The `created` entry.
	 */
	public static function created( $created ): ?string {
		$time = is_string( $created ) && '' !== trim( $created ) ? strtotime( $created ) : false;
		return false === $time ? null : gmdate( 'Y-m-d\TH:i:s', $time );
	}

	/**
	 * Saves what a file says in its document. The content is already clean
	 * (see `content()`).
	 *
	 * @param int                 $id     Document ID.
	 * @param array<string,mixed> $values What to save, as the REST API takes it.
	 * @param int[]               $add    Collections to put it in.
	 * @param int[]               $remove Collections to take it out of.
	 * @return true|WP_Error
	 */
	public static function save( int $id, array $values, array $add = array(), array $remove = array() ) {
		remove_filter( 'content_save_pre', 'wp_filter_post_kses' );
		try {
			if ( array() !== $add || array() !== $remove ) {
				$saved = Abilities::dispatch(
					'PATCH',
					'/cortext/v1/documents/' . $id . '/traits',
					array(
						'add'    => $add,
						'remove' => $remove,
					)
				);
				if ( is_wp_error( $saved ) ) {
					return $saved;
				}
			}
			$saved = array() === $values ? true : Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $id, self::ONLY_ID + $values );
			return is_wp_error( $saved ) ? $saved : true;
		} finally {
			kses_init();
		}
	}
}
