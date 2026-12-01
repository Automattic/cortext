<?php
/**
 * Finishes bringing a collection's documents into the collections it is a
 * kind of when the inspector that started it stopped halfway (the tab closed,
 * the connection dropped).
 *
 * The Kind of PUT handles one batch per request and the inspector repeats it
 * while documents are left. Each PUT that leaves documents behind puts the
 * collection on a pending list. Every heartbeat tick then takes one
 * collection nobody has touched for a while and brings one more batch along.
 * One batch per tick keeps each tick short: desktop serves every request from
 * a single PHP worker, so a long tick would hold up saves and navigation. The
 * heartbeat runs on web and desktop alike, while desktop has no WP-Cron.
 * Whoever's tick it is doesn't matter: the work only finishes a link someone
 * allowed to make it already set.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Documents;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;

final class KindOfBackfill {

	/**
	 * Collection id => time its documents were last brought along from the
	 * inspector. Not autoloaded, so `track()` can read it again from the
	 * database instead of the copy loaded when the request started.
	 */
	public const PENDING_OPTION = 'cortext_kind_of_pending';

	public const LOCK_OPTION = 'cortext_kind_of_backfill_lock';

	/**
	 * Seconds a collection waits after its last batch from the inspector
	 * before the heartbeat takes over, so an open inspector that is still
	 * repeating the PUT keeps the work to itself.
	 */
	public const IDLE_SECONDS = 30;

	/**
	 * Seconds after which a lock left by a request that died is ignored.
	 */
	private const LOCK_TTL = 5 * MINUTE_IN_SECONDS;

	private Documents $documents;
	private int $batch_size;

	/**
	 * Takes the batch size as an argument so tests can run small batches.
	 *
	 * @param int $batch_size Documents per batch.
	 */
	public function __construct( int $batch_size = Documents::KIND_OF_BATCH_SIZE ) {
		$this->documents  = new Documents();
		$this->batch_size = $batch_size;
	}

	public function register(): void {
		add_action( 'heartbeat_tick', array( $this, 'run' ), 10, 0 );
	}

	/**
	 * Records how many of a collection's documents are still missing the
	 * collections it is a kind of: puts it on the pending list while any are
	 * left and takes it off once none are.
	 *
	 * The list is read again from the database first. A request that started
	 * before another one added a collection would otherwise write its old copy
	 * back and drop that collection.
	 *
	 * @param int $collection_id Collection document id.
	 * @param int $remaining     Documents still missing those collections.
	 */
	public static function track( int $collection_id, int $remaining ): void {
		wp_cache_delete( self::PENDING_OPTION, 'options' );
		wp_cache_delete( 'notoptions', 'options' );

		$pending = self::pending();
		if ( $remaining > 0 ) {
			$pending[ $collection_id ] = time();
		} else {
			unset( $pending[ $collection_id ] );
		}
		update_option( self::PENDING_OPTION, $pending, false );
	}

	/**
	 * Collections with documents left, mapped to the time of their last batch
	 * from the inspector.
	 *
	 * @return array<int,int>
	 */
	public static function pending(): array {
		return (array) get_option( self::PENDING_OPTION, array() );
	}

	/**
	 * Brings one batch along for the first pending collection nobody has
	 * touched for `IDLE_SECONDS`. A collection whose batch fails drops off the
	 * list, so it doesn't fail again on every tick; trying again from the
	 * inspector puts it back.
	 */
	public function run(): void {
		$idle_since = time() - self::IDLE_SECONDS;
		$idle       = array_filter(
			self::pending(),
			static fn( int $touched_at ): bool => $touched_at <= $idle_since
		);
		if ( array() === $idle || ! $this->claim_lock() ) {
			return;
		}

		try {
			$collection_id = (int) array_key_first( $idle );
			$remaining     = $this->documents->close_memberships( $collection_id, $this->batch_size );
			// While documents are left its time stays as it was, so the next
			// tick carries on.
			if ( ! is_int( $remaining ) || 0 === $remaining ) {
				self::track( $collection_id, 0 );
			}
		} finally {
			delete_option( self::LOCK_OPTION );
		}
	}

	/**
	 * Takes the lock so two ticks (two tabs, two people) don't work on the
	 * same documents at once. `add_option()` returns false when the option
	 * already exists, so a tick that finds a live lock backs off.
	 */
	private function claim_lock(): bool {
		if ( add_option( self::LOCK_OPTION, time(), '', false ) ) {
			return true;
		}

		if ( (int) get_option( self::LOCK_OPTION, 0 ) > time() - self::LOCK_TTL ) {
			return false;
		}

		delete_option( self::LOCK_OPTION );
		return add_option( self::LOCK_OPTION, time(), '', false );
	}
}
