<?php
/**
 * Records which posts and documents use a file uploaded from Cortext.
 *
 * `MediaAccess` shows a file to people who can read something that uses it.
 * Finding that out from the content of every post would be too slow, so each
 * post keeps the IDs of the Cortext files it uses in a private meta, one row
 * per file: its cover or featured image, its icon, its files properties, and
 * the blocks, classic images and galleries in its content.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Media;

defined( 'ABSPATH' ) || exit;

use WP_Post;

final class MediaUses {

	public const META_KEY = '_cortext_media_use';

	private const THUMBNAIL_META = '_thumbnail_id';
	private const ICON_META      = 'cortext_document_icon';

	/**
	 * Posts whose meta changed in this request, as keys. They are read at the
	 * end, since a save can empty a property before filling it again.
	 *
	 * @var array<int,true>
	 */
	private static array $pending = array();

	public function register(): void {
		add_action( 'wp_after_insert_post', array( $this, 'record_saved_post' ), 10, 2 );
		foreach ( array( 'added_post_meta', 'updated_post_meta', 'deleted_post_meta' ) as $hook ) {
			add_action( $hook, array( $this, 'note_meta_change' ), 10, 3 );
		}
		add_action( 'shutdown', array( self::class, 'record_pending' ) );
	}

	public function record_saved_post( int $post_id, WP_Post $post ): void {
		unset( self::$pending[ $post_id ] );
		self::record( array( $post ) );
	}

	/**
	 * Notes a post whose cover, icon or a property changed.
	 *
	 * @param int|int[] $meta_id  Meta ID, or IDs when deleted.
	 * @param int       $post_id  Post the meta belongs to.
	 * @param string    $meta_key Meta key.
	 */
	public function note_meta_change( $meta_id, $post_id, $meta_key ): void {
		unset( $meta_id );
		$meta_key = (string) $meta_key;
		if (
			self::THUMBNAIL_META === $meta_key
			|| self::ICON_META === $meta_key
			|| array() !== self::files_keys( array( $meta_key ) )
		) {
			self::$pending[ (int) $post_id ] = true;
		}
	}

	public static function record_pending(): void {
		$post_ids      = array_keys( self::$pending );
		self::$pending = array();
		if ( array() === $post_ids ) {
			return;
		}
		_prime_post_caches( $post_ids, false, true );
		self::record( array_filter( array_map( 'get_post', $post_ids ) ) );
	}

	/**
	 * Records the files of the next posts after `$after`, for content saved
	 * before uses were recorded or files tagged later. Everything counts here,
	 * whoever wrote it.
	 *
	 * @param int $after Last post ID already read.
	 * @param int $limit Posts to read.
	 * @return int Last post ID read, or 0 when none are left.
	 */
	public static function record_batch( int $after, int $limit ): int {
		global $wpdb;

		$sql = "SELECT ID FROM {$wpdb->posts} WHERE ID > %d AND post_type NOT IN ( 'attachment', 'revision' ) ORDER BY ID ASC LIMIT %d";
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.NotPrepared
		$post_ids = array_map( 'intval', $wpdb->get_col( $wpdb->prepare( $sql, $after, $limit ) ) );
		if ( array() === $post_ids ) {
			return 0;
		}

		_prime_post_caches( $post_ids, false, true );
		self::record( array_filter( array_map( 'get_post', $post_ids ) ), true );
		// Memory holds one batch at most.
		wp_cache_delete_multiple( $post_ids, 'posts' );
		wp_cache_delete_multiple( $post_ids, 'post_meta' );

		return count( $post_ids ) < $limit ? 0 : (int) end( $post_ids );
	}

	/**
	 * Brings the recorded files of some posts up to date.
	 *
	 * A file only starts to count when whoever saves the post can see it.
	 * Otherwise, writing the ID of any file in a draft would show it.
	 *
	 * @param WP_Post[] $posts     Posts to read.
	 * @param bool      $count_all Whether to skip that check.
	 */
	private static function record( array $posts, bool $count_all = false ): void {
		$used = array();
		foreach ( $posts as $post ) {
			if ( ! in_array( $post->post_type, array( 'attachment', 'revision' ), true ) ) {
				$used[ $post->ID ] = self::files_in( $post );
			}
		}
		if ( array() === $used ) {
			return;
		}

		$from_cortext = MediaAccess::cortext_files( array_unique( array_merge( ...array_values( $used ) ) ) );
		foreach ( $posts as $post ) {
			if ( ! isset( $used[ $post->ID ] ) ) {
				continue;
			}
			$files    = array_intersect( $used[ $post->ID ], $from_cortext );
			$recorded = array_map( 'intval', get_post_meta( $post->ID, self::META_KEY, false ) );
			$added    = array_diff( $files, $recorded );
			if ( array() !== $added && ! $count_all ) {
				// Scheduled posts are published without a user.
				$user_id = get_current_user_id();
				$added   = array_diff( $added, MediaAccess::hidden_files( $added, $user_id > 0 ? $user_id : (int) $post->post_author ) );
			}

			foreach ( array_diff( $recorded, $files ) as $file_id ) {
				delete_post_meta( $post->ID, self::META_KEY, (string) $file_id );
			}
			foreach ( $added as $file_id ) {
				add_post_meta( $post->ID, self::META_KEY, (string) $file_id );
			}
		}
	}

	/**
	 * IDs a post uses where files go. Some may not be files.
	 *
	 * @param WP_Post $post Post to read.
	 * @return int[]
	 */
	private static function files_in( WP_Post $post ): array {
		$ids  = array( get_post_meta( $post->ID, self::THUMBNAIL_META, true ) );
		$icon = json_decode( (string) get_post_meta( $post->ID, self::ICON_META, true ), true );
		if ( is_array( $icon ) && 'image' === ( $icon['type'] ?? '' ) ) {
			$ids[] = $icon['id'] ?? 0;
		}
		foreach ( self::files_keys( array_keys( (array) get_post_meta( $post->ID ) ) ) as $key ) {
			$ids = array_merge( $ids, get_post_meta( $post->ID, $key, false ) );
		}

		// Classes of images and links to files.
		preg_match_all( '/\b(?:wp-image-|wp-att-|attachment_)(\d+)/', $post->post_content, $classes );
		// Block attributes like `"id":12`, `"mediaId":12` and `"ids":[12,13]`.
		preg_match_all( '/"(?:ids?|\w*(?:image|media|attachment|file)\w*ids?)"\s*:\s*\[?([\d\s,"]+)/i', $post->post_content, $attributes );
		// Shortcodes like `[gallery ids="12,13"]`.
		preg_match_all( '/\b(?:ids|include)=["\']([\d\s,]+)/', $post->post_content, $shortcodes );
		foreach ( array_merge( $classes[1], $attributes[1], $shortcodes[1] ) as $list ) {
			preg_match_all( '/\d+/', $list, $numbers );
			$ids = array_merge( $ids, $numbers[0] );
		}

		$ids = array_map( static fn( $id ): int => is_scalar( $id ) ? (int) $id : 0, $ids );
		return array_values( array_unique( array_filter( $ids, static fn( int $id ): bool => $id > 0 ) ) );
	}

	/**
	 * The meta keys that hold the value of a files property.
	 *
	 * @param array<int|string> $meta_keys Meta keys.
	 * @return string[]
	 */
	private static function files_keys( array $meta_keys ): array {
		$fields = array();
		foreach ( $meta_keys as $key ) {
			if ( preg_match( '/^field-(\d+)$/', (string) $key, $match ) ) {
				$fields[ (int) $match[1] ] = $match[0];
			}
		}
		if ( array() === $fields ) {
			return array();
		}
		update_meta_cache( 'post', array_keys( $fields ) );
		return array_values(
			array_filter(
				$fields,
				static fn( int $field_id ): bool => 'files' === get_post_meta( $field_id, 'type', true ),
				ARRAY_FILTER_USE_KEY
			)
		);
	}
}
