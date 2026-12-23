<?php
/**
 * A document as a Markdown file: front matter for what sits around the
 * text, and the body as Markdown.
 *
 * The front matter holds the document's `id` (its stable UUID), title,
 * when it was created (UTC) and by whom, icon, cover, whether it's
 * published, a draft, archived or locked, its collections and
 * property values (see `Properties`), and for a collection its own
 * settings, color, saved views and properties (see `Schema`). Images are
 * referred to by the path of their file in the folder (see `FolderFiles`),
 * or by URL when they have none, never by attachment ID.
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

use Cortext\Collections\ViewConfig;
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

	/**
	 * More of them in a collection's file. Anywhere else those names are
	 * free, for a property or for another app.
	 */
	private const COLLECTION_RESERVED = array( 'color', 'views', 'view_defaults' );

	private BlocksToMarkdown $writer;

	private MarkdownToBlocks $reader;

	/**
	 * Whether a person property gives only its first person.
	 *
	 * @var bool
	 */
	private bool $only_first = false;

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
		Logins::about( $post->ID );
		$icon = '' !== (string) get_post_meta( $post->ID, DocumentIdentity::META_KEY, true );
		$body = $this->writer->convert( $this->body( $post->post_content, $icon, (int) get_post_thumbnail_id( $post ) > 0 ) );
		$data = $this->entries( $post );
		if ( null === $current ) {
			return FrontMatter::compose( $data, $body );
		}
		list( $existing ) = FrontMatter::split( $current );
		$data             = $this->with_typed_images( $post, $data, $existing );
		if ( isset( $data['id'] ) && 'id' !== self::id_entry( $existing ) ) {
			$data   = array( self::OTHER_ID => $data['id'] ) + $data;
			$keep[] = 'id';
		}
		$properties = new Properties( $this->links );
		$reserved   = self::reserved( $post->ID );
		$data       = $properties->with_typed( $post, $reserved, $data, $existing );
		$owned      = array_merge( $reserved, array( Properties::TRAITS ), $properties->names( $post, $reserved, $existing ), $properties->hidden( $post, $reserved, $existing ), $drop );
		return FrontMatter::merge( $current, array_diff_key( $data, array_flip( $keep ) ), array_diff( $owned, $keep ), $body );
	}

	/**
	 * Entries with the cover and the icon as they're written in the file,
	 * while that still finds the same images.
	 *
	 * @param WP_Post             $post     Document.
	 * @param array<string,mixed> $data     Entries.
	 * @param array<string,mixed> $existing Entries of the file.
	 * @return array<string,mixed>
	 */
	private function with_typed_images( WP_Post $post, array $data, array $existing ): array {
		$here  = $this->links?->here();
		$cover = $existing['cover'] ?? null;
		$icon  = $existing['icon']['file'] ?? null;
		if ( null === $here ) {
			return $data;
		}
		if ( isset( $data['cover'] ) && is_string( $cover ) && ! str_contains( $cover, '://' ) && $here->attachment( $cover ) === (int) get_post_thumbnail_id( $post ) ) {
			$data['cover'] = $cover;
		}
		if ( isset( $data['icon']['file'] ) && is_string( $icon ) && $here->attachment( $icon ) === (int) ( json_decode( (string) get_post_meta( $post->ID, DocumentIdentity::META_KEY, true ), true )['id'] ?? 0 ) ) {
			$data['icon']['file'] = $icon;
		}
		return $data;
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
	 * Fingerprint of what a document itself holds. How its links and its
	 * collections' names are written depends on other documents, so it
	 * doesn't count.
	 *
	 * @param WP_Post $post   Document.
	 * @param int     $format As files of a format had it (see
	 *                        `Folder::FORMAT`): before 5, only the first
	 *                        person of a property, and before 2, no color or
	 *                        views of a collection, nor ID numbers of rows.
	 */
	public function fingerprint( WP_Post $post, int $format = 5 ): string {
		$this->only_first = $format < 5;
		$entries          = $this->entries( $post, true );
		$this->only_first = false;
		if ( $format < 2 ) {
			$entries = array_diff_key( $entries, $this->steady( $post ) );
		}
		$names  = ( new Properties() )->steady_names( $post, self::reserved( $post->ID ) );
		$shared = array();
		foreach ( array_intersect_key( $entries, $names ) as $name => $value ) {
			$shared[ $names[ $name ] ] = $value;
		}
		ksort( $shared );
		$entries = array_diff_key( $entries, $names ) + $shared;
		return sha1( (string) wp_json_encode( $entries ) . "\n" . Blocks::comparable( $post->post_content ) );
	}

	/**
	 * Whether a file is to be written again though nothing in it changed. It
	 * leaves out something Cortext keeps when it isn't there: a collection's color and views, or a row's ID numbers, which a file
	 * can't change either. Or which collection it means, when several have
	 * the title it says. Or it names someone by number, or by a login they
	 * no longer have.
	 *
	 * @param WP_Post $post     Document.
	 * @param string  $markdown Markdown file.
	 */
	public function leaves_out( WP_Post $post, string $markdown ): bool {
		list( $data ) = FrontMatter::split( $markdown );
		Logins::about( $post->ID );
		if ( Logins::is_former( is_scalar( $data['author'] ?? null ) ? (string) $data['author'] : '', array( (int) $post->post_author ) ) || Logins::has_old_mention( $markdown ) || ( new Properties() )->has_old_people( $post, self::reserved( $post->ID ), $data ) ) {
			return true;
		}
		$numbers = ( new Properties() )->numbers( $post, self::reserved( $post->ID ) );
		$names   = array_merge( (array) ( $data[ Properties::TRAITS ] ?? array() ), (array) ( $data['kind_of'] ?? array() ), array_column( Schema::read( $data ), 'collection' ) );
		return array() !== array_filter( $names, array( Names::class, 'is_vague' ) ) || array() !== array_diff_key( $this->steady( $post ), $data ) || array() !== array_diff_assoc( $numbers, array_filter( $data, 'is_scalar' ) );
	}

	/**
	 * The entries that stay as they are in Cortext when a file doesn't have
	 * them.
	 *
	 * @param WP_Post $post Document.
	 * @return array<string,mixed>
	 */
	public function steady( WP_Post $post ): array {
		return self::looks( $post->ID ) + ( new Properties() )->numbers( $post, self::reserved( $post->ID ) );
	}

	/**
	 * Front matter entries that aren't a document's properties.
	 *
	 * @param int  $document_id   Document ID, or 0.
	 * @param bool $is_collection Whether its file is a collection's, even
	 *                            when the document isn't one yet.
	 * @return string[]
	 */
	private static function reserved( int $document_id, bool $is_collection = false ): array {
		return $is_collection || ( $document_id > 0 && Document::is_collection( $document_id ) ) ? array_merge( self::RESERVED, self::COLLECTION_RESERVED ) : self::RESERVED;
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
	 * @param bool    $by_id Give collections, relations and images as IDs.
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
			$data['author'] = $by_id ? Logins::steady( $author ) : Logins::login( (int) $author->ID );
		}
		if ( '' !== $icon ) {
			$icon         = (array) json_decode( $icon, true );
			$data['icon'] = $by_id ? $icon : $this->icon_entry( $icon );
		}
		if ( $cover_id > 0 ) {
			$data['cover'] = $by_id ? $cover_id : $this->links?->attachment_path( $cover_id ) ?? (string) wp_get_attachment_url( $cover_id );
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
		$data += $this->collection_settings( (int) $post->ID, $by_id );
		$data += self::looks( (int) $post->ID );
		$data += ( new Properties( $this->links ) )->entries( $post, self::reserved( $post->ID ), $by_id, $this->only_first );
		if ( Document::is_collection( (int) $post->ID ) ) {
			// Even without any: it's what tells a collection from a page.
			$data[ Schema::KEY ] = ( new Schema() )->records( $post );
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
		if ( true === FrontMatter::flag( $data, 'published' ) ) {
			return 'publish';
		}
		return true === FrontMatter::flag( $data, 'draft' ) ? 'draft' : 'private';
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
	 * @return array{id:string,title:?string,icon:string,cover:int,archived:bool,content:string,collections:int[],meta:array<string,mixed>,numbers:array<int,int>,schema:array<int,mixed>,unresolved:string[],unread:string[],frozen:bool,status:string,author:?int,people:array<string,string[]>,created:string,singular:string,kind_of:int[],layout:?array,color:?int,views:?array}
	 */
	public function from_markdown( string $markdown, int $document_id = 0 ): array {
		list( $data, $body ) = FrontMatter::split( $markdown );
		Logins::about( $document_id );

		$icon       = is_array( $data['icon'] ?? null ) ? DocumentIdentity::sanitize( (string) wp_json_encode( $this->icon_meta( $data['icon'] ), JSON_UNESCAPED_UNICODE ) ) : '';
		$cover      = is_string( $data['cover'] ?? null ) ? $this->image( $data['cover'] ) : 0;
		$large      = 0 === $cover && is_string( $data['cover'] ?? null ) && 'image' === FolderFiles::kind( $data['cover'] ) ? $this->links?->large( $data['cover'] ) : null;
		$properties = new Properties( $this->links );
		$is_whole   = $document_id > 0 ? Document::is_collection( $document_id ) : isset( $data[ Schema::KEY ] );
		$props      = $properties->resolve( $data, self::reserved( $document_id, $is_whole ), $document_id );
		$color      = $is_whole && is_int( $data['color'] ?? null ) && $data['color'] >= 0 && $data['color'] < Document::COLLECTION_COLORS ? $data['color'] : null;
		$views      = $is_whole ? self::views_in( $data ) : null;
		$created    = is_string( $data['created'] ?? null ) && false !== strtotime( $data['created'] ) ? gmdate( 'Y-m-d H:i:s', (int) strtotime( $data['created'] ) ) : '';
		$author     = is_scalar( $data['author'] ?? null ) ? (string) $data['author'] : '';
		$by         = Logins::with_login( $author, $document_id > 0 ? array( (int) get_post_field( 'post_author', $document_id ) ) : array() );
		$kind_of    = Names::collections( (array) ( $data['kind_of'] ?? array() ), TraitHierarchy::parents( $document_id ) );

		$unread = array_keys(
			array_filter(
				array(
					'icon'     => '' === $icon,
					'cover'    => 0 === $cover,
					'created'  => '' === $created,
					'author'   => 0 === $by,
					'singular' => ! is_scalar( $data['singular'] ?? null ),
					'kind_of'  => in_array( 0, $kind_of, true ),
					'layout'   => ! is_array( $data['layout'] ?? null ),
				) + ( $is_whole ? array(
					'color'         => null === $color,
					'views'         => null === $views,
					'view_defaults' => null === $views,
				) : array() ) + array(
					'published' => null === FrontMatter::flag( $data, 'published' ),
					'draft'     => null === FrontMatter::flag( $data, 'draft' ),
					'archived'  => null === FrontMatter::flag( $data, 'archived' ),
					'frozen'    => null === FrontMatter::flag( $data, 'frozen' ),
				)
			)
		);

		$content = DocumentIdentity::with_identity_blocks( $this->reader->convert( $body ), '' !== $icon, $cover > 0 || null !== $large );
		return array(
			'id'          => self::uuid( $data ),
			'title'       => is_scalar( $data['title'] ?? null ) ? (string) $data['title'] : null,
			'icon'        => $icon,
			'cover'       => $cover,
			'archived'    => true === FrontMatter::flag( $data, 'archived' ),
			'content'     => Blocks::normalize( null === $large ? $content : LargeFile::on_cover( $content, $large ) ),
			'collections' => $props['collections'],
			'meta'        => $props['meta'],
			'numbers'     => $props['numbers'],
			'unresolved'  => array_values( $properties->unresolved ),
			'unread'      => array_values( array_filter( array_merge( $unread, array_values( $properties->unresolved ) ), static fn( string $name ): bool => isset( $data[ $name ] ) ) ),
			'schema'      => array_values( (array) ( $data[ Schema::KEY ] ?? array() ) ),
			'frozen'      => true === FrontMatter::flag( $data, 'frozen' ),
			'status'      => self::status_in( $data ),
			'author'      => '' === $author ? null : $by,
			'people'      => $props['people'],
			'created'     => $created,
			'singular'    => is_scalar( $data['singular'] ?? null ) ? (string) $data['singular'] : '',
			'kind_of'     => array_values( array_filter( $kind_of ) ),
			'layout'      => is_array( $data['layout'] ?? null ) ? References::fields( $data['layout'], false ) : null,
			'color'       => $color,
			'views'       => $views,
		);
	}

	/**
	 * How a collection looks: its color, and its saved views if it has any,
	 * one record each. What a new view starts from is there only when it
	 * isn't Cortext's own.
	 *
	 * @param int $id Document ID.
	 * @return array<string,mixed>
	 */
	private static function looks( int $id ): array {
		if ( ! Document::is_collection( $id ) ) {
			return array();
		}
		$looks = array( 'color' => Document::collection_color( $id ) );
		$saved = ViewConfig::saved( $id );
		$saved = null === $saved ? null : ViewConfig::normalize( $saved, true );
		if ( is_array( $saved ) ) {
			$looks['views'] = References::fields( $saved['view_list'], true );
			unset( $saved['view_list'] );
			$own = ViewConfig::defaults();
			unset( $own['view_list'] );
			if ( $saved !== $own ) {
				$looks['view_defaults'] = References::fields( $saved, true );
			}
		}
		return $looks;
	}

	/**
	 * A collection's saved views as its file has them, or null when there
	 * are none or they don't read as views, so Cortext keeps its own.
	 *
	 * @param array<string,mixed> $data Front matter entries.
	 */
	private static function views_in( array $data ): ?array {
		$views    = $data['views'] ?? null;
		$defaults = $data['view_defaults'] ?? array();
		if ( ! is_array( $views ) || ! is_array( $defaults ) ) {
			return null;
		}
		$config = ViewConfig::normalize( References::fields( array( 'view_list' => $views ) + $defaults, false ), true );
		return is_array( $config ) ? $config : null;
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
	 * The image a cover or an icon in a file is, or 0.
	 *
	 * @param string $address Path from the file, or URL.
	 */
	private function image( string $address ): int {
		$id = null === $this->links ? FolderFiles::of_url( $address ) : $this->links->attachment( $address );
		return wp_attachment_is_image( $id ) ? $id : 0;
	}

	/**
	 * An icon as written: an image icon by its file, or by URL, instead of
	 * attachment ID.
	 *
	 * @param array<string,mixed> $icon Stored icon.
	 * @return array<string,mixed>
	 */
	private function icon_entry( array $icon ): array {
		if ( 'image' !== ( $icon['type'] ?? '' ) || ! isset( $icon['id'] ) ) {
			return $icon;
		}
		$file = $this->links?->attachment_path( (int) $icon['id'] );
		if ( null !== $file ) {
			return array(
				'type' => 'image',
				'file' => $file,
			);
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
	private function icon_meta( array $icon ): array {
		$address = $icon['file'] ?? $icon['url'] ?? null;
		if ( 'image' !== ( $icon['type'] ?? '' ) || ! is_string( $address ) ) {
			return $icon;
		}
		return array(
			'type' => 'image',
			'id'   => $this->image( $address ),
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
		$blocks = Blocks::parse( $content );
		$large  = isset( $blocks[0]['attrs'][ LargeFile::COVER ] );
		$header = Blocks::parse( DocumentIdentity::with_identity_blocks( '', $icon, $cover || $large ) );
		if ( $large ) {
			unset( $blocks[0]['attrs'][ LargeFile::COVER ] );
		}

		$opening = array_map( 'serialize_block', array_slice( $blocks, 0, count( $header ) ) );
		if ( array_map( 'serialize_block', $header ) !== $opening ) {
			return $content;
		}

		return implode( "\n\n", array_map( 'serialize_block', array_slice( $blocks, count( $header ) ) ) );
	}
}
