<?php
/**
 * REST routes for importing Markdown files, once.
 *
 *   POST   /cortext/v1/markdown/imports               { name, size } or { files: [ { path, size } ] }
 *   GET    /cortext/v1/markdown/imports/current       the one the current user has open
 *   POST   /cortext/v1/markdown/imports/{id}/chunks   multipart `chunk`, `offset`
 *   POST   /cortext/v1/markdown/imports/{id}/unpack
 *   POST   /cortext/v1/markdown/imports/{id}/import   { properties }
 *   DELETE /cortext/v1/markdown/imports/{id}
 *
 * Files come in chunks no bigger than the site takes in one upload; loose
 * files go one after another, as if they were a single one. The client then
 * calls `unpack` until the status is `ready`, with a summary of what's
 * coming, and `import` until it's `done`; the first of those says whether
 * the files' front matter comes in as properties, and it does unless told
 * otherwise. Each request works for a few seconds and any of them can be
 * sent again. Every answer has the same shape, so a client that comes back
 * asks for `current` and goes on.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Import\Lock;
use Cortext\Import\Markdown\Importer;
use Cortext\Import\Markdown\MarkdownUpload;
use Cortext\PostType\Document;
use WP_Error;
use WP_REST_Request;
use WP_REST_Response;

final class MarkdownImportController {

	private const NAMESPACE = 'cortext/v1';

	/** Largest chunk asked for, so a request never holds too much in memory. */
	private const MAX_CHUNK_BYTES = 8 * MB_IN_BYTES;

	/** Room left in each request for the form around the chunk. */
	private const FORM_BYTES = 64 * KB_IN_BYTES;

	/** Seconds one request works for. */
	private const SECONDS = 8;

	/** Seconds a request holds the import before another may take over, in case it died. */
	private const LOCK_SECONDS = 60;

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
		add_action( MarkdownUpload::EXPIRE_HOOK, array( MarkdownUpload::class, 'expire' ) );
	}

	public function register_routes(): void {
		$this->route(
			'',
			'POST',
			'create',
			array(
				'name'  => array(
					'type'    => 'string',
					'default' => '',
				),
				'size'  => array(
					'type'    => 'integer',
					'minimum' => 1,
				),
				'files' => array(
					'type'     => 'array',
					'minItems' => 1,
					'items'    => array(
						'type'       => 'object',
						'properties' => array(
							'path' => array(
								'type'     => 'string',
								'required' => true,
							),
							'size' => array(
								'type'     => 'integer',
								'minimum'  => 0,
								'required' => true,
							),
						),
					),
				),
			)
		);
		$this->route( '/current', 'GET', 'current' );

		$id = '/(?P<id>[0-9a-f-]{36})';
		$this->route(
			$id . '/chunks',
			'POST',
			'add_chunk',
			array(
				'offset' => array(
					'type'     => 'integer',
					'minimum'  => 0,
					'required' => true,
				),
			)
		);
		$this->route( $id . '/unpack', 'POST', 'unpack' );
		$this->route(
			$id . '/import',
			'POST',
			'import',
			array(
				'properties' => array(
					'type'    => 'boolean',
					'default' => true,
				),
			)
		);
		$this->route( $id, 'DELETE', 'discard' );
	}

	/**
	 * Registers a route.
	 *
	 * @param string $path     Path after `/markdown/imports`.
	 * @param string $method   HTTP method.
	 * @param string $callback Method of this class.
	 * @param array  $args     What it takes.
	 */
	private function route( string $path, string $method, string $callback, array $args = array() ): void {
		register_rest_route(
			self::NAMESPACE,
			'/markdown/imports' . $path,
			array(
				'methods'             => $method,
				'callback'            => array( $this, $callback ),
				'permission_callback' => array( $this, 'can_import' ),
				'args'                => $args,
			)
		);
	}

	/**
	 * Images and files go to the media library, so it takes being able to
	 * upload as well as to write documents.
	 */
	public function can_import(): bool {
		return current_user_can( Document::CAPABILITY ) && current_user_can( 'upload_files' );
	}

	/**
	 * Starts an upload.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 */
	public function create( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$files = $request->get_param( 'files' );
		$size  = is_array( $files ) ? (int) array_sum( array_column( $files, 'size' ) ) : (int) $request->get_param( 'size' );
		if ( ! is_array( $files ) && $size < 1 ) {
			return new WP_Error( 'rest_missing_callback_param', __( 'Choose the files to import.', 'cortext' ), array( 'status' => 400 ) );
		}
		if ( $size > MarkdownUpload::max_bytes() ) {
			return new WP_Error(
				'cortext_markdown_import_too_big',
				sprintf(
					/* translators: %s: biggest size the site takes, like "2 GB" */
					__( 'This is more than the site takes at once (%s). Import fewer files at a time.', 'cortext' ),
					size_format( MarkdownUpload::max_bytes() )
				),
				array( 'status' => 413 )
			);
		}
		$upload = is_array( $files ) ? MarkdownUpload::of_files( $files ) : MarkdownUpload::of_zip( (string) $request->get_param( 'name' ), $size );
		return is_wp_error( $upload ) ? $upload : new WP_REST_Response( self::shape( $upload ), 201 );
	}

	/**
	 * The import the current user has open, or null.
	 */
	public function current(): WP_REST_Response {
		$upload = MarkdownUpload::current();
		return new WP_REST_Response( null === $upload ? null : self::shape( $upload ), 200 );
	}

	/**
	 * Adds a chunk.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 */
	public function add_chunk( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$chunk = $request->get_file_params()['chunk'] ?? null;
		if ( ! is_array( $chunk ) || UPLOAD_ERR_OK !== (int) ( $chunk['error'] ?? UPLOAD_ERR_NO_FILE ) ) {
			return new WP_Error( 'cortext_markdown_import_no_chunk', __( 'A part of the files didn\'t arrive. Try again.', 'cortext' ), array( 'status' => 400 ) );
		}
		return $this->in_turn(
			$request,
			static fn( MarkdownUpload $upload ) => $upload->append( (string) $chunk['tmp_name'], (int) $request->get_param( 'offset' ) )
		);
	}

	/**
	 * Unpacks and reads the files for a few seconds.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 */
	public function unpack( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		return $this->in_turn(
			$request,
			static fn( MarkdownUpload $upload ) => in_array( $upload->status(), array( 'ready', 'done' ), true ) ? true : $upload->unpack( self::deadline() )
		);
	}

	/**
	 * Imports for a few seconds.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 */
	public function import( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		return $this->in_turn(
			$request,
			static function ( MarkdownUpload $upload ) use ( $request ) {
				if ( 'done' === $upload->status() ) {
					$upload->tidy();
					return true;
				}
				if ( 'ready' !== $upload->status() ) {
					return new WP_Error( 'cortext_markdown_import_not_ready', __( 'The files aren\'t all here yet.', 'cortext' ), array( 'status' => 409 ) );
				}
				( new Importer( $upload, (bool) $request->get_param( 'properties' ) ) )->run( self::deadline() );
				return true;
			}
		);
	}

	/**
	 * Drops the uploaded files. Documents already made stay.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 */
	public function discard( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		return $this->in_turn(
			$request,
			static function ( MarkdownUpload $upload ): WP_REST_Response {
				$upload->discard();
				return new WP_REST_Response( null, 204 );
			}
		);
	}

	/**
	 * When the current request stops.
	 */
	private static function deadline(): float {
		/**
		 * Filters how many seconds one request spends on an import of
		 * Markdown files.
		 *
		 * @param int $seconds Time budget per request.
		 */
		return microtime( true ) + (float) apply_filters( 'cortext_markdown_import_seconds', self::SECONDS );
	}

	/**
	 * Works on the import a request names, once no other request does: one
	 * the client gave up on may still be running.
	 *
	 * @param WP_REST_Request $request Incoming request.
	 * @param callable        $work    Gets the upload; its error or response,
	 *                                 if it gives one, is the answer.
	 */
	private function in_turn( WP_REST_Request $request, callable $work ): WP_REST_Response|WP_Error {
		$id   = (string) $request->get_param( 'id' );
		$lock = 'cortext_markdown_import_' . $id . '_lock';
		if ( ! Lock::take( $lock, self::LOCK_SECONDS ) ) {
			return new WP_Error(
				'cortext_markdown_import_busy',
				__( 'The import is still working.', 'cortext' ),
				array(
					'status'      => 429,
					'retry_after' => 2,
				)
			);
		}
		try {
			$upload = MarkdownUpload::load( $id );
			if ( null === $upload ) {
				return new WP_Error( 'cortext_markdown_import_not_found', __( 'The uploaded files are gone. Choose them again to import them.', 'cortext' ), array( 'status' => 404 ) );
			}
			$result = $work( $upload );
			return is_wp_error( $result ) || $result instanceof WP_REST_Response ? $result : new WP_REST_Response( self::shape( $upload ), 200 );
		} finally {
			Lock::release( $lock );
		}
	}

	/**
	 * An import as the client gets it.
	 *
	 * @param MarkdownUpload $upload The import.
	 */
	private static function shape( MarkdownUpload $upload ): array {
		$progress = $upload->progress();
		$status   = $upload->status();
		$shape    = array(
			'id'         => $upload->id(),
			'status'     => 'ready' === $status && null !== $progress ? 'importing' : $status,
			'received'   => $upload->received(),
			'chunk_size' => max( KB_IN_BYTES, min( self::MAX_CHUNK_BYTES, wp_max_upload_size() - self::FORM_BYTES ) ),
		);
		if ( null !== $progress ) {
			$shape['progress'] = array(
				'title'       => $progress['title'],
				'phase'       => $progress['phase'],
				'at'          => $progress['at'],
				'total'       => $progress['total'],
				'created'     => $progress['created'],
				'already'     => $progress['already'],
				'by_others'   => $progress['already'] > 0 && $progress['already'] === $progress['others'],
				'lost'        => $progress['lost'],
				'document_id' => max( 0, (int) $progress['root'] ),
				'properties'  => $progress['properties'] ?? null,
			);
		} elseif ( 'ready' === $status ) {
			$shape['summary'] = $upload->summary();
		}
		return $shape;
	}
}
