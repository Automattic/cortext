<?php
/**
 * REST endpoint for the AI tools page in Settings.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Abilities\AiTools;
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
				'methods'             => 'GET',
				'callback'            => array( $this, 'get_settings' ),
				'permission_callback' => array( $this, 'can_manage' ),
			)
		);
	}

	public function can_manage(): bool {
		return current_user_can( 'manage_options' );
	}

	public function get_settings(): WP_REST_Response {
		return new WP_REST_Response(
			array(
				'address' => AiTools::address(),
				'command' => AiTools::command(),
				'others'  => AiTools::others(),
			),
			200
		);
	}
}
