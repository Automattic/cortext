<?php
/**
 * Mentions as Markdown links between files in a folder.
 *
 * A mention of another document is written as a link to that document's
 * file, relative to the file it's in (`[Dune](../Books/Dune.md)`), so it
 * works in any Markdown editor. Reading a file back, a link to a file of
 * the folder turns into a mention again.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\Mention\Mention;
use Cortext\PostType\Document;

final class Links {

	/** Class the editor puts on mention links. */
	private const MENTION_CLASS = 'cortext-mention';

	/** Address a link to a document's file stands in for on the way to blocks. */
	public const PLACEHOLDER = 'https://cortext.invalid/mention/';

	/** Address a relative link stands in for, so URL cleaning keeps it. */
	private const RELATIVE = 'https://cortext.invalid/relative/';

	/** A mention's address, which `Blocks::same()` leaves out. */
	public const MENTION_HREF = '#(<a class="' . self::MENTION_CLASS . '" data-crtxt-mention="\d+") href="[^"]*"#';

	/**
	 * Links for the file at a path in a folder.
	 *
	 * @param FolderPaths $paths Paths of the folder's documents.
	 * @param string      $from  Path of the file the links are in.
	 * @param string      $was   Where that file was before it moved outside
	 *                           Cortext: its links still point from there.
	 */
	public function __construct( private FolderPaths $paths, private string $from, private string $was = '' ) {}

	/**
	 * The link to a document's file from this file, or null when it has no
	 * file.
	 *
	 * @param int $document_id Document ID.
	 */
	public function href( int $document_id ): ?string {
		$to = $this->paths->stored( $document_id );
		if ( '' === $to ) {
			// Not written yet, as early in a first export: give it the path
			// its file will have, so links don't depend on writing order.
			$post = get_post( $document_id );
			if ( ! $post instanceof \WP_Post || Document::POST_TYPE !== $post->post_type || in_array( $post->post_status, array( 'trash', 'auto-draft' ), true ) ) {
				return null;
			}
			$to = $this->paths->path( $post );
			$this->paths->store( $document_id, $to );
		}
		return implode( '/', array_map( 'rawurlencode', explode( '/', self::relative( $this->from, $to ) ) ) );
	}

	/**
	 * The document a link from this file points at, or 0.
	 *
	 * @param string $href Link address.
	 */
	public function document( string $href ): int {
		if ( ! self::is_relative( $href ) ) {
			return 0;
		}
		$target = rawurldecode( (string) strtok( $href, '#?' ) );
		foreach ( array_filter( array( $this->from, $this->was ) ) as $from ) {
			$path = self::resolve( dirname( $from ), $target );
			$id   = null === $path || ! str_ends_with( $path, '.md' ) ? 0 : $this->paths->document( $path );
			if ( $id > 0 ) {
				return $id;
			}
		}
		return 0;
	}

	/**
	 * The document a wiki link names, the way Markdown editors read it: a
	 * file name, or a path from the folder's root when it has a `/`, with
	 * letter case not counting. When several files share the name, the one
	 * next to this file wins; otherwise it finds nothing.
	 *
	 * @param string $target Target as typed, without `#part` or `|text`.
	 */
	public function wiki( string $target ): int {
		$target = trim( $target );
		if ( '' === $target ) {
			return 0;
		}
		$file = preg_match( '/\.md$/i', $target ) ? $target : $target . '.md';
		if ( str_contains( $target, '/' ) ) {
			return $this->paths->document( ltrim( $file, '/' ) );
		}
		$ids = $this->paths->named( $file );
		if ( 1 === count( $ids ) ) {
			return $ids[0];
		}
		$here = FolderPaths::dir( $this->from );
		$near = $this->paths->document( ( '' === $here ? '' : $here . '/' ) . $file );
		return in_array( $near, $ids, true ) ? $near : 0;
	}

	/**
	 * A Markdown link to a document's file from this file, or null when it
	 * has none.
	 *
	 * @param int $document_id Document ID.
	 */
	public function link( int $document_id ): ?string {
		$href = $this->href( $document_id );
		if ( null === $href ) {
			return null;
		}
		$text = str_replace( array( '\\', '[', ']' ), array( '\\\\', '\\[', '\\]' ), Names::title( $document_id ) );
		return '[' . $text . '](' . $href . ')';
	}

	/**
	 * The text and address of a Markdown link (`[Dune](Books/Dune.md)`)
	 * or a wiki link (`[[Dune]]`), or null for anything else.
	 *
	 * @param string $value Value.
	 * @return array{text:string,href:string}|null
	 */
	public static function parse_link( string $value ): ?array {
		$value = trim( $value );
		if ( preg_match( '/^\[\[([^\]|]+)(?:\|[^\]]*)?\]\]$/', $value, $wiki ) ) {
			return array(
				'text' => trim( $wiki[1] ),
				'href' => '',
			);
		}
		if ( ! preg_match( '/^\[((?:[^\]\\\\]|\\\\.)*)\]\(<?([^)>]*)>?\)$/', $value, $match ) ) {
			return null;
		}
		return array(
			'text' => (string) preg_replace( '/\\\\(.)/', '$1', $match[1] ),
			'href' => trim( $match[2] ),
		);
	}

	/**
	 * Mention markup for a document, as the editor saves it.
	 *
	 * @param int    $document_id Document ID.
	 * @param string $inner       Link text, as HTML.
	 */
	public static function mention( int $document_id, string $inner ): string {
		return self::open_tag( $document_id ) . $inner . '</a>';
	}

	/**
	 * The document a link element's attributes mention, or 0 when it isn't
	 * exactly a mention as the editor saves it.
	 *
	 * @param array<string,string> $attributes Link attributes.
	 */
	public static function mentioned( array $attributes ): int {
		$id = (int) ( $attributes[ Mention::ATTRIBUTE ] ?? 0 );
		if ( $id <= 0 || array( 'class', Mention::ATTRIBUTE, 'href' ) !== array_keys( $attributes ) || self::MENTION_CLASS !== $attributes['class'] ) {
			return 0;
		}
		return $id;
	}

	/**
	 * HTML with links to files of the folder pointed at a placeholder
	 * address per document, which survives the URL cleaning blocks go
	 * through, unlike a relative path.
	 *
	 * @param string $html HTML rendered from Markdown.
	 */
	public function mark( string $html ): string {
		$processor = new \WP_HTML_Tag_Processor( $html );
		while ( $processor->next_tag( 'A' ) ) {
			$href = (string) $processor->get_attribute( 'href' );
			$id   = $this->document( $href );
			if ( $id > 0 ) {
				$processor->set_attribute( 'href', self::PLACEHOLDER . $id );
			} elseif ( self::is_relative( $href ) ) {
				// A link to a file that isn't a document (yet) stays as
				// written.
				$processor->set_attribute( 'href', self::RELATIVE . rawurlencode( $href ) );
			}
		}
		return $processor->get_updated_html();
	}

	/**
	 * Block markup with the placeholder links `mark()` made turned into
	 * mentions. `HtmlToBlocks` writes links as `<a href="…">`.
	 *
	 * @param string $html Serialized blocks.
	 */
	public static function mentions( string $html ): string {
		$html = (string) preg_replace_callback(
			'#<a href="' . preg_quote( self::PLACEHOLDER, '#' ) . '(\d+)">#',
			static fn( array $found ): string => self::open_tag( (int) $found[1] ),
			$html
		);
		return (string) preg_replace_callback(
			'#<a href="' . preg_quote( self::RELATIVE, '#' ) . '([^"]*)">#',
			static fn( array $found ): string => '<a href="' . esc_attr( rawurldecode( $found[1] ) ) . '">',
			$html
		);
	}

	/**
	 * Whether an address is relative: no scheme, not from the root, not
	 * only a fragment or query.
	 *
	 * @param string $href Address.
	 */
	private static function is_relative( string $href ): bool {
		return '' !== $href && ! preg_match( '#^(?:[a-z][a-z0-9+.-]*:|/|\#|\?)#i', $href );
	}

	/**
	 * The opening tag of a mention, as the editor saves it.
	 *
	 * @param int $document_id Document ID.
	 */
	private static function open_tag( int $document_id ): string {
		return '<a class="' . self::MENTION_CLASS . '" ' . Mention::ATTRIBUTE . '="' . $document_id . '" href="' . esc_url( (string) get_permalink( $document_id ) ) . '">';
	}

	/**
	 * A path relative to the folder of another one.
	 *
	 * @param string $from File the link is in.
	 * @param string $to   File the link points at.
	 */
	public static function relative( string $from, string $to ): string {
		$from_parts = array_values( array_filter( explode( '/', dirname( $from ) ), static fn( string $part ): bool => '' !== $part && '.' !== $part ) );
		$to_parts   = explode( '/', $to );
		$shared     = 0;
		$limit      = min( count( $from_parts ), count( $to_parts ) - 1 );
		while ( $shared < $limit && $from_parts[ $shared ] === $to_parts[ $shared ] ) {
			++$shared;
		}
		$from_parts = array_slice( $from_parts, $shared );
		$to_parts   = array_slice( $to_parts, $shared );
		return str_repeat( '../', count( $from_parts ) ) . implode( '/', $to_parts );
	}

	/**
	 * A relative path resolved against a folder, or null when it leaves
	 * the root.
	 *
	 * @param string $dir  Folder, relative to the root.
	 * @param string $path Relative path.
	 */
	public static function resolve( string $dir, string $path ): ?string {
		$parts = array();
		foreach ( explode( '/', ( '.' === $dir ? '' : $dir . '/' ) . $path ) as $part ) {
			if ( '' === $part || '.' === $part ) {
				continue;
			}
			if ( '..' === $part ) {
				if ( array() === $parts ) {
					return null;
				}
				array_pop( $parts );
				continue;
			}
			$parts[] = $part;
		}
		return implode( '/', $parts );
	}
}
