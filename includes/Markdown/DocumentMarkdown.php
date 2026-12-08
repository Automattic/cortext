<?php
/**
 * A document as a Markdown file: front matter for what sits around the
 * text, and the body as Markdown.
 *
 * Collections and property values are front matter entries too, see
 * `Properties`, and so are a collection's own properties, see `Schema`.
 *
 * The locked header blocks every document opens with (cover, icon, title,
 * properties) aren't written; the front matter says whether there's a
 * cover and an icon, and the header comes back from it with
 * `DocumentIdentity::with_identity_blocks()`. A header that isn't the
 * standard one stays in the body, so nothing is lost.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\DocumentIdentity;
use WP_Post;

final class DocumentMarkdown {

	/** Front matter entries that aren't properties. */
	private const RESERVED = array( 'title', 'icon', 'cover', Schema::KEY );

	private BlocksToMarkdown $writer;

	private MarkdownToBlocks $reader;

	public function __construct() {
		$this->writer = new BlocksToMarkdown();
		$this->reader = new MarkdownToBlocks();
	}

	/**
	 * The Markdown file for a document.
	 *
	 * @param WP_Post $post Document.
	 */
	public function to_markdown( WP_Post $post ): string {
		$icon     = (string) get_post_meta( $post->ID, DocumentIdentity::META_KEY, true );
		$cover_id = (int) get_post_thumbnail_id( $post );

		$data = array( 'title' => $post->post_title );
		if ( '' !== $icon ) {
			$data['icon'] = json_decode( $icon, true );
		}
		if ( $cover_id > 0 ) {
			$data['cover'] = (string) wp_get_attachment_url( $cover_id );
		}
		$data  += ( new Properties() )->entries( $post, self::RESERVED );
		$schema = ( new Schema() )->records( $post );
		if ( array() !== $schema ) {
			$data[ Schema::KEY ] = $schema;
		}

		return FrontMatter::compose( $data, $this->writer->convert( $this->body( $post->post_content, '' !== $icon, $cover_id > 0 ) ) );
	}

	/**
	 * What a Markdown file holds for a document: its title, icon and cover
	 * as stored in meta, and its content with the header blocks in place.
	 *
	 * @param string $markdown Markdown file.
	 * @return array{title:string,icon:string,cover:string,content:string,collections:int[],meta:array<string,mixed>,schema:array<int,mixed>}
	 */
	public function from_markdown( string $markdown ): array {
		list( $data, $body ) = FrontMatter::split( $markdown );

		$icon  = is_array( $data['icon'] ?? null ) ? DocumentIdentity::sanitize( (string) wp_json_encode( $data['icon'], JSON_UNESCAPED_UNICODE ) ) : '';
		$cover = is_string( $data['cover'] ?? null ) ? $data['cover'] : '';
		$props = ( new Properties() )->resolve( $data, self::RESERVED );

		return array(
			'collections' => $props['collections'],
			'meta'        => $props['meta'],
			'schema'      => (array) ( $data[ Schema::KEY ] ?? array() ),
			'title'       => is_scalar( $data['title'] ?? null ) ? (string) $data['title'] : '',
			'icon'        => $icon,
			'cover'       => $cover,
			'content'     => Blocks::normalize( DocumentIdentity::with_identity_blocks( $this->reader->convert( $body ), '' !== $icon, '' !== $cover ) ),
		);
	}

	/**
	 * The content without the standard header blocks, or all of it when it
	 * doesn't open with them.
	 *
	 * @param string $content Serialized blocks.
	 * @param bool   $icon    Whether the document has an icon.
	 * @param bool   $cover   Whether the document has a cover.
	 */
	private function body( string $content, bool $icon, bool $cover ): string {
		$header = Blocks::parse( DocumentIdentity::with_identity_blocks( '', $icon, $cover ) );
		$blocks = Blocks::parse( $content );

		$opening = array_map( 'serialize_block', array_slice( $blocks, 0, count( $header ) ) );
		if ( array_map( 'serialize_block', $header ) !== $opening ) {
			return $content;
		}

		return implode( "\n\n", array_map( 'serialize_block', array_slice( $blocks, count( $header ) ) ) );
	}
}
