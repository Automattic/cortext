<?php
/**
 * REST endpoints for the command palette's search and its filters.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents\DocumentSearch;
use Cortext\PostType\Document;
use WP_REST_Request;
use WP_REST_Response;

final class DocumentSearchController {

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		$can_read = static fn(): bool => current_user_can( Document::CAPABILITY );
		register_rest_route(
			'cortext/v1',
			'/document-search',
			array(
				'methods'             => 'GET',
				'callback'            => static fn( WP_REST_Request $request ): WP_REST_Response => new WP_REST_Response( ( new DocumentSearch() )->search( $request->get_params() ) ),
				'permission_callback' => $can_read,
				'args'                => array(
					'search'      => array(
						'type'    => 'string',
						'default' => '',
					),
					'titles_only' => array(
						'type'    => 'boolean',
						'default' => false,
					),
					'within'      => array(
						'type'    => 'integer',
						'default' => 0,
					),
					'author'      => array(
						'type'    => 'integer',
						'default' => 0,
					),
					'edited'      => array(
						'type'    => 'string',
						'default' => '',
						'enum'    => array( '', ...DocumentSearch::EDITED_PERIODS ),
					),
					'created'     => array(
						'type'    => 'string',
						'default' => '',
						'enum'    => array( '', ...DocumentSearch::EDITED_PERIODS ),
					),
					'public'      => array(
						'type'    => 'boolean',
						'default' => false,
					),
					'archived'    => array(
						'type'    => 'boolean',
						'default' => false,
					),
					'per_page'    => array(
						'type'    => 'integer',
						'default' => 10,
						'minimum' => 1,
						'maximum' => 100,
					),
				),
			)
		);
		register_rest_route(
			'cortext/v1',
			'/document-search/filters',
			array(
				'methods'             => 'GET',
				'callback'            => static fn(): WP_REST_Response => new WP_REST_Response( ( new DocumentSearch() )->filter_values() ),
				'permission_callback' => $can_read,
			)
		);
	}
}
