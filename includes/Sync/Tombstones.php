<?php
/**
 * Records deletions of synced Cortext entities so they propagate across
 * instances instead of being resurrected by the other side's snapshot.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Sync;

use Cortext\PostType\Document;
use Cortext\PostType\Field;
use WP_Post;

defined( 'ABSPATH' ) || exit;

final class Tombstones {

	public const OPTION_KEY = 'cortext_sync_tombstones';

	/**
	 * Post types whose deletions are tracked.
	 *
	 * @var string[]
	 */
	private const POST_TYPES = array(
		Document::POST_TYPE,
		Field::POST_TYPE,
	);

	public function register(): void {
		add_action( 'wp_trash_post', array( $this, 'record' ), 10, 1 );
		add_action( 'before_delete_post', array( $this, 'record_on_delete' ), 10, 2 );
		add_action( 'untrashed_post', array( $this, 'forget' ), 10, 1 );
	}

	/**
	 * Records the UUID of a trashed syncable post.
	 *
	 * @param int $post_id Post being trashed.
	 */
	public function record( int $post_id ): void {
		$post = get_post( $post_id );
		if ( ! $post instanceof WP_Post || ! in_array( $post->post_type, self::POST_TYPES, true ) ) {
			return;
		}
		$this->add( (string) get_post_meta( $post_id, Identity::META_KEY, true ) );
	}

	/**
	 * Records the UUID of a hard-deleted syncable post.
	 *
	 * @param int          $post_id Post being deleted.
	 * @param WP_Post|null $post    Post object, or null in pathological calls.
	 */
	public function record_on_delete( int $post_id, ?WP_Post $post = null ): void {
		$post_type = $post instanceof WP_Post ? $post->post_type : (string) get_post_type( $post_id );
		if ( ! in_array( $post_type, self::POST_TYPES, true ) ) {
			return;
		}
		$this->add( (string) get_post_meta( $post_id, Identity::META_KEY, true ) );
	}

	/**
	 * Records a later active version when a post is restored from trash.
	 *
	 * @param int $post_id Post being untrashed.
	 */
	public function forget( int $post_id ): void {
		$uuid = Identity::sanitize_uuid( (string) get_post_meta( $post_id, Identity::META_KEY, true ) );
		if ( '' === $uuid ) {
			return;
		}
		$this->record_state( $uuid, 'active' );
	}

	/**
	 * Adds a local deletion event for a UUID.
	 *
	 * @param string $uuid       Entity UUID.
	 * @param string $deleted_at ISO-8601 deletion time; defaults to now.
	 */
	public function add( string $uuid, string $deleted_at = '' ): void {
		$this->record_state( $uuid, 'deleted', $deleted_at );
	}

	/**
	 * Merges incoming tombstones into the local store.
	 *
	 * @param array<int,array<string,mixed>> $incoming      Tombstone entries.
	 * @param array<int,array<string,mixed>> $resurrections Resurrection entries.
	 */
	public function merge( array $incoming, array $resurrections = array() ): void {
		$store   = $this->store();
		$changed = false;
		foreach ( $incoming as $entry ) {
			if ( is_array( $entry ) ) {
				$changed = $this->merge_event(
					$store,
					(string) ( $entry['uuid'] ?? '' ),
					'deleted',
					(int) ( $entry['version'] ?? 1 ),
					(string) ( $entry['deleted_at'] ?? '' )
				) || $changed;
			}
		}
		foreach ( $resurrections as $entry ) {
			if ( is_array( $entry ) ) {
				$changed = $this->merge_event(
					$store,
					(string) ( $entry['uuid'] ?? '' ),
					'active',
					(int) ( $entry['version'] ?? 1 ),
					(string) ( $entry['restored_at'] ?? '' )
				) || $changed;
			}
		}
		if ( $changed ) {
			update_option( self::OPTION_KEY, $store, false );
		}
	}

	/**
	 * Returns every tombstone as a wire-ready list.
	 *
	 * @return array<int,array{uuid:string,deleted_at:string,version:int}>
	 */
	public function all(): array {
		$out = array();
		foreach ( $this->store() as $uuid => $event ) {
			if ( 'deleted' !== $event['state'] ) {
				continue;
			}
			$out[] = array(
				'uuid'       => (string) $uuid,
				'deleted_at' => $event['changed_at'],
				'version'    => $event['version'],
			);
		}
		return $out;
	}

	/**
	 * Returns active lifecycle events so restores can outrank stale deletions.
	 *
	 * @return array<int,array{uuid:string,restored_at:string,version:int}>
	 */
	public function resurrections(): array {
		$out = array();
		foreach ( $this->store() as $uuid => $event ) {
			if ( 'active' !== $event['state'] ) {
				continue;
			}
			$out[] = array(
				'uuid'        => (string) $uuid,
				'restored_at' => $event['changed_at'],
				'version'     => $event['version'],
			);
		}
		return $out;
	}

	/**
	 * Returns the set of tombstoned UUIDs.
	 *
	 * @return array<string,true>
	 */
	public function uuid_set(): array {
		$set = array();
		foreach ( $this->store() as $uuid => $event ) {
			if ( 'deleted' === $event['state'] ) {
				$set[ (string) $uuid ] = true;
			}
		}
		return $set;
	}

	/**
	 * Checks whether the winning lifecycle event for a UUID is a deletion.
	 *
	 * @param string $uuid Entity UUID.
	 */
	public function is_deleted( string $uuid ): bool {
		$uuid  = Identity::sanitize_uuid( $uuid );
		$event = $this->store()[ $uuid ] ?? null;
		return is_array( $event ) && 'deleted' === $event['state'];
	}

	/**
	 * Records a new local lifecycle state, incrementing its entity version.
	 *
	 * @param string $uuid       Entity UUID.
	 * @param string $state      Lifecycle state: deleted or active.
	 * @param string $changed_at ISO-8601 transition time; defaults to now.
	 */
	private function record_state( string $uuid, string $state, string $changed_at = '' ): void {
		$uuid = Identity::sanitize_uuid( $uuid );
		if ( '' === $uuid || ! in_array( $state, array( 'active', 'deleted' ), true ) ) {
			return;
		}

		$store   = $this->store();
		$current = $store[ $uuid ] ?? null;
		if ( is_array( $current ) && $state === $current['state'] ) {
			return;
		}

		$store[ $uuid ] = array(
			'state'      => $state,
			'version'    => is_array( $current ) ? $current['version'] + 1 : 1,
			'changed_at' => '' !== $changed_at ? $changed_at : gmdate( 'Y-m-d\TH:i:s\Z' ),
		);
		update_option( self::OPTION_KEY, $store, false );
	}

	/**
	 * Merges one wire lifecycle event by entity version. A deletion wins an
	 * equal-version race so concurrent restore/delete operations fail safe.
	 *
	 * @param array<string,array{state:string,version:int,changed_at:string}> $store      Lifecycle records, updated in place.
	 * @param string                                                          $uuid       Entity UUID.
	 * @param string                                                          $state      Lifecycle state: deleted or active.
	 * @param int                                                             $version    Entity lifecycle version.
	 * @param string                                                          $changed_at ISO-8601 transition time.
	 * @return bool Whether the store changed.
	 */
	private function merge_event( array &$store, string $uuid, string $state, int $version, string $changed_at ): bool {
		$uuid = Identity::sanitize_uuid( $uuid );
		if ( '' === $uuid || ! in_array( $state, array( 'active', 'deleted' ), true ) ) {
			return false;
		}

		$version = max( 1, $version );
		$current = $store[ $uuid ] ?? null;
		if ( is_array( $current ) ) {
			if ( $version < $current['version'] ) {
				return false;
			}
			if ( $version === $current['version'] && ( $state === $current['state'] || 'deleted' === $current['state'] ) ) {
				return false;
			}
		}

		$store[ $uuid ] = array(
			'state'      => $state,
			'version'    => $version,
			'changed_at' => '' !== $changed_at ? $changed_at : gmdate( 'Y-m-d\TH:i:s\Z' ),
		);
		return true;
	}

	/**
	 * Returns normalized lifecycle records.
	 *
	 * @return array<string,array{state:string,version:int,changed_at:string}>
	 */
	private function store(): array {
		$raw = get_option( self::OPTION_KEY, array() );
		if ( ! is_array( $raw ) ) {
			return array();
		}

		$store = array();
		foreach ( $raw as $uuid => $event ) {
			$uuid = Identity::sanitize_uuid( (string) $uuid );
			if ( '' === $uuid ) {
				continue;
			}
			if ( ! is_array( $event ) ) {
				continue;
			}
			$state = (string) ( $event['state'] ?? '' );
			if ( ! in_array( $state, array( 'active', 'deleted' ), true ) ) {
				continue;
			}
			$store[ $uuid ] = array(
				'state'      => $state,
				'version'    => max( 1, (int) ( $event['version'] ?? 1 ) ),
				'changed_at' => (string) ( $event['changed_at'] ?? '' ),
			);
		}
		return $store;
	}
}
