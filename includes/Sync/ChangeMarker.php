<?php
/**
 * Marks when synced content last changed, so the desktop can skip an
 * automatic sync when neither site changed since the last one.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Sync;

use Cortext\PostType\Document;
use Cortext\PostType\Field;

defined( 'ABSPATH' ) || exit;

final class ChangeMarker {

	public const OPTION_KEY = 'cortext_sync_changed_at';

	/**
	 * Post types whose changes travel in a sync.
	 *
	 * @var string[]
	 */
	private const POST_TYPES = array(
		Document::POST_TYPE,
		Field::POST_TYPE,
		'attachment',
	);

	/**
	 * Meta that changes without the synced content changing: sync bookkeeping,
	 * the editor's collaboration state, and edit locks.
	 *
	 * @var string[]
	 */
	private const IGNORED_META_KEYS = array(
		Codec::REV_META_KEY,
		'_crdt_document',
		'_edit_lock',
		'_edit_last',
	);

	private bool $changed = false;

	public function register(): void {
		add_action( 'save_post', array( $this, 'note_post' ), 10, 1 );
		add_action( 'deleted_post', array( $this, 'note_post' ), 10, 1 );
		add_action( 'set_object_terms', array( $this, 'note_post' ), 10, 1 );
		foreach ( array( 'added_post_meta', 'updated_post_meta', 'deleted_post_meta' ) as $hook ) {
			add_action( $hook, array( $this, 'note_meta' ), 10, 3 );
		}
		add_action( 'shutdown', array( $this, 'flush' ) );
	}

	/**
	 * Notes a change to a synced post.
	 *
	 * @param int $post_id Post ID.
	 */
	public function note_post( int $post_id ): void {
		if ( in_array( get_post_type( $post_id ), self::POST_TYPES, true ) ) {
			$this->changed = true;
		}
	}

	/**
	 * Notes a change to a synced post's meta.
	 *
	 * @param mixed  $meta_ids Meta ID or IDs.
	 * @param int    $post_id  Post ID.
	 * @param string $meta_key Meta key.
	 */
	public function note_meta( $meta_ids, int $post_id, string $meta_key ): void {
		unset( $meta_ids );
		if ( ! in_array( $meta_key, self::IGNORED_META_KEYS, true ) ) {
			$this->note_post( $post_id );
		}
	}

	/**
	 * Writes the marker once per request, however many changes it made.
	 */
	public function flush(): void {
		if ( $this->changed ) {
			$this->changed = false;
			update_option( self::OPTION_KEY, (string) microtime( true ), false );
		}
	}

	/**
	 * Returns the current marker.
	 */
	public static function current(): string {
		return (string) get_option( self::OPTION_KEY, '' );
	}
}
