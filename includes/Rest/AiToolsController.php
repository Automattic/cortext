<?php
/**
 * REST endpoint for Connected apps in Settings.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Abilities\AiTools;
use WP_REST_Request;
use WP_REST_Response;

final class AiToolsController {

	private const NAMESPACE = 'cortext/v1';

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		register_rest_route(
			self::NAMESPACE,
			'/ai-tools',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( $this, 'get_settings' ),
					'permission_callback' => array( $this, 'can_manage' ),
				),
				array(
					'methods'             => 'PUT',
					'callback'            => array( $this, 'update_settings' ),
					'permission_callback' => array( $this, 'can_manage' ),
					'args'                => array(
						'enabled' => array(
							'type'     => 'boolean',
							'required' => true,
						),
					),
				),
			)
		);
	}

	public function can_manage(): bool {
		return current_user_can( 'manage_options' );
	}

	public function update_settings( WP_REST_Request $request ): WP_REST_Response {
		AiTools::turn( $request->get_param( 'enabled' ) );
		return $this->get_settings();
	}

	public function get_settings(): WP_REST_Response {
		return new WP_REST_Response(
			array(
				'enabled' => AiTools::is_on(),
				'address' => AiTools::address(),
				'command' => AiTools::command(),
				'others'  => AiTools::others(),
			),
			200
		);
	}
}
