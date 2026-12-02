<?php
/**
 * Notion REST surface for the Cortext importer.
 *
 * Three routes, all gated by `X-Notion-Key`:
 *
 *   - GET  /cortext/v1/notion/collections
 *       Returns every data source the integration can reach as
 *       `{ collections: [ { id, title } ] }`. Used to populate the
 *       Import screen's list. The server owns the Notion API contract;
 *       the client never speaks Notion's protocol directly.
 *
 *   - POST /cortext/v1/notion/import/start
 *       Body:   `{ data_source_id }`. Creates the Cortext collection +
 *       fields up front and returns `{ job_id, collection_id, status }`.
 *
 *   - POST /cortext/v1/notion/import/{job_id}/tick
 *       Rows phase: pulls one page of rows from Notion and writes them.
 *       Content phase, once every row exists: fetches the rows' page
 *       content for a few seconds and writes each row's body as it
 *       completes. Client loops until `has_more: false`.
 *
 * When a job stops, done or not, what it couldn't bring across is saved
 * in `ReportStore` for the Import screen's recent imports.
 *
 * No background queue: the client orchestrates the tick loop and shows
 * progress. If the tab closes mid-import the partial collection stays
 * in Cortext; re-running Import always produces a new copy (per v1
 * product decision).
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\Import\Report;
use Cortext\Import\ReportStore;
use Cortext\Notion\Client;
use Cortext\Notion\Importer;
use WP_Error;
use WP_REST_Request;
use WP_REST_Response;

final class NotionController {

	private const NAMESPACE         = 'cortext/v1';
	private const TICK_PAGE_SIZE    = 50;
	private const JOB_OPTION_PREFIX = 'cortext_notion_import_';

	/**
	 * Seconds a content tick keeps fetching before it hands back to the
	 * client. Well under PHP's usual 30 s limit even when the last request
	 * takes the client's full 15 s timeout.
	 */
	private const CONTENT_TICK_SECONDS = 8;

	/**
	 * Notion blocks whose children are separate pages, not part of this
	 * page's content.
	 */
	private const SEPARATE_PAGE_TYPES = array( 'child_page', 'child_database' );

	/**
	 * Seconds a tick's lock on its job holds before another tick may take
	 * it over. Longer than any tick runs, so it only expires when a tick
	 * died without releasing it.
	 */
	private const TICK_LOCK_SECONDS = 60;

	/**
	 * Seconds the client waits before trying again while another tick of
	 * the same job is still running.
	 */
	private const BUSY_RETRY_SECONDS = 2;

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		register_rest_route(
			self::NAMESPACE,
			'/notion/collections',
			array(
				'methods'             => 'GET',
				'callback'            => array( $this, 'list_collections' ),
				'permission_callback' => array( $this, 'can_import' ),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/notion/import/start',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'start' ),
				'permission_callback' => array( $this, 'can_import' ),
				'args'                => array(
					'data_source_id' => array(
						'type'     => 'string',
						'required' => true,
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/notion/import/(?P<job_id>[a-zA-Z0-9_-]+)/tick',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'tick' ),
				'permission_callback' => array( $this, 'can_import' ),
				'args'                => array(
					'job_id' => array(
						'type'     => 'string',
						'required' => true,
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/notion/import/(?P<job_id>[a-zA-Z0-9_-]+)/finish',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'finish' ),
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

	public function can_import(): bool {
		return current_user_can( 'edit_posts' );
	}

	// -----------------------------------------------------------------
	// /collections
	// -----------------------------------------------------------------

	/**
	 * GET /cortext/v1/notion/collections
	 *
	 * Paginates Notion's `/search` filtered to data sources and
	 * returns the minimal shape the Import screen needs: id + title.
	 * No schema is shipped; the create-collection step fetches schemas
	 * fresh when the user actually imports.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 */
	public function list_collections( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$client = $this->client( $request );
		if ( is_wp_error( $client ) ) {
			return $client;
		}

		$raw = $client->paginate(
			'/search',
			array(
				'filter'    => array(
					'value'    => 'data_source',
					'property' => 'object',
				),
				'page_size' => 100,
			)
		);
		if ( is_wp_error( $raw ) ) {
			return $raw;
		}

		$collections = array();
		foreach ( $raw as $data_source ) {
			$collections[] = array(
				'id'    => (string) ( $data_source['id'] ?? '' ),
				'title' => $this->data_source_title( $data_source ),
			);
		}

		return new WP_REST_Response( array( 'collections' => $collections ), 200 );
	}

	// -----------------------------------------------------------------
	// /import/start
	// -----------------------------------------------------------------

	/**
	 * POST /cortext/v1/notion/import/start
	 *
	 * Fetches the data source schema, lets `Importer` create the
	 * Cortext collection + fields, then stamps a job record so
	 * subsequent ticks can resume the cursor.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 */
	public function start( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$client = $this->client( $request );
		if ( is_wp_error( $client ) ) {
			return $client;
		}

		$data_source_id = trim( (string) $request->get_param( 'data_source_id' ) );
		if ( '' === $data_source_id ) {
			return new WP_Error(
				'cortext_notion_missing_data_source',
				/* translators: data_source_id is a Notion API property name and must remain unchanged. */
				__( 'Missing data_source_id.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$schema = $client->get( '/data_sources/' . rawurlencode( $data_source_id ) );
		if ( is_wp_error( $schema ) ) {
			return $schema;
		}

		$importer      = new Importer();
		$report        = new Report();
		$collection_id = $importer->create_collection( $schema, $report );
		if ( is_wp_error( $collection_id ) ) {
			return new WP_Error(
				'cortext_notion_import_collection_failed',
				$collection_id->get_error_message(),
				array( 'status' => 500 )
			);
		}

		$job_id = wp_generate_uuid4();
		$this->save_job(
			$job_id,
			array(
				'collection_id'   => (int) $collection_id,
				'collection_slug' => (string) get_post_field( 'post_name', (int) $collection_id ),
				'data_source_id'  => $data_source_id,
				'cursor'          => null,
				'processed'       => 0,
				'phase'           => 'rows',
				'content_done'    => 0,
				'skipped'         => $report->to_array(),
				'status'          => 'running',
				'message'         => null,
				'started_at'      => time(),
			)
		);
		$this->save_content_state( $job_id, self::empty_content_state() );

		return $this->job_response( $job_id, $this->load_job( $job_id ) );
	}

	// -----------------------------------------------------------------
	// /import/{job_id}/tick
	// -----------------------------------------------------------------

	/**
	 * POST /cortext/v1/notion/import/{job_id}/tick
	 *
	 * Runs the next step of the import: one page of rows, or a few seconds
	 * of page content once every row exists. Returns the updated job state
	 * so the client knows whether to call again. When the collection is
	 * archived or trashed, the job stops with an `error` status and a
	 * message instead of writing.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 */
	public function tick( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$client = $this->client( $request );
		if ( is_wp_error( $client ) ) {
			return $client;
		}

		$job_id = (string) $request->get_param( 'job_id' );
		if ( null === $this->load_job( $job_id ) ) {
			return new WP_Error(
				'cortext_notion_import_job_not_found',
				__( 'Import job not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		// A retried tick can arrive while the one it replaces is still
		// running, for example after the connection dropped. Two ticks
		// working from the same saved state would write the same rows or
		// content twice, so the second one waits its turn.
		if ( ! $this->lock_job( $job_id ) ) {
			return new WP_Error(
				'cortext_notion_import_busy',
				__( 'The import is still working on the previous step.', 'cortext' ),
				array(
					'status'      => 429,
					'retry_after' => self::BUSY_RETRY_SECONDS,
				)
			);
		}

		try {
			// Read the job once holding the lock, so it includes whatever
			// the previous tick saved.
			return $this->run_tick( $client, $job_id, (array) $this->load_job( $job_id ) );
		} finally {
			$this->unlock_job( $job_id );
		}
	}

	/**
	 * Runs one tick of a job while holding its lock.
	 *
	 * @param Client $client Notion client.
	 * @param string $job_id Job identifier.
	 * @param array  $job    Job state.
	 */
	private function run_tick( Client $client, string $job_id, array $job ): WP_REST_Response|WP_Error {
		// Idempotency: ticking a finished job returns its terminal state.
		if ( 'running' !== $job['status'] ) {
			return $this->job_response( $job_id, $job );
		}

		if ( 'content' === $job['phase'] ) {
			return $this->tick_content( $client, $job_id, $job );
		}

		$body = array( 'page_size' => self::TICK_PAGE_SIZE );
		if ( ! empty( $job['cursor'] ) ) {
			$body['start_cursor'] = (string) $job['cursor'];
		}

		$response = $client->post(
			'/data_sources/' . rawurlencode( (string) $job['data_source_id'] ) . '/query',
			$body
		);
		if ( is_wp_error( $response ) ) {
			// Leave status=running so the client can retry the same
			// tick after backing off.
			return $response;
		}

		$results  = is_array( $response['results'] ?? null ) ? $response['results'] : array();
		$has_more = ! empty( $response['has_more'] );
		$cursor   = $has_more ? ( $response['next_cursor'] ?? null ) : null;

		$stopped_message = $this->hidden_collection_message( (int) $job['collection_id'] );
		if ( null !== $stopped_message ) {
			$job['status']  = 'error';
			$job['message'] = $stopped_message;
			$this->save_job( $job_id, $job );

			return $this->job_response( $job_id, $job );
		}

		$importer       = new Importer();
		$report         = new Report( $job['skipped'] );
		$row_ids        = $importer->import_rows( (int) $job['collection_id'], $results, $report );
		$job['skipped'] = $report->to_array();

		$state          = $this->load_content_state( $job_id );
		$state['queue'] = array_merge( $state['queue'], $row_ids );
		$this->save_content_state( $job_id, $state );

		$job['processed'] += count( $row_ids );
		$job['cursor']     = $cursor;
		if ( ! $has_more ) {
			// Every row exists now, so links between them can resolve
			// while their content comes in.
			$job['phase']  = 'content';
			$job['status'] = array() === $state['queue'] ? 'done' : 'running';
		}
		$this->save_job( $job_id, $job );

		return $this->job_response( $job_id, $job );
	}

	/**
	 * Content phase of a tick: fetches the queued rows' Notion content
	 * until the time budget runs out, writing each row's body once its
	 * whole block tree is in. Progress through a page is saved when the
	 * tick ends, also on an error, so a rate limit or a long page picks up
	 * where it stopped on the next tick.
	 *
	 * @param Client $client Notion client.
	 * @param string $job_id Job identifier.
	 * @param array  $job    Job state.
	 */
	private function tick_content( Client $client, string $job_id, array $job ): WP_REST_Response|WP_Error {
		$stopped_message = $this->hidden_collection_message( (int) $job['collection_id'] );
		if ( null !== $stopped_message ) {
			$job['status']  = 'error';
			$job['message'] = $stopped_message;
			$this->save_job( $job_id, $job );

			return $this->job_response( $job_id, $job );
		}

		$state = $this->load_content_state( $job_id );

		/**
		 * Filters how many seconds one content tick keeps fetching from
		 * Notion. It always makes at least one request.
		 *
		 * @param int $seconds Time budget per tick.
		 */
		$deadline  = microtime( true ) + (float) apply_filters( 'cortext_notion_content_tick_seconds', self::CONTENT_TICK_SECONDS );
		$requested = false;
		$importer  = new Importer();
		$report    = new Report( $job['skipped'] );

		while ( true ) {
			if ( null === $state['page'] ) {
				if ( array() === $state['queue'] ) {
					$job['status'] = 'done';
					break;
				}
				$row_id        = (int) $state['queue'][0];
				$page_id       = (string) get_post_meta( $row_id, Importer::META_ROW_PAGE_ID, true );
				$state['page'] = array(
					'row_id'   => $row_id,
					'root'     => $page_id,
					'pending'  => '' === $page_id ? array() : array( array( $page_id, null ) ),
					'blocks'   => array(),
					'children' => array(),
				);
			}

			if ( array() === $state['page']['pending'] ) {
				$importer->import_content(
					(int) $state['page']['row_id'],
					$this->block_tree( $state['page'], (string) $state['page']['root'] ),
					$report
				);
				$job['skipped'] = $report->to_array();
				array_shift( $state['queue'] );
				$state['page'] = null;
				++$job['content_done'];
				// Save right away: if the tick dies later on, the row
				// isn't written twice when the import tries again.
				$this->save_content_state( $job_id, $state );
				$this->save_job( $job_id, $job );
				continue;
			}

			if ( $requested && microtime( true ) >= $deadline ) {
				break;
			}

			$fetch                     = array_pop( $state['page']['pending'] );
			list( $block_id, $cursor ) = $fetch;
			$parent_id                 = (string) ( $fetch[2] ?? $block_id );

			$response  = $client->get_children( (string) $block_id, $cursor );
			$requested = true;
			if ( is_wp_error( $response ) ) {
				if ( $this->is_unreachable( $response ) ) {
					// Gone from Notion or no longer shared, like a row
					// deleted after the rows came in or the original of a
					// synced block on a page that isn't shared. Record it
					// and carry on with the rest.
					$report->add(
						Report::UNREADABLE,
						$parent_id === $state['page']['root']
							? 'page'
							: (string) ( $state['page']['blocks'][ $parent_id ]['type'] ?? 'unsupported' ),
						(int) $state['page']['row_id']
					);
					$job['skipped'] = $report->to_array();
					continue;
				}
				// Put the request back so the retried tick repeats it.
				$state['page']['pending'][] = $fetch;
				$this->save_content_state( $job_id, $state );
				$this->save_job( $job_id, $job );
				return $response;
			}

			$this->add_fetched_children( $state['page'], $parent_id, $response, (string) $block_id );
		}

		$this->save_content_state( $job_id, $state );
		$this->save_job( $job_id, $job );

		return $this->job_response( $job_id, $job );
	}

	/**
	 * Records one page of fetched children and queues the fetches they
	 * need: the next page of the same parent, and the children of any
	 * block that has some.
	 *
	 * @param array  $page      In-progress page state, updated in place.
	 * @param string $parent_id Block the fetched children belong under.
	 * @param array  $response  Notion list response.
	 * @param string $fetch_id  Block whose children were fetched, when it
	 *                          differs from `$parent_id` (a synced block's
	 *                          original).
	 */
	private function add_fetched_children( array &$page, string $parent_id, array $response, string $fetch_id = '' ): void {
		$fetch_id = '' === $fetch_id ? $parent_id : $fetch_id;
		foreach ( (array) ( $response['results'] ?? array() ) as $block ) {
			if ( ! is_array( $block ) || ! isset( $block['id'], $block['type'] ) ) {
				continue;
			}
			$id   = (string) $block['id'];
			$type = (string) $block['type'];
			// The original of a synced block and its copies on the same
			// page share their nested blocks; fetch those children once.
			$seen = isset( $page['blocks'][ $id ] );

			// Keep only what conversion reads; the state is stored between
			// ticks.
			$page['blocks'][ $id ]            = array(
				'id'   => $id,
				'type' => $type,
				$type  => $block[ $type ] ?? array(),
			);
			$page['children'][ $parent_id ][] = $id;

			$synced_from = (string) ( $block['synced_block']['synced_from']['block_id'] ?? '' );
			if ( 'synced_block' === $type && '' !== $synced_from ) {
				// A copy of a synced block shows the original's content.
				$page['pending'][] = array( $synced_from, null, $id );
			} elseif ( ! $seen && ! empty( $block['has_children'] ) && ! in_array( $type, self::SEPARATE_PAGE_TYPES, true ) ) {
				$page['pending'][] = array( $id, null );
			}
		}

		if ( ! empty( $response['has_more'] ) && ! empty( $response['next_cursor'] ) ) {
			$page['pending'][] = array( $fetch_id, (string) $response['next_cursor'], $parent_id );
		}
	}

	/**
	 * Whether Notion answered that the block doesn't exist for this
	 * integration, as opposed to a failure worth retrying. A bad token is a
	 * 401, so it still stops the import.
	 *
	 * @param WP_Error $error Client error.
	 */
	private function is_unreachable( WP_Error $error ): bool {
		$status = (int) ( $error->get_error_data()['status'] ?? 0 );
		return 403 === $status || 404 === $status;
	}

	/**
	 * Nests a page's fetched blocks under their parents, starting at
	 * `$parent_id`.
	 *
	 * @param array  $page      Page state with `blocks` and `children`.
	 * @param string $parent_id Block or page id.
	 * @return array[] Notion blocks with their `children`.
	 */
	private function block_tree( array $page, string $parent_id ): array {
		$tree = array();
		foreach ( $page['children'][ $parent_id ] ?? array() as $id ) {
			$block             = $page['blocks'][ $id ];
			$block['children'] = $this->block_tree( $page, (string) $id );
			$tree[]            = $block;
		}
		return $tree;
	}

	// -----------------------------------------------------------------
	// /import/{job_id}/finish
	// -----------------------------------------------------------------

	/**
	 * POST /cortext/v1/notion/import/{job_id}/finish
	 *
	 * Best-effort cleanup: deletes the job record once the client is done
	 * with it. A job still running is one the client gave up on, after an
	 * error it couldn't get past: it's stopped as an `error` with the
	 * client's `message`, so it shows in the recent imports with what it
	 * skipped so far. A 404 means the job is already gone, which the
	 * client should treat as success.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 */
	public function finish( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$job_id = (string) $request->get_param( 'job_id' );
		if ( null === $this->load_job( $job_id ) ) {
			return new WP_Error(
				'cortext_notion_import_job_not_found',
				__( 'Import job not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		// A tick still running would save the job again after it's gone.
		if ( ! $this->lock_job( $job_id ) ) {
			return new WP_Error(
				'cortext_notion_import_busy',
				__( 'The import is still working on the previous step.', 'cortext' ),
				array(
					'status'      => 429,
					'retry_after' => self::BUSY_RETRY_SECONDS,
				)
			);
		}

		$job = (array) $this->load_job( $job_id );
		if ( 'running' === $job['status'] ) {
			$message        = trim( (string) $request->get_param( 'message' ) );
			$job['status']  = 'error';
			$job['message'] = '' === $message ? __( 'The import stopped before it finished.', 'cortext' ) : $message;
			$this->save_job( $job_id, $job );
		}

		delete_option( self::JOB_OPTION_PREFIX . $job_id );
		delete_option( self::content_option( $job_id ) );
		$this->unlock_job( $job_id );

		/**
		 * TODO: Avoid zombie jobs if something goes wrong. One simple
		 * mitigation would be to periodically find them by querying the
		 * options table and deleting those older than X.
		 *
		 * @example
		 * $wpdb->get_results("SELECT * FROM {$wpdb->options} WHERE `option_name` LIKE 'cortext_notion_import_%'")
		 */

		return new WP_REST_Response( array( 'finished' => true ), 200 );
	}

	// -----------------------------------------------------------------
	// Internals
	// -----------------------------------------------------------------

	/**
	 * Build a Notion client for this request from the `X-Notion-Key`
	 * header, or return the matching WP_Error when the header is missing.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 * @return Client|WP_Error Client instance, or WP_Error when the key is missing.
	 */
	private function client( WP_REST_Request $request ) {
		$key = trim( (string) $request->get_header( 'x_notion_key' ) );
		if ( '' === $key ) {
			return new WP_Error(
				'cortext_notion_missing_key',
				__( 'Missing Notion connection token.', 'cortext' ),
				array( 'status' => 400 )
			);
		}
		return new Client( $key );
	}

	/**
	 * Serialise a job record into the wire shape the client renders.
	 *
	 * @param string $job_id Job identifier.
	 * @param array  $job    Job state from the option store.
	 */
	private function job_response( string $job_id, array $job ): WP_REST_Response {
		return new WP_REST_Response(
			array(
				'job_id'          => $job_id,
				'collection_id'   => (int) $job['collection_id'],
				'collection_slug' => (string) ( $job['collection_slug'] ?? '' ),
				'processed'       => (int) $job['processed'],
				'phase'           => (string) $job['phase'],
				'content_done'    => (int) $job['content_done'],
				'skipped'         => (object) self::skipped_counts( $job['skipped'] ),
				'status'          => (string) $job['status'],
				'has_more'        => 'running' === $job['status'],
				'message'         => $job['message'] ?? null,
			),
			200
		);
	}

	/**
	 * A job's report without its documents, which only the recent imports
	 * list needs, so tick responses stay small.
	 *
	 * @param array $skipped `Report::to_array()`.
	 * @return array<string,array{count:int,kinds:array<string,int>}>
	 */
	private static function skipped_counts( array $skipped ): array {
		$counts = array();
		foreach ( $skipped as $reason => $entry ) {
			$counts[ $reason ] = array(
				'count' => $entry['count'],
				'kinds' => $entry['kinds'],
			);
		}
		return $counts;
	}

	/**
	 * Explains why an import stops when its collection is archived or
	 * trashed, or returns null while the collection is active.
	 *
	 * @param int $collection_id Collection the import writes into.
	 */
	private function hidden_collection_message( int $collection_id ): ?string {
		$status = get_post_status( $collection_id );
		if ( Documents::STATUS_ARCHIVED === $status ) {
			return __( 'The collection was archived, so the import stopped.', 'cortext' );
		}
		if ( Documents::STATUS_TRASH === $status ) {
			return __( 'The collection was moved to Trash, so the import stopped.', 'cortext' );
		}

		return null;
	}

	private function load_job( string $job_id ): ?array {
		$value = get_option( self::JOB_OPTION_PREFIX . $job_id, null );
		if ( ! is_array( $value ) ) {
			return null;
		}
		return $value;
	}

	/**
	 * Saves the job, and the first time it's saved stopped, adds it to the
	 * recent imports. The job's own option goes away on `/finish`, which the
	 * client may never send, so the report can't wait for it.
	 *
	 * @param string $job_id Job identifier.
	 * @param array  $job    Job state.
	 */
	private function save_job( string $job_id, array $job ): void {
		if ( 'running' !== $job['status'] && empty( $job['reported'] ) ) {
			ReportStore::add(
				array(
					'id'            => $job_id,
					'source'        => 'notion',
					'collection_id' => (int) $job['collection_id'],
					'status'        => (string) $job['status'],
					'message'       => $job['message'] ?? null,
					'processed'     => (int) $job['processed'],
					'skipped'       => $job['skipped'],
				)
			);
			$job['reported'] = true;
		}
		update_option( self::JOB_OPTION_PREFIX . $job_id, $job, false );
	}

	/**
	 * The content phase's working state, kept apart from the job record
	 * because it holds fetched blocks and can grow large:
	 *   - queue: row ids still waiting for content, current one first.
	 *   - page:  the row being fetched (`row_id`, `root` page id, `pending`
	 *            `[block_id, cursor, parent_id?]` fetches, where the parent
	 *            differs only for synced copies, fetched `blocks` by id and
	 *            `children` ids by parent), or null between rows.
	 *
	 * @param string $job_id Job identifier.
	 */
	private function load_content_state( string $job_id ): array {
		$value = get_option( self::content_option( $job_id ), null );
		return is_array( $value ) ? $value : self::empty_content_state();
	}

	private function save_content_state( string $job_id, array $state ): void {
		update_option( self::content_option( $job_id ), $state, false );
	}

	/**
	 * Takes the job's tick lock, or returns false while another tick holds
	 * it. A lock older than `TICK_LOCK_SECONDS` belonged to a tick that
	 * died, so it's taken over. The lock row is inserted with `INSERT
	 * IGNORE`, the way WordPress locks core updates, so only one of two
	 * ticks arriving together gets it.
	 *
	 * @param string $job_id Job identifier.
	 */
	private function lock_job( string $job_id ): bool {
		global $wpdb;

		$name    = self::lock_option( $job_id );
		$expires = (int) get_option( $name, 0 );
		if ( $expires > time() ) {
			return false;
		}
		if ( $expires > 0 ) {
			delete_option( $name );
		}

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$locked = (bool) $wpdb->query(
			$wpdb->prepare(
				"INSERT IGNORE INTO `$wpdb->options` ( `option_name`, `option_value`, `autoload` ) VALUES ( %s, %s, 'off' )",
				$name,
				(string) ( time() + self::TICK_LOCK_SECONDS )
			)
		);
		// The row went in behind the options cache; drop what it might
		// remember so the next request reads the lock from the database.
		wp_cache_delete( $name, 'options' );
		wp_cache_delete( 'notoptions', 'options' );

		return $locked;
	}

	private function unlock_job( string $job_id ): void {
		delete_option( self::lock_option( $job_id ) );
	}

	private static function lock_option( string $job_id ): string {
		return self::JOB_OPTION_PREFIX . $job_id . '_lock';
	}

	private static function empty_content_state(): array {
		return array(
			'queue' => array(),
			'page'  => null,
		);
	}

	private static function content_option( string $job_id ): string {
		return self::JOB_OPTION_PREFIX . $job_id . '_content';
	}

	private function data_source_title( array $data_source ): string {
		$fragments = $data_source['title'] ?? array();
		if ( ! is_array( $fragments ) ) {
			return '';
		}
		$parts = array();
		foreach ( $fragments as $fragment ) {
			if ( isset( $fragment['plain_text'] ) ) {
				$parts[] = (string) $fragment['plain_text'];
			}
		}
		return implode( '', $parts );
	}
}
