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
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentFreeze;
use Cortext\PostType\DocumentIdentity;
use Cortext\Taxonomy\TraitHierarchy;
use Cortext\Sync\Identity;
use WP_Post;

final class DocumentMarkdown {

	/** Entry for the document's UUID in a file whose `id` is another app's. */
	private const OTHER_ID = 'cortext_id';

	/** Front matter entries that aren't properties. */
	public const RESERVED = array( 'id', self::OTHER_ID, 'title', 'created', 'author', 'icon', 'cover', 'published', 'draft', 'archived', 'frozen', 'singular', 'kind_of', 'layout', Schema::KEY );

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
	 * @param string[]    $keep    Entries that keep their lines in it,
	 *                             because Cortext couldn't read them.
	 * @param string[]    $drop    Entries that were Cortext's and no longer
	 *                             are, like a property's former name.
	 */
	public function to_markdown( WP_Post $post, ?string $current = null, array $keep = array(), array $drop = array() ): string {
		$icon = '' !== (string) get_post_meta( $post->ID, DocumentIdentity::META_KEY, true );
		$body = $this->writer->convert( $this->body( $post->post_content, $icon, (int) get_post_thumbnail_id( $post ) > 0 ) );
		$data = $this->entries( $post );
		if ( null === $current ) {
			return FrontMatter::compose( $data, $body );
		}
		list( $existing ) = FrontMatter::split( $current );
		if ( isset( $data['id'] ) && 'id' !== self::id_entry( $existing ) ) {
			$data   = array( self::OTHER_ID => $data['id'] ) + $data;
			$keep[] = 'id';
		}
		$properties = new Properties( $this->links );
		$owned      = array_merge( self::RESERVED, array( Properties::TRAITS ), $properties->names( $post, self::RESERVED ), $properties->hidden( $post, self::RESERVED, $existing ), $drop );
		return FrontMatter::merge( $current, array_diff_key( $data, array_flip( $keep ) ), array_diff( $owned, $keep ), $body );
	}

	/**
	 * The document's UUID in a file, or empty.
	 *
	 * @param array<string,mixed> $data Front matter entries.
	 */
	public static function uuid( array $data ): string {
		return Identity::sanitize_uuid( $data[ self::id_entry( $data ) ] ?? '' );
	}

	/**
	 * The entry a file has, or would get, the document's UUID in: `id`,
	 * unless that's another app's, like a number for each file.
	 *
	 * @param array<string,mixed> $data Front matter entries.
	 */
	public static function id_entry( array $data ): string {
		$is_ours = ! isset( $data['id'] ) || '' !== Identity::sanitize_uuid( $data['id'] );
		return $is_ours && ! isset( $data[ self::OTHER_ID ] ) ? 'id' : self::OTHER_ID;
	}

	/**
	 * Fingerprint of what a document itself holds. How its links are
	 * written depends on where other documents are, so it doesn't count.
	 *
	 * @param WP_Post $post Document.
	 */
	public function fingerprint( WP_Post $post ): string {
		return sha1( (string) wp_json_encode( $this->entries( $post, true ) ) . "\n" . Blocks::comparable( $post->post_content ) );
	}

	/**
	 * Fingerprints of a document's values for some entries, to tell later
	 * whether they changed.
	 *
	 * @param WP_Post  $post  Document.
	 * @param string[] $names Entry names.
	 * @return array<string,string>
	 */
	public function value_fingerprints( WP_Post $post, array $names ): array {
		$data  = $this->entries( $post, true );
		$marks = array();
		foreach ( $names as $name ) {
			$marks[ $name ] = sha1( (string) wp_json_encode( $data[ $name ] ?? null ) );
		}
		return $marks;
	}

	/**
	 * A document's front matter entries, in order.
	 *
	 * @param WP_Post $post  Document.
	 * @param bool    $by_id Give collections and relations as document IDs.
	 * @return array<string,mixed>
	 */
	private function entries( WP_Post $post, bool $by_id = false ): array {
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
		// Private is the default; published and draft documents say so, also
		// while they're archived.
		$status = self::status( $post );
		if ( 'publish' === $status ) {
			$data['published'] = true;
		} elseif ( 'draft' === $status ) {
			$data['draft'] = true;
		}
		if ( Documents::STATUS_ARCHIVED === $post->post_status ) {
			$data['archived'] = true;
		}
		if ( DocumentFreeze::is_frozen( (int) $post->ID ) ) {
			$data['frozen'] = true;
		}
		$data  += $this->collection_settings( (int) $post->ID, $by_id );
		$data  += ( new Properties( $this->links ) )->entries( $post, self::RESERVED, $by_id );
		$schema = ( new Schema() )->records( $post );
		if ( array() !== $schema ) {
			$data[ Schema::KEY ] = $schema;
		}
		return $data;
	}

	/**
	 * A document's status as its file has it: `publish`, `draft` or
	 * `private`. A scheduled one is published on the day it was created,
	 * which is still to come. An archived one has the status it goes back to.
	 *
	 * @param WP_Post $post Document.
	 */
	public static function status( WP_Post $post ): string {
		$status = Documents::STATUS_ARCHIVED === $post->post_status ? (string) get_post_meta( $post->ID, ArchiveCascade::STATUS_META, true ) : $post->post_status;
		if ( in_array( $status, array( 'publish', 'future' ), true ) ) {
			return 'publish';
		}
		return in_array( $status, array( 'draft', 'pending' ), true ) ? 'draft' : 'private';
	}

	/**
	 * The status in a file, as `status()` says it.
	 *
	 * @param array<string,mixed> $data Front matter entries.
	 */
	public static function status_in( array $data ): string {
		if ( true === ( $data['published'] ?? false ) ) {
			return 'publish';
		}
		return true === ( $data['draft'] ?? false ) ? 'draft' : 'private';
	}

	/**
	 * What a Markdown file holds for a document: its id, title, icon and
	 * cover as stored in meta, whether it's archived, its content with the
	 * header blocks in place, its collections and property meta, and its
	 * own properties' records when it's a collection. `unread` names the
	 * entries whose value isn't one Cortext could read, like another app's
	 * `published: 2024-03-01`.
	 *
	 * @param string $markdown    Markdown file.
	 * @param int    $document_id The document it's for, if there's one.
	 * @return array{id:string,title:?string,icon:string,cover:int,archived:bool,content:string,collections:int[],meta:array<string,mixed>,schema:array<int,mixed>,unresolved:string[],unread:string[],frozen:bool,status:string,author:string,created:string,singular:string,kind_of:int[],layout:?array}
	 */
	public function from_markdown( string $markdown, int $document_id = 0 ): array {
		list( $data, $body ) = FrontMatter::split( $markdown );

		$icon       = is_array( $data['icon'] ?? null ) ? DocumentIdentity::sanitize( (string) wp_json_encode( self::icon_meta( $data['icon'] ), JSON_UNESCAPED_UNICODE ) ) : '';
		$cover      = is_string( $data['cover'] ?? null ) ? attachment_url_to_postid( $data['cover'] ) : 0;
		$properties = new Properties( $this->links );
		$props      = $properties->resolve( $data, self::RESERVED, $document_id > 0 ? ( new Documents() )->membership_ids( $document_id ) : array() );
		$created    = is_string( $data['created'] ?? null ) && false !== strtotime( $data['created'] ) ? gmdate( 'Y-m-d H:i:s', (int) strtotime( $data['created'] ) ) : '';
		$author     = is_scalar( $data['author'] ?? null ) ? (string) $data['author'] : '';
		$kind_of    = array_map( static fn( $title ): int => is_scalar( $title ) ? Names::collection( (string) $title ) : 0, (array) ( $data['kind_of'] ?? array() ) );

		$unread = array_keys(
			array_filter(
				array(
					'icon'     => '' === $icon,
					'cover'    => 0 === $cover,
					'created'  => '' === $created,
					'author'   => false === get_user_by( 'login', $author ),
					'singular' => ! is_scalar( $data['singular'] ?? null ),
					'kind_of'  => in_array( 0, $kind_of, true ),
					'layout'   => ! is_array( $data['layout'] ?? null ),
				) + array_map( static fn( $value ): bool => ! is_bool( $value ), array_intersect_key( $data, array_flip( array( 'published', 'draft', 'archived', 'frozen' ) ) ) )
			)
		);

		return array(
			'id'          => self::uuid( $data ),
			'title'       => is_scalar( $data['title'] ?? null ) ? (string) $data['title'] : null,
			'icon'        => $icon,
			'cover'       => $cover,
			'archived'    => true === ( $data['archived'] ?? false ),
			'content'     => Blocks::normalize( DocumentIdentity::with_identity_blocks( $this->reader->convert( $body ), '' !== $icon, $cover > 0 ) ),
			'collections' => $props['collections'],
			'meta'        => $props['meta'],
			'unresolved'  => array_values( $properties->unresolved ),
			'unread'      => array_values( array_filter( array_merge( $unread, array_values( $properties->unresolved ) ), static fn( string $name ): bool => isset( $data[ $name ] ) ) ),
			'schema'      => array_values( (array) ( $data[ Schema::KEY ] ?? array() ) ),
			'frozen'      => true === ( $data['frozen'] ?? false ),
			'status'      => self::status_in( $data ),
			'author'      => $author,
			'created'     => $created,
			'singular'    => is_scalar( $data['singular'] ?? null ) ? (string) $data['singular'] : '',
			'kind_of'     => array_values( array_filter( $kind_of ) ),
			'layout'      => is_array( $data['layout'] ?? null ) ? References::fields( $data['layout'], false ) : null,
		);
	}

	/**
	 * A collection's own settings: what one of its documents is called,
	 * the collections it's a kind of, by title, and its detail layout.
	 *
	 * @param int  $id    Document ID.
	 * @param bool $by_id Give collections as document IDs.
	 * @return array<string,mixed>
	 */
	private function collection_settings( int $id, bool $by_id ): array {
		$settings = array();
		$singular = (string) get_post_meta( $id, Document::SINGULAR_NAME_META, true );
		if ( '' !== $singular ) {
			$settings['singular'] = $singular;
		}
		$parents = TraitHierarchy::parents( $id );
		if ( array() !== $parents ) {
			$settings['kind_of'] = $by_id ? $parents : array_map( static fn( int $id ): string => Names::of( $id ), $parents );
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
