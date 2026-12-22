<?php
/**
 * Hidden snapshot storage for Cortext sync backups.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Sync;

defined( 'ABSPATH' ) || exit;

use WP_Error;
use WP_Post;

final class SnapshotStore {

	public const POST_TYPE = 'crtxt_snapshot';

	/**
	 * Default number of snapshots kept. A sync stores two per site and uses them
	 * only while it runs, so older ones are pruned.
	 */
	private const DEFAULT_RETENTION = 4;

	private const META_SNAPSHOT_ID     = 'cortext_snapshot_id';
	private const META_SOURCE_INSTANCE = 'cortext_snapshot_source_instance_uuid';
	private const META_CREATED_AT      = 'cortext_snapshot_created_at';
	private const META_COUNTS          = 'cortext_snapshot_counts';
	private const META_CHECKSUM        = 'cortext_snapshot_checksum';
	private const META_STATUS          = 'cortext_snapshot_status';
	private const META_PAYLOAD         = 'cortext_snapshot_payload';

	public function register(): void {
		add_action( 'init', array( $this, 'register_post_type' ) );
	}

	public function register_post_type(): void {
		register_post_type(
			self::POST_TYPE,
			array(
				'labels'             => array(
					'name'          => __( 'Cortext snapshots', 'cortext' ),
					'singular_name' => __( 'Cortext snapshot', 'cortext' ),
				),
				'public'             => false,
				'publicly_queryable' => false,
				'show_ui'            => false,
				'show_in_menu'       => false,
				'show_in_rest'       => false,
				'has_archive'        => false,
				'hierarchical'       => false,
				'supports'           => array( 'title', 'editor', 'custom-fields' ),
				'capability_type'    => 'post',
				'map_meta_cap'       => true,
				'can_export'         => false,
				'delete_with_user'   => false,
			)
		);
	}

	/**
	 * Stores one snapshot payload.
	 *
	 * @param array<string,mixed> $payload Snapshot payload.
	 * @param string              $source_instance_uuid Source instance UUID.
	 * @param string              $status Initial snapshot status.
	 * @return array<string,mixed>|WP_Error
	 */
	public function create( array $payload, string $source_instance_uuid = '', string $status = 'stored' ): array|WP_Error {
		$snapshot_id = wp_generate_uuid4();
		$created_at  = gmdate( 'Y-m-d\TH:i:s\Z' );
		$checksum    = self::checksum( $payload );
		$counts      = self::counts( $payload );

		if ( '' === $source_instance_uuid ) {
			$source_instance_uuid = (string) ( $payload['instance_uuid'] ?? '' );
		}
		$source_instance_uuid = Identity::sanitize_uuid( $source_instance_uuid );

		$post_id = wp_insert_post(
			array(
				'post_type'    => self::POST_TYPE,
				'post_status'  => 'private',
				'post_title'   => sprintf(
					/* translators: %s: snapshot creation timestamp */
					__( 'Cortext snapshot %s', 'cortext' ),
					$created_at
				),
				'post_content' => '',
			),
			true
		);
		if ( $post_id instanceof WP_Error ) {
			return $post_id;
		}

		$post_id = (int) $post_id;
		// A payload over the database packet limit fails here.
		if ( false === update_post_meta( $post_id, self::META_PAYLOAD, rawurlencode( (string) wp_json_encode( $payload ) ) ) ) {
			wp_delete_post( $post_id, true );
			return new WP_Error(
				'cortext_sync_snapshot_not_stored',
				__( 'Cortext could not store this snapshot. It may be too large for the database.', 'cortext' ),
				array( 'status' => 500 )
			);
		}
		update_post_meta( $post_id, self::META_SNAPSHOT_ID, $snapshot_id );
		update_post_meta( $post_id, self::META_SOURCE_INSTANCE, $source_instance_uuid );
		update_post_meta( $post_id, self::META_CREATED_AT, $created_at );
		update_post_meta( $post_id, self::META_COUNTS, wp_json_encode( $counts ) );
		update_post_meta( $post_id, self::META_CHECKSUM, $checksum );
		update_post_meta( $post_id, self::META_STATUS, self::sanitize_status( $status ) );

		$this->prune();

		return $this->metadata_for_post( $post_id );
	}

	/**
	 * Deletes snapshots beyond the retention limit, oldest first.
	 */
	public function prune(): void {
		$ids = array_map(
			'intval',
			get_posts(
				array(
					'post_type'        => self::POST_TYPE,
					'post_status'      => 'private',
					'fields'           => 'ids',
					'posts_per_page'   => -1,
					'no_found_rows'    => true,
					'suppress_filters' => false,
				)
			)
		);

		// Highest ID is the newest snapshot; keep that end, delete the rest.
		rsort( $ids, SORT_NUMERIC );
		foreach ( array_slice( $ids, $this->retention() ) as $stale_id ) {
			wp_delete_post( $stale_id, true );
		}
	}

	/**
	 * Number of snapshots to keep, filterable per install.
	 */
	private function retention(): int {
		/**
		 * Filters how many Cortext sync snapshots are retained.
		 *
		 * @param int $retention Snapshot count to keep.
		 */
		$retention = (int) apply_filters( 'cortext_sync_snapshot_retention', self::DEFAULT_RETENTION );
		return max( 1, $retention );
	}

	/**
	 * Returns a stored snapshot with its payload.
	 *
	 * @param string $snapshot_id Snapshot UUID.
	 * @return array<string,mixed>|null
	 */
	public function get( string $snapshot_id ): ?array {
		$post = $this->post_for_snapshot_id( $snapshot_id );
		if ( ! $post instanceof WP_Post ) {
			return null;
		}

		$payload = json_decode( rawurldecode( (string) get_post_meta( (int) $post->ID, self::META_PAYLOAD, true ) ), true );
		if ( ! is_array( $payload ) ) {
			$payload = array();
		}

		return array_merge(
			$this->metadata_for_post( (int) $post->ID ),
			array( 'payload' => $payload )
		);
	}

	/**
	 * Marks a snapshot as applied.
	 *
	 * @param string $snapshot_id Snapshot UUID.
	 */
	public function mark_applied( string $snapshot_id ): void {
		$post = $this->post_for_snapshot_id( $snapshot_id );
		if ( $post instanceof WP_Post ) {
			update_post_meta( (int) $post->ID, self::META_STATUS, 'applied' );
		}
	}

	/**
	 * Computes the payload checksum.
	 *
	 * @param array<string,mixed> $payload Snapshot payload.
	 */
	public static function checksum( array $payload ): string {
		return hash( 'sha256', (string) wp_json_encode( $payload ) );
	}

	/**
	 * Counts sync entities in a payload.
	 *
	 * @param array<string,mixed> $payload Snapshot payload.
	 * @return array{documents:int,fields:int}
	 */
	public static function counts( array $payload ): array {
		$entities  = is_array( $payload['entities'] ?? null ) ? $payload['entities'] : array();
		$documents = is_array( $entities['documents'] ?? null ) ? count( $entities['documents'] ) : 0;
		$fields    = is_array( $entities['fields'] ?? null ) ? count( $entities['fields'] ) : 0;

		return array(
			'documents' => $documents,
			'fields'    => $fields,
		);
	}

	/**
	 * Builds snapshot metadata for a stored post.
	 *
	 * @param int $post_id Snapshot post ID.
	 * @return array<string,mixed>
	 */
	private function metadata_for_post( int $post_id ): array {
		$counts = json_decode( (string) get_post_meta( $post_id, self::META_COUNTS, true ), true );
		if ( ! is_array( $counts ) ) {
			$counts = array(
				'documents' => 0,
				'fields'    => 0,
			);
		}

		return array(
			'snapshot_id'          => (string) get_post_meta( $post_id, self::META_SNAPSHOT_ID, true ),
			'source_instance_uuid' => (string) get_post_meta( $post_id, self::META_SOURCE_INSTANCE, true ),
			'created_at'           => (string) get_post_meta( $post_id, self::META_CREATED_AT, true ),
			'counts'               => array(
				'documents' => (int) ( $counts['documents'] ?? 0 ),
				'fields'    => (int) ( $counts['fields'] ?? 0 ),
			),
			'checksum'             => (string) get_post_meta( $post_id, self::META_CHECKSUM, true ),
			'status'               => (string) get_post_meta( $post_id, self::META_STATUS, true ),
		);
	}

	private function post_for_snapshot_id( string $snapshot_id ): ?WP_Post {
		$snapshot_id = Identity::sanitize_uuid( $snapshot_id );
		if ( '' === $snapshot_id ) {
			return null;
		}

		$posts = get_posts(
			array(
				'post_type'        => self::POST_TYPE,
				'post_status'      => 'private',
				'posts_per_page'   => 1,
				'no_found_rows'    => true,
				'meta_key'         => self::META_SNAPSHOT_ID, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key
				'meta_value'       => $snapshot_id, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_value
				'suppress_filters' => false,
			)
		);

		return isset( $posts[0] ) && $posts[0] instanceof WP_Post ? $posts[0] : null;
	}

	private static function sanitize_status( string $status ): string {
		return in_array( $status, array( 'stored', 'captured', 'applied' ), true ) ? $status : 'stored';
	}
}
