<?php
/**
 * The bookkeeping every client-driven import job shares.
 *
 * An import runs as a job the browser drives: `start` creates it, each
 * `tick` does a few seconds of work, and `finish` removes it. Between
 * requests the job lives in an option named after its source and id. A
 * tick holds the job's lock while it runs, so a retried tick can't work
 * from the same saved state as the one it replaces, and stops starting new
 * steps once its time budget runs out. The first time a job is saved
 * stopped, it goes to the recent imports.
 *
 * Which phases a job has and what its state holds beyond the counts the
 * recent imports list is up to each source.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Import;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\PostType\DocumentFreeze;
use Cortext\Runtime\UsageStats;
use WP_Error;

final class JobRunner {

	/**
	 * Seconds a tick's lock on its job holds before another tick may take
	 * it over. Longer than any tick runs, so it only expires when a tick
	 * died without releasing it.
	 */
	public const TICK_LOCK_SECONDS = 60;

	/**
	 * Seconds the client waits before trying again while another tick of
	 * the same job is still running.
	 */
	public const BUSY_RETRY_SECONDS = 2;

	/**
	 * Sets up the jobs of one source.
	 *
	 * @param string $option_prefix  Start of each job's option name, like
	 *                               `cortext_notion_import_`.
	 * @param string $error_prefix   Start of the error codes, like
	 *                               `cortext_notion_import`.
	 * @param string $source         Source the recent imports name when the
	 *                               job doesn't say.
	 * @param string $seconds_filter Filter for a tick's time budget.
	 * @param int    $seconds        Time budget of a tick, in seconds.
	 */
	public function __construct(
		private string $option_prefix,
		private string $error_prefix,
		private string $source,
		private string $seconds_filter,
		private int $seconds
	) {}

	/**
	 * A new job id.
	 */
	public function new_id(): string {
		return wp_generate_uuid4();
	}

	/**
	 * Option name of the job, or of something kept for it when a suffix is
	 * given.
	 *
	 * @param string $job_id Job identifier.
	 * @param string $suffix Optional suffix, like `_content`.
	 */
	public function option( string $job_id, string $suffix = '' ): string {
		return $this->option_prefix . $job_id . $suffix;
	}

	/**
	 * The saved job, or null when there's none.
	 *
	 * @param string $job_id Job identifier.
	 */
	public function load( string $job_id ): ?array {
		$value = get_option( $this->option( $job_id ), null );
		return is_array( $value ) ? $value : null;
	}

	/**
	 * Saves the job, and the first time it's saved stopped, adds it to the
	 * recent imports. The job's own option goes away on `/finish`, which the
	 * client may never send, so the report can't wait for it.
	 *
	 * @param string $job_id Job identifier.
	 * @param array  $job    Job state.
	 */
	public function save( string $job_id, array $job ): void {
		if ( 'running' !== $job['status'] && empty( $job['reported'] ) ) {
			ReportStore::add(
				array(
					'id'          => $job_id,
					'source'      => (string) ( $job['source'] ?? $this->source ),
					'kind'        => (string) $job['kind'],
					'document_id' => (int) $job['document_id'],
					'status'      => (string) $job['status'],
					'message'     => $job['message'] ?? null,
					'processed'   => (int) $job['processed'],
					'updating'    => (bool) $job['updating'],
					'created'     => (int) $job['created'],
					'updated'     => (int) $job['updated'],
					'trashed'     => (int) $job['trashed'],
					'left'        => (int) ( $job['left'] ?? 0 ),
					'skipped'     => $job['skipped'],
				)
			);
			( new UsageStats() )->send(
				array( UsageStats::GROUP_IMPORT => array( (string) ( $job['source'] ?? $this->source ) . '-' . $job['status'] ) )
			);
			$job['reported'] = true;
		}
		update_option( $this->option( $job_id ), $job, false );
	}

	/**
	 * Removes the job.
	 *
	 * @param string $job_id Job identifier.
	 */
	public function delete( string $job_id ): void {
		delete_option( $this->option( $job_id ) );
	}

	/**
	 * Takes the job's tick lock, or returns false while another tick holds
	 * it.
	 *
	 * @param string $job_id Job identifier.
	 */
	public function lock( string $job_id ): bool {
		return Lock::take( $this->option( $job_id, '_lock' ), self::TICK_LOCK_SECONDS );
	}

	/**
	 * Lets the job's tick lock go.
	 *
	 * @param string $job_id Job identifier.
	 */
	public function unlock( string $job_id ): void {
		Lock::release( $this->option( $job_id, '_lock' ) );
	}

	/**
	 * When the current tick has to hand back to the client.
	 */
	public function deadline(): float {
		/**
		 * Filters how many seconds one tick keeps working. It always makes
		 * at least one step. The filter's name depends on the source, like
		 * `cortext_notion_content_tick_seconds`.
		 *
		 * @param int $seconds Time budget per tick.
		 */
		return microtime( true ) + (float) apply_filters( $this->seconds_filter, $this->seconds ); // phpcs:ignore WordPress.NamingConventions.ValidHookName.UseUnderscores
	}

	/**
	 * Error for a job that isn't there.
	 */
	public function not_found(): WP_Error {
		return new WP_Error(
			$this->error_prefix . '_job_not_found',
			__( 'Import job not found.', 'cortext' ),
			array( 'status' => 404 )
		);
	}

	/**
	 * Error for a tick that arrived while another one holds the lock.
	 */
	public function busy(): WP_Error {
		return new WP_Error(
			$this->error_prefix . '_busy',
			__( 'The import is still working on the previous step.', 'cortext' ),
			array(
				'status'      => 429,
				'retry_after' => self::BUSY_RETRY_SECONDS,
			)
		);
	}

	/**
	 * Runs one step of the job while holding its lock, with the job as the
	 * last tick saved it.
	 *
	 * @param string   $job_id Job identifier.
	 * @param callable $step   Receives the job; its return value is passed on.
	 * @return mixed What the step returned, or the busy error.
	 */
	public function locked( string $job_id, callable $step ): mixed {
		if ( ! $this->lock( $job_id ) ) {
			return $this->busy();
		}
		try {
			// Read the job once holding the lock, so it includes whatever
			// the previous tick saved.
			return $step( (array) $this->load( $job_id ) );
		} finally {
			$this->unlock( $job_id );
		}
	}

	/**
	 * The error that stops an import from updating what an earlier import
	 * of the same page or collection made, or null when it can: the user
	 * has to be able to edit it, and it can't be archived or locked.
	 *
	 * @param int  $document_id Page or collection an earlier import made.
	 * @param bool $is_page     Whether it's a page.
	 */
	public function refuse_update( int $document_id, bool $is_page ): ?WP_Error {
		// An import can pick several collections, so the message names the
		// one that stops it.
		$title = (string) get_post_field( 'post_title', $document_id );
		if ( ! current_user_can( 'edit_post', $document_id ) ) {
			return new WP_Error(
				$this->error_prefix . '_forbidden',
				$is_page
					? __( 'This page was imported before, and you can’t edit it.', 'cortext' )
					/* translators: %s: collection title */
					: sprintf( __( '“%s” was imported before, and you can’t edit it.', 'cortext' ), $title ),
				array( 'status' => rest_authorization_required_code() )
			);
		}

		$message = null;
		if ( Documents::STATUS_ARCHIVED === get_post_status( $document_id ) ) {
			$message = $is_page
				? __( 'This page was imported before and is archived. Unarchive it to import it again.', 'cortext' )
				/* translators: %s: collection title */
				: sprintf( __( '“%s” was imported before and is archived. Unarchive it to import it again.', 'cortext' ), $title );
		} elseif ( DocumentFreeze::is_frozen( $document_id ) ) {
			$message = $is_page
				? __( 'This page was imported before and is locked. Unlock it to import it again.', 'cortext' )
				/* translators: %s: collection title */
				: sprintf( __( '“%s” was imported before and is locked. Unlock it to import it again.', 'cortext' ), $title );
		}

		return null === $message ? null : new WP_Error( $this->error_prefix . '_collection_blocked', $message, array( 'status' => 409 ) );
	}

	/**
	 * Explains why an import stops when the collection it writes into is
	 * archived or trashed, or returns null while it's active.
	 *
	 * @param int $collection_id Collection the import writes into.
	 */
	public static function hidden_collection_message( int $collection_id ): ?string {
		$status = get_post_status( $collection_id );
		if ( Documents::STATUS_ARCHIVED === $status ) {
			return sprintf(
				/* translators: %s: collection title */
				__( '%s was archived, so the import stopped.', 'cortext' ),
				get_post_field( 'post_title', $collection_id )
			);
		}
		if ( Documents::STATUS_TRASH === $status ) {
			return sprintf(
				/* translators: %s: collection title */
				__( '%s was moved to Trash, so the import stopped.', 'cortext' ),
				get_post_field( 'post_title', $collection_id )
			);
		}
		return null;
	}
}
