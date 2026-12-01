<?php
/**
 * Finishes bringing a collection's documents into the collections it is a
 * kind of when the inspector that started it stopped halfway (the tab closed,
 * the connection dropped).
 *
 * The Kind of PUT handles one batch per request and the inspector repeats it
 * while documents are left. Each PUT that leaves documents behind puts the
 * collection on a pending list. Every heartbeat tick then takes the
 * collections nobody has touched for a while and carries on for a short time
 * budget. The heartbeat runs on web and desktop alike, while desktop has no
 * WP-Cron. Whoever's tick it is doesn't matter: the work only finishes a link
 * someone allowed to make it already set.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Documents;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;

final class KindOfBackfill {

	/**
	 * Collection id => time its documents were last brought along.
	 */
	public const PENDING_OPTION = 'cortext_kind_of_pending';

	public const LOCK_OPTION = 'cortext_kind_of_backfill_lock';

	/**
	 * Seconds a collection waits after its last batch before the heartbeat
	 * takes over, so an open inspector that is still repeating the PUT keeps
	 * the work to itself.
	 */
	public const IDLE_SECONDS = 30;

	/**
	 * Seconds after which a lock left by a request that died is ignored.
	 */
	private const LOCK_TTL = 5 * MINUTE_IN_SECONDS;

	private Documents $documents;
	private int $batch_size;
	private float $time_budget;

	/**
	 * Takes the batch size and time budget as arguments so tests can run
	 * small batches.
	 *
	 * @param Documents|null $documents   Documents service.
	 * @param int            $batch_size  Documents per batch.
	 * @param float          $time_budget Seconds a tick keeps starting batches for.
	 */
	public function __construct(
		?Documents $documents = null,
		int $batch_size = Documents::KIND_OF_BATCH_SIZE,
		float $time_budget = 2.0
	) {
		$this->documents   = $documents ?? new Documents();
		$this->batch_size  = $batch_size;
		$this->time_budget = $time_budget;
	}

	public function register(): void {
		add_action( 'heartbeat_tick', array( $this, 'run' ), 10, 0 );
	}

	/**
	 * Records how many of a collection's documents are still missing the
	 * collections it is a kind of: puts it on the pending list while any are
	 * left and takes it off once none are.
	 *
	 * @param int $collection_id Collection document id.
	 * @param int $remaining     Documents still missing those collections.
	 */
	public static function track( int $collection_id, int $remaining ): void {
		$pending = self::pending();
		if ( $remaining > 0 ) {
			$pending[ $collection_id ] = time();
		} else {
			unset( $pending[ $collection_id ] );
		}
		update_option( self::PENDING_OPTION, $pending );
	}

	/**
	 * Collections with documents left, mapped to the time of their last batch.
	 *
	 * @return array<int,int>
	 */
	public static function pending(): array {
		return (array) get_option( self::PENDING_OPTION, array() );
	}

	/**
	 * Carries on with the pending collections nobody has touched for
	 * `IDLE_SECONDS`, one batch after another until the time budget runs out.
	 * A collection whose batch fails drops off the list, so it doesn't fail
	 * again on every tick; trying again from the inspector puts it back.
	 */
	public function run(): void {
		$pending = self::pending();
		if ( array() === $pending || ! $this->claim_lock() ) {
			return;
		}

		try {
			$started = microtime( true );
			foreach ( $pending as $collection_id => $touched_at ) {
				if ( $touched_at > time() - self::IDLE_SECONDS ) {
					continue;
				}

				do {
					$remaining = $this->documents->close_memberships( (int) $collection_id, $this->batch_size );
				} while ( is_int( $remaining ) && $remaining > 0 && ! $this->out_of_time( $started ) );

				// Its time stays as it was, so the next tick carries on.
				if ( ! is_int( $remaining ) || 0 === $remaining ) {
					self::track( (int) $collection_id, 0 );
				}

				if ( $this->out_of_time( $started ) ) {
					return;
				}
			}
		} finally {
			delete_option( self::LOCK_OPTION );
		}
	}

	private function out_of_time( float $started ): bool {
		return microtime( true ) - $started >= $this->time_budget;
	}

	/**
	 * Takes the lock so two ticks (two tabs, two people) don't work on the
	 * same documents at once. `add_option()` only inserts a missing row, so
	 * one request wins.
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
