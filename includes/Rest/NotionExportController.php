<?php
/**
 * REST routes for uploading a Notion export file to import.
 *
 *   POST   /cortext/v1/notion/exports               { size } → { id, chunk_size }
 *   POST   /cortext/v1/notion/exports/{id}/chunks   multipart `chunk`, `offset` → { received }
 *   POST   /cortext/v1/notion/exports/{id}/unpack   → { status, summary? }
 *
 * The file comes in chunks no bigger than the site takes in one upload, and
 * is unpacked a few seconds per request: the client calls `unpack` until it
 * answers `ready`, with the pages and collections the export holds, in the
 * shapes Notion's lists come in. The ones picked then import through
 * `notion/import/start` with the export's id.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Import\Lock;
use Cortext\Notion\Export\Export;
use Cortext\Notion\Export\ExportFiles;
use Cortext\PostType\Document;
use WP_Error;
use WP_REST_Request;
use WP_REST_Response;

final class NotionExportController {

	private const NAMESPACE = 'cortext/v1';

	/**
	 * Largest chunk asked for, so one request never holds too much of the
	 * file in memory.
	 */
	private const MAX_CHUNK_BYTES = 8 * MB_IN_BYTES;

	/**
	 * Room left in each request for the form around the chunk.
	 */
	private const FORM_BYTES = 64 * KB_IN_BYTES;

	/**
	 * Seconds one `unpack` request works for.
	 */
	private const UNPACK_SECONDS = 8;

	/**
	 * Seconds an `unpack` request holds the export before another may take
	 * over, in case it died.
	 */
	private const UNPACK_LOCK_SECONDS = 60;

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
		add_action( Export::EXPIRE_HOOK, array( Export::class, 'expire' ) );
	}

	public function register_routes(): void {
		register_rest_route(
			self::NAMESPACE,
			'/notion/exports',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'create' ),
				'permission_callback' => array( $this, 'can_upload' ),
				'args'                => array(
					'size' => array(
						'type'     => 'integer',
						'minimum'  => 1,
						'required' => true,
					),
				),
			)
		);

		$id = '(?P<id>[0-9a-f-]{36})';

		register_rest_route(
			self::NAMESPACE,
			'/notion/exports/' . $id . '/chunks',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'add_chunk' ),
				'permission_callback' => array( $this, 'can_upload' ),
				'args'                => array(
					'offset' => array(
						'type'     => 'integer',
						'minimum'  => 0,
						'required' => true,
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/notion/exports/' . $id . '/unpack',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'unpack' ),
				'permission_callback' => array( $this, 'can_upload' ),
			)
		);
	}

	/**
	 * Importing an export brings its files into the media library, so it
	 * takes being able to upload as well as to import.
	 */
	public function can_upload(): bool {
		return current_user_can( Document::CAPABILITY ) && current_user_can( 'upload_files' );
	}

	/**
	 * POST /cortext/v1/notion/exports
	 *
	 * @param WP_REST_Request $request Incoming request.
	 */
	public function create( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$size = (int) $request->get_param( 'size' );
		if ( $size > Export::max_bytes() ) {
			return new WP_Error(
				'cortext_notion_export_too_big',
				sprintf(
					/* translators: %s: biggest file size the site takes, like "2 GB" */
					__( 'This export is bigger than the site takes (%s). Export fewer pages at a time.', 'cortext' ),
					size_format( Export::max_bytes() )
				),
				array( 'status' => 413 )
			);
		}
		$export = Export::create( $size );
		if ( is_wp_error( $export ) ) {
			return $export;
		}

		return new WP_REST_Response(
			array(
				'id'         => $export->id(),
				'chunk_size' => max( KB_IN_BYTES, min( self::MAX_CHUNK_BYTES, wp_max_upload_size() - self::FORM_BYTES ) ),
			),
			201
		);
	}

	/**
	 * POST /cortext/v1/notion/exports/{id}/chunks
	 *
	 * @param WP_REST_Request $request Incoming request.
	 */
	public function add_chunk( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$export = $this->export( $request );
		if ( is_wp_error( $export ) ) {
			return $export;
		}

		$chunk = $request->get_file_params()['chunk'] ?? null;
		if ( ! is_array( $chunk ) || UPLOAD_ERR_OK !== (int) ( $chunk['error'] ?? UPLOAD_ERR_NO_FILE ) ) {
			return new WP_Error( 'cortext_notion_export_no_chunk', __( 'A part of the export didn\'t arrive. Try again.', 'cortext' ), array( 'status' => 400 ) );
		}

		$added = $export->append( (string) $chunk['tmp_name'], (int) $request->get_param( 'offset' ) );
		if ( is_wp_error( $added ) ) {
			return $added;
		}

		return new WP_REST_Response( array( 'received' => $export->received() ), 200 );
	}

	/**
	 * POST /cortext/v1/notion/exports/{id}/unpack
	 *
	 * @param WP_REST_Request $request Incoming request.
	 */
	public function unpack( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		// A request the client gave up on may still be unpacking, so the
		// export is read only once it's this request's turn.
		$lock = 'cortext_notion_export_' . (string) $request->get_param( 'id' ) . '_lock';
		if ( ! Lock::take( $lock, self::UNPACK_LOCK_SECONDS ) ) {
			return new WP_Error(
				'cortext_notion_export_busy',
				__( 'The export is still unpacking.', 'cortext' ),
				array(
					'status'      => 429,
					'retry_after' => 2,
				)
			);
		}

		/**
		 * Filters how many seconds one request spends unpacking an uploaded
		 * Notion export.
		 *
		 * @param int $seconds Time budget per request.
		 */
		$seconds = (float) apply_filters( 'cortext_notion_export_unpack_seconds', self::UNPACK_SECONDS );
		try {
			$export = $this->export( $request );
			$done   = is_wp_error( $export ) ? $export : $export->unpack( microtime( true ) + $seconds );
		} finally {
			Lock::release( $lock );
		}
		if ( is_wp_error( $done ) ) {
			return $done;
		}
		if ( ! $done ) {
			return new WP_REST_Response( array( 'status' => 'unpacking' ), 200 );
		}

		return new WP_REST_Response(
			array(
				'status'  => 'ready',
				'summary' => self::summary( $export ),
			),
			200
		);
	}

	/**
	 * The export a request names, when the current user uploaded it.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 * @return Export|WP_Error
	 */
	private function export( WP_REST_Request $request ) {
		$export = Export::load( (string) $request->get_param( 'id' ) );
		return $export ?? new WP_Error( 'cortext_notion_export_not_found', __( 'The uploaded export is gone. Upload it again to import it.', 'cortext' ), array( 'status' => 404 ) );
	}

	/**
	 * What an export holds, for the screen to pick from before importing,
	 * in the shapes Notion's lists come in: the pages, each under the page
	 * that holds it, and the collections, each under its page with the
	 * collections its relations point to, and how many rows there are.
	 * Rows aren't listed, and so aren't pages inside a row. Titles come
	 * from the file names and relations from the CSV files, so listing
	 * reads no page. Everything an earlier import brought in carries the
	 * document importing it again would update.
	 *
	 * @param Export $export The export.
	 */
	private static function summary( Export $export ): array {
		$files       = new ExportFiles( $export );
		$pages       = array();
		$collections = array();
		$rows        = 0;
		$roots       = array();
		foreach ( $export->index()['items'] as $id => $item ) {
			$id     = (string) $id;
			$parent = $files->item( $item['in'] );
			if ( null === $parent ) {
				$roots[ $id ] = $item['kind'];
			}
			// An item on a page sits under it; one in a row or at the top
			// shows at the top.
			$parent_id = null !== $parent && 'page' === $parent['kind'] ? $item['in'] : '';
			$in_row    = null !== $parent && 'page' !== $parent['kind'];
			if ( 'database' === $item['kind'] ) {
				$database      = $files->database( $id );
				$rows         += $database->count();
				$collections[] = array(
					'id'               => ExportFiles::data_source_id( $id ),
					'title'            => (string) $item['title'],
					'parent_id'        => $parent_id,
					'relation_targets' => array_map( array( ExportFiles::class, 'data_source_id' ), $database->linked_databases() ),
				);
			} elseif ( 'page' === $item['kind'] && ! $in_row ) {
				$pages[] = array(
					'id'        => $id,
					'title'     => (string) $item['title'],
					'parent_id' => $parent_id,
				);
			}
		}

		return array(
			'pages'       => NotionController::with_imported( $pages, true ),
			'collections' => NotionController::with_imported( $collections, false ),
			'rows'        => $rows,
			// The page everything else in the export is inside, if there's one.
			'main_page'   => array( 'page' ) === array_values( $roots ) ? (string) array_key_first( $roots ) : '',
		);
	}
}
