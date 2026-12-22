<?php
/**
 * REST routes that import post types with Secure Custom Fields.
 *
 * `GET /scf/sources` lists the post types with SCF fields the current user
 * can import. An import runs as a job the browser drives, like a Notion
 * one: `start` makes or updates a collection for each post type picked
 * and its properties, `tick` writes rows until its time is up, then the
 * links between them, and `finish` drops the job.
 *
 * Phases, reported as `phase`:
 *   - `rows`: each post type in turn, a batch of posts at a time. Once a
 *     post type's posts are all in, its rows whose post is gone go to
 *     Trash.
 *   - `relations`: links between the rows of the post types imported
 *     together.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Import\JobRunner;
use Cortext\Import\Report;
use Cortext\SCF\Importer;
use Cortext\SCF\Source;
use Cortext\Sync\RunLedger;
use WP_Error;
use WP_REST_Request;
use WP_REST_Response;

final class SCFController {

	private const NAMESPACE = 'cortext/v1';
	private const SOURCE    = 'scf';

	/** Posts written per step of a rows tick. */
	private const BATCH_SIZE = 25;

	/** Seconds after which a tick stops starting new steps. */
	private const TICK_SECONDS = 8;

	private Source $source;
	private Importer $importer;
	private JobRunner $jobs;

	/**
	 * Sets up the controller.
	 *
	 * @param Source|null $source Where posts and fields are read from.
	 */
	public function __construct( ?Source $source = null ) {
		$this->source   = $source ?? new Source();
		$this->importer = new Importer( $this->source );
		$this->jobs     = new JobRunner( 'cortext_scf_import_', 'cortext_scf_import', self::SOURCE, 'cortext_scf_import_tick_seconds', self::TICK_SECONDS );
	}

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		register_rest_route(
			self::NAMESPACE,
			'/scf/sources',
			array(
				'methods'             => 'GET',
				'callback'            => array( $this, 'sources' ),
				'permission_callback' => array( $this, 'can_import' ),
			)
		);
		register_rest_route(
			self::NAMESPACE,
			'/scf/import/start',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'start' ),
				'permission_callback' => array( $this, 'can_import' ),
				'args'                => array(
					'post_types' => array(
						'type'     => 'array',
						'items'    => array( 'type' => 'string' ),
						'required' => true,
						'minItems' => 1,
					),
				),
			)
		);
		foreach ( array( 'tick', 'finish' ) as $step ) {
			register_rest_route(
				self::NAMESPACE,
				'/scf/import/(?P<job_id>[a-zA-Z0-9_-]+)/' . $step,
				array(
					'methods'             => 'POST',
					'callback'            => array( $this, $step ),
					'permission_callback' => array( $this, 'can_import' ),
					'args'                => array(
						'job_id'  => array(
							'type'     => 'string',
							'required' => true,
						),
						'message' => array(
							'type'              => 'string',
							'sanitize_callback' => 'sanitize_text_field',
						),
					),
				)
			);
		}
	}

	public function can_import(): bool {
		return current_user_can( 'edit_posts' );
	}

	/**
	 * Whether the current user can read every post of a post type that an
	 * import brings, drafts and private posts of others included.
	 *
	 * @param string $post_type Post type.
	 */
	private function can_read_all( string $post_type ): bool {
		$type = get_post_type_object( $post_type );
		return null !== $type && current_user_can( $type->cap->edit_others_posts ) && current_user_can( $type->cap->read_private_posts );
	}

	/**
	 * GET /cortext/v1/scf/sources
	 *
	 * Whether SCF is active, and the post types with SCF fields the current
	 * user can import.
	 */
	public function sources(): WP_REST_Response {
		if ( ! $this->source->is_active() ) {
			return new WP_REST_Response(
				array(
					'active'     => false,
					'post_types' => array(),
				),
				200
			);
		}
		$types = array_values(
			array_filter(
				$this->importer->importable_post_types(),
				fn( array $type ): bool => $this->can_read_all( $type['post_type'] )
			)
		);
		return new WP_REST_Response(
			array(
				'active'     => true,
				'post_types' => $types,
			),
			200
		);
	}

	/**
	 * POST /cortext/v1/scf/import/start
	 *
	 * Makes or updates a collection for each post type, with its
	 * properties and the relations between them, and starts the job.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 */
	public function start( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		if ( ! $this->source->is_active() ) {
			return new WP_Error( 'cortext_scf_inactive', __( 'Secure Custom Fields isn’t active.', 'cortext' ), array( 'status' => 400 ) );
		}
		$importable = array_column( $this->importer->importable_post_types(), null, 'post_type' );
		$post_types = array_values( array_unique( array_map( 'strval', (array) $request->get_param( 'post_types' ) ) ) );
		foreach ( $post_types as $post_type ) {
			if ( ! isset( $importable[ $post_type ] ) ) {
				return new WP_Error( 'cortext_scf_unknown_post_type', __( 'That post type has no fields to import.', 'cortext' ), array( 'status' => 400 ) );
			}
			if ( ! $this->can_read_all( $post_type ) ) {
				return new WP_Error( 'cortext_scf_forbidden', __( 'You can’t read every post of that post type.', 'cortext' ), array( 'status' => 403 ) );
			}
			// Checked for every post type before anything is written.
			$existing = $importable[ $post_type ]['document_id'];
			$refused  = $existing > 0 ? $this->jobs->refuse_update( $existing, false ) : null;
			if ( null !== $refused ) {
				return $refused;
			}
		}

		$job_id      = $this->jobs->new_id();
		$report      = new Report();
		$collections = array();
		$by_type     = array();
		foreach ( $post_types as $post_type ) {
			$updating      = $importable[ $post_type ]['document_id'] > 0;
			$collection_id = $this->importer->prepare_collection( $post_type, $importable[ $post_type ]['label'], $report );
			if ( $collection_id instanceof WP_Error ) {
				return $collection_id;
			}
			// Only the newest run takes rows out.
			$this->importer->ledger()->begin_run( $collection_id, $job_id );
			$by_type[ $post_type ] = $collection_id;
			$collections[]         = array(
				'post_type'     => $post_type,
				'document_id'   => $collection_id,
				'document_slug' => (string) get_post_field( 'post_name', $collection_id ),
				'updating'      => $updating,
				'total'         => $this->importer->source_post_count( $post_type ),
				'last_id'       => 0,
				'processed'     => 0,
				'created'       => 0,
				'updated'       => 0,
				'trashed'       => 0,
				'left'          => 0,
			);
		}
		$related = $this->importer->create_relations( $by_type, $report );
		if ( $related instanceof WP_Error ) {
			return $related;
		}

		$job = array(
			'kind'          => 'collection',
			'source'        => self::SOURCE,
			'user_id'       => get_current_user_id(),
			'document_id'   => $collections[0]['document_id'],
			'document_slug' => $collections[0]['document_slug'],
			'updating'      => in_array( true, array_column( $collections, 'updating' ), true ),
			'collections'   => $collections,
			'links'         => array(),
			'processed'     => 0,
			'created'       => 0,
			'updated'       => 0,
			'trashed'       => 0,
			'left'          => 0,
			'phase'         => 'rows',
			'skipped'       => $report->to_array(),
			'status'        => 'running',
			'message'       => null,
		);
		$this->jobs->save( $job_id, $job );

		return $this->job_response( $job_id, $job );
	}

	/**
	 * POST /cortext/v1/scf/import/{job_id}/tick
	 *
	 * @param WP_REST_Request $request Incoming request.
	 */
	public function tick( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$job_id = (string) $request->get_param( 'job_id' );
		$job    = $this->own_job( $job_id );
		if ( is_wp_error( $job ) ) {
			return $job;
		}

		return $this->jobs->locked(
			$job_id,
			function ( array $job ) use ( $job_id ) {
				if ( 'running' !== $job['status'] ) {
					return $this->job_response( $job_id, $job );
				}
				$stopped = $this->hidden_collection_message( $job );
				if ( null !== $stopped ) {
					$job['status']  = 'error';
					$job['message'] = $stopped;
					$this->jobs->save( $job_id, $job );
					return $this->job_response( $job_id, $job );
				}
				// Rows take the source post's last edit as their Last edited.
				RunLedger::follow_edit_times();
				try {
					$job = 'relations' === $job['phase'] ? $this->tick_relations( $job ) : $this->tick_rows( $job_id, $job );
				} finally {
					RunLedger::stop_following_edit_times();
				}
				$this->jobs->save( $job_id, $job );
				return $this->job_response( $job_id, $job );
			}
		);
	}

	/**
	 * Rows phase: posts of each post type in turn until the time is up.
	 *
	 * @param string $job_id Job identifier, which is the run's id.
	 * @param array  $job    Job state.
	 */
	private function tick_rows( string $job_id, array $job ): array {
		$deadline = $this->jobs->deadline();
		$report   = new Report( $job['skipped'] );
		$worked   = false;
		foreach ( $job['collections'] as &$collection ) {
			if ( ! empty( $collection['retired'] ) ) {
				continue;
			}
			while ( true ) {
				if ( $worked && microtime( true ) >= $deadline ) {
					break 2;
				}
				$batch = $this->importer->source_post_ids( $collection['post_type'], (int) $collection['last_id'], self::BATCH_SIZE );
				if ( array() === $batch ) {
					break;
				}
				$written = $this->importer->import_rows( $collection['document_id'], $collection['post_type'], $batch, $job_id, $report, array_column( $job['collections'], 'post_type' ) );

				$collection['last_id']    = (int) end( $batch );
				$collection['processed'] += count( $batch );
				$collection['created']   += $written['created'];
				$collection['updated']   += $written['updated'];
				$job['processed']        += count( $batch );
				$job['created']          += $written['created'];
				$job['updated']          += $written['updated'];
				$job['links']             = array_merge( $job['links'], $written['links'] );
				$worked                   = true;
				if ( count( $batch ) < self::BATCH_SIZE ) {
					break;
				}
			}
			// Every post is in, so rows whose post is gone can go.
			$retired                = $this->importer->retire_missing_rows( $collection['document_id'], $job_id );
			$collection['trashed'] += $retired['trashed'];
			$collection['left']    += $retired['left'];
			$job['trashed']        += $retired['trashed'];
			$job['left']           += $retired['left'];
			$collection['retired']  = true;
		}
		unset( $collection );
		$job['skipped'] = $report->to_array();

		if ( ! in_array( false, array_map( static fn( array $c ): bool => ! empty( $c['retired'] ), $job['collections'] ), true ) ) {
			$job['phase'] = 'relations';
			if ( array() === $job['links'] ) {
				$job['status'] = 'done';
			}
		}
		return $job;
	}

	/**
	 * Relations phase: links between the rows, until the time is up.
	 *
	 * @param array $job Job state.
	 */
	private function tick_relations( array $job ): array {
		$deadline = $this->jobs->deadline();
		$report   = new Report( $job['skipped'] );
		while ( array() !== $job['links'] ) {
			$link   = array_shift( $job['links'] );
			$linked = $this->importer->import_relation( $link['row_id'], $link['field_id'], $link['post_ids'] );
			if ( $linked instanceof WP_Error ) {
				$report->add( Report::SAVE_FAILED, 'relation', $link['row_id'], 1, '', Report::CAUSE_SAVE_ERROR, $linked->get_error_message() );
			}
			if ( microtime( true ) >= $deadline ) {
				break;
			}
		}
		$job['skipped'] = $report->to_array();
		if ( array() === $job['links'] ) {
			$job['status'] = 'done';
		}
		return $job;
	}

	/**
	 * POST /cortext/v1/scf/import/{job_id}/finish
	 *
	 * Drops the job. One still running is stopped as an error first, with
	 * the client's `message`, so it shows in the recent imports.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 */
	public function finish( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$job_id = (string) $request->get_param( 'job_id' );
		$job    = $this->own_job( $job_id );
		if ( is_wp_error( $job ) ) {
			return $job;
		}
		$finished = $this->jobs->locked(
			$job_id,
			function ( array $job ) use ( $request, $job_id ): bool {
				if ( 'running' === $job['status'] ) {
					$message        = trim( (string) $request->get_param( 'message' ) );
					$job['status']  = 'error';
					$job['message'] = '' === $message ? __( 'The import stopped before it finished.', 'cortext' ) : $message;
					$this->jobs->save( $job_id, $job );
				}
				$this->jobs->delete( $job_id );
				return true;
			}
		);
		if ( is_wp_error( $finished ) ) {
			return $finished;
		}
		return new WP_REST_Response( array( 'finished' => true ), 200 );
	}

	/**
	 * Why the import stops when a collection it writes into was archived
	 * or trashed, or null while they're all active.
	 *
	 * @param array $job Job state.
	 */
	private function hidden_collection_message( array $job ): ?string {
		foreach ( $job['collections'] as $collection ) {
			$message = JobRunner::hidden_collection_message( (int) $collection['document_id'] );
			if ( null !== $message ) {
				return $message;
			}
		}
		return null;
	}

	/**
	 * The job, when it's there and the current user started it.
	 *
	 * @param string $job_id Job identifier.
	 * @return array|WP_Error
	 */
	private function own_job( string $job_id ): array|WP_Error {
		$job = $this->jobs->load( $job_id );
		if ( null === $job || get_current_user_id() !== (int) $job['user_id'] ) {
			return $this->jobs->not_found();
		}
		return $job;
	}

	/**
	 * The job in the shape the Import screen reads, like a Notion job's.
	 *
	 * @param string $job_id Job identifier.
	 * @param array  $job    Job state.
	 */
	private function job_response( string $job_id, array $job ): WP_REST_Response {
		$skipped = array();
		foreach ( $job['skipped'] as $reason => $entry ) {
			$skipped[ $reason ] = array(
				'count' => (int) $entry['count'],
				'kinds' => $entry['kinds'],
			);
		}
		return new WP_REST_Response(
			array(
				'job_id'        => $job_id,
				'document_id'   => (int) $job['document_id'],
				'document_slug' => (string) $job['document_slug'],
				'updating'      => (bool) $job['updating'],
				'processed'     => (int) $job['processed'],
				'created'       => (int) $job['created'],
				'updated'       => (int) $job['updated'],
				'trashed'       => (int) $job['trashed'],
				'left'          => (int) $job['left'],
				'phase'         => (string) $job['phase'],
				'content_total' => 0,
				'content_done'  => 0,
				'skipped'       => (object) $skipped,
				'notes'         => array(),
				'collections'   => array_map(
					static fn( array $collection ): array => array(
						'post_type'     => $collection['post_type'],
						'document_id'   => (int) $collection['document_id'],
						'document_slug' => (string) $collection['document_slug'],
						'updating'      => (bool) $collection['updating'],
						'processed'     => (int) $collection['processed'],
						'created'       => (int) $collection['created'],
						'updated'       => (int) $collection['updated'],
						'trashed'       => (int) $collection['trashed'],
						'left'          => (int) $collection['left'],
					),
					$job['collections']
				),
				'status'        => (string) $job['status'],
				'has_more'      => 'running' === $job['status'],
				'message'       => $job['message'] ?? null,
			),
			200
		);
	}
}
