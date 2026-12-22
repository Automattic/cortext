<?php
/**
 * A document as a Markdown file: front matter for what sits around the
 * text, and the body as Markdown.
 *
 * The front matter holds the document's `id` (its stable UUID), title,
 * when it was created (UTC) and by whom, icon, cover, whether it's
 * published, a draft, archived or locked, its collections and
 * property values (see `Properties`), and for a collection its own
 * settings and properties (see `Schema`). Images are referred to by URL,
 * never by attachment ID.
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

use Cortext\Documents;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentFreeze;
use Cortext\PostType\DocumentIdentity;
use Cortext\Taxonomy\TraitHierarchy;
use Cortext\Sync\Identity;
use WP_Post;

final class DocumentMarkdown {

	/** Front matter entries that aren't properties. */
	public const RESERVED = array( 'id', 'title', 'created', 'author', 'icon', 'cover', 'published', 'draft', 'archived', 'frozen', 'singular', 'kind_of', 'layout', Schema::KEY );

	private BlocksToMarkdown $writer;

	private MarkdownToBlocks $reader;

	/**
	 * Mentions become links to the files of `$links`.
	 *
	 * @param Links|null $links Links between the folder's files.
	 */
	public function __construct( private ?Links $links = null ) {
		$this->writer = new BlocksToMarkdown( $links );
		$this->reader = new MarkdownToBlocks( $links );
	}

	/**
	 * The Markdown file for a document. Given the file as it is, the
	 * front matter is laid over it, keeping what Cortext doesn't own (see
	 * `FrontMatter::merge()`).
	 *
	 * @param WP_Post     $post    Document.
	 * @param string|null $current The file as it is, if any.
	 */
	public function to_markdown( WP_Post $post, ?string $current = null ): string {
		$icon     = (string) get_post_meta( $post->ID, DocumentIdentity::META_KEY, true );
		$cover_id = (int) get_post_thumbnail_id( $post );
		$uuid     = ( new Identity() )->ensure_post_uuid( (int) $post->ID );

		$data = array();
		if ( null !== $uuid ) {
			$data['id'] = $uuid;
		}
		$data['title'] = $post->post_title;
		if ( '0000-00-00 00:00:00' !== $post->post_date_gmt ) {
			$data['created'] = mysql2date( 'Y-m-d\TH:i:s\Z', $post->post_date_gmt, false );
		}
		$author = get_userdata( (int) $post->post_author );
		if ( $author ) {
			$data['author'] = $author->user_login;
		}
		if ( '' !== $icon ) {
			$data['icon'] = self::icon_entry( (array) json_decode( $icon, true ) );
		}
		if ( $cover_id > 0 ) {
			$data['cover'] = (string) wp_get_attachment_url( $cover_id );
		}
		// Private is the default; published and draft documents say so.
		if ( 'publish' === $post->post_status ) {
			$data['published'] = true;
		} elseif ( 'draft' === $post->post_status ) {
			$data['draft'] = true;
		}
		if ( Documents::STATUS_ARCHIVED === $post->post_status ) {
			$data['archived'] = true;
		}
		if ( DocumentFreeze::is_frozen( (int) $post->ID ) ) {
			$data['frozen'] = true;
		}
		$data  += $this->collection_settings( (int) $post->ID );
		$data  += ( new Properties( $this->links ) )->entries( $post, self::RESERVED );
		$schema = ( new Schema() )->records( $post );
		if ( array() !== $schema ) {
			$data[ Schema::KEY ] = $schema;
		}

		$body = $this->writer->convert( $this->body( $post->post_content, '' !== $icon, $cover_id > 0 ) );
		if ( null === $current ) {
			return FrontMatter::compose( $data, $body );
		}
		$owned = array_merge( self::RESERVED, array( Properties::TRAITS ), ( new Properties( $this->links ) )->names( $post, self::RESERVED ) );
		return FrontMatter::merge( $current, $data, $owned, $body );
	}

	/**
	 * What a Markdown file holds for a document: its id, title, icon and
	 * cover as stored in meta, whether it's archived, its content with the
	 * header blocks in place, its collections and property meta, and its
	 * own properties' records when it's a collection.
	 *
	 * @param string $markdown Markdown file.
	 * @return array{id:string,title:?string,icon:string,cover:int,archived:bool,content:string,collections:int[],meta:array<string,mixed>,schema:array<int,mixed>,unresolved:string[],frozen:bool,status:string,author:string,created:string,singular:string,kind_of:int[],layout:?array}
	 */
	public function from_markdown( string $markdown ): array {
		list( $data, $body ) = FrontMatter::split( $markdown );

		$icon       = is_array( $data['icon'] ?? null ) ? DocumentIdentity::sanitize( (string) wp_json_encode( self::icon_meta( $data['icon'] ), JSON_UNESCAPED_UNICODE ) ) : '';
		$cover      = is_string( $data['cover'] ?? null ) ? attachment_url_to_postid( $data['cover'] ) : 0;
		$properties = new Properties( $this->links );
		$props      = $properties->resolve( $data, self::RESERVED );

		return array(
			'id'          => Identity::sanitize_uuid( $data['id'] ?? '' ),
			'title'       => is_scalar( $data['title'] ?? null ) ? (string) $data['title'] : null,
			'icon'        => $icon,
			'cover'       => $cover,
			'archived'    => true === ( $data['archived'] ?? false ),
			'content'     => Blocks::normalize( DocumentIdentity::with_identity_blocks( $this->reader->convert( $body ), '' !== $icon, $cover > 0 ) ),
			'collections' => $props['collections'],
			'meta'        => $props['meta'],
			'unresolved'  => $properties->unresolved,
			'schema'      => array_values( (array) ( $data[ Schema::KEY ] ?? array() ) ),
			'frozen'      => true === ( $data['frozen'] ?? false ),
			'status'      => true === ( $data['published'] ?? false ) ? 'publish' : ( true === ( $data['draft'] ?? false ) ? 'draft' : 'private' ),
			'author'      => is_scalar( $data['author'] ?? null ) ? (string) $data['author'] : '',
			'created'     => is_string( $data['created'] ?? null ) && false !== strtotime( $data['created'] ) ? gmdate( 'Y-m-d H:i:s', (int) strtotime( $data['created'] ) ) : '',
			'singular'    => is_scalar( $data['singular'] ?? null ) ? (string) $data['singular'] : '',
			'kind_of'     => array_values( array_filter( array_map( static fn( $title ): int => Names::collection( (string) $title ), (array) ( $data['kind_of'] ?? array() ) ) ) ),
			'layout'      => is_array( $data['layout'] ?? null ) ? References::fields( $data['layout'], false ) : null,
		);
	}

	/**
	 * A collection's own settings: what one of its documents is called,
	 * the collections it's a kind of, by title, and its detail layout.
	 *
	 * @param int $id Document ID.
	 * @return array<string,mixed>
	 */
	private function collection_settings( int $id ): array {
		$settings = array();
		$singular = (string) get_post_meta( $id, Document::SINGULAR_NAME_META, true );
		if ( '' !== $singular ) {
			$settings['singular'] = $singular;
		}
		$parents = TraitHierarchy::parents( $id );
		if ( array() !== $parents ) {
			$settings['kind_of'] = array_map( array( Names::class, 'title' ), $parents );
		}
		$layout = get_post_meta( $id, 'cortext_detail_layout', true );
		if ( is_array( $layout ) && array() !== $layout ) {
			$settings['layout'] = References::fields( $layout, true );
		}
		return $settings;
	}

	/**
	 * An icon as written: an image icon by URL instead of attachment ID.
	 *
	 * @param array<string,mixed> $icon Stored icon.
	 * @return array<string,mixed>
	 */
	private static function icon_entry( array $icon ): array {
		if ( 'image' !== ( $icon['type'] ?? '' ) || ! isset( $icon['id'] ) ) {
			return $icon;
		}
		$url = (string) wp_get_attachment_url( (int) $icon['id'] );
		return '' === $url ? $icon : array(
			'type' => 'image',
			'url'  => $url,
		);
	}

	/**
	 * An icon as stored: an image icon by attachment ID.
	 *
	 * @param array<string,mixed> $icon Icon as written.
	 * @return array<string,mixed>
	 */
	private static function icon_meta( array $icon ): array {
		if ( 'image' !== ( $icon['type'] ?? '' ) || ! isset( $icon['url'] ) ) {
			return $icon;
		}
		return array(
			'type' => 'image',
			'id'   => attachment_url_to_postid( (string) $icon['url'] ),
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
