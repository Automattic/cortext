<?php
/**
 * REST endpoint for setting up a synced collection from a CSV file.
 *
 *   GET /cortext/v1/sources/csv/columns?url=   The file's header row.
 *
 * The server reads the file, so the settings step can offer its columns
 * without the browser running into the file's cross-origin rules.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Sources\CsvFile;
use WP_Error;
use WP_REST_Request;
use WP_REST_Response;

final class CsvController {

	private const NAMESPACE = 'cortext/v1';

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		register_rest_route(
			self::NAMESPACE,
			'/sources/csv/columns',
			array(
				'methods'             => 'GET',
				'callback'            => array( $this, 'get_columns' ),
				'permission_callback' => array( new SourcesController(), 'can_create' ),
				'args'                => array(
					'url' => array(
						'type'     => 'string',
						'required' => true,
					),
				),
			)
		);
	}

	public function get_columns( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$columns = ( new CsvFile() )->columns( trim( (string) $request->get_param( 'url' ) ) );
		if ( $columns instanceof WP_Error ) {
			return $columns;
		}
		return new WP_REST_Response( $columns, 200 );
	}
}
