<?php
/**
 * REST endpoint for turning OpenStreetMap on or off for the site.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Runtime\OpenStreetMap;
use WP_REST_Request;
use WP_REST_Response;

final class OpenStreetMapController {

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		register_rest_route(
			'cortext/v1',
			'/openstreetmap',
			array(
				'methods'             => 'PUT',
				'callback'            => array( $this, 'update' ),
				'permission_callback' => array( $this, 'can_manage' ),
				'args'                => array(
					'enabled' => array(
						'type'     => 'boolean',
						'required' => true,
					),
				),
			)
		);
	}

	public function can_manage(): bool {
		return current_user_can( 'manage_options' );
	}

	public function update( WP_REST_Request $request ): WP_REST_Response {
		$openstreetmap = new OpenStreetMap();
		$openstreetmap->set_enabled( (bool) $request->get_param( 'enabled' ) );

		return new WP_REST_Response( $openstreetmap->to_client_settings(), 200 );
	}
}
