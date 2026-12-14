<?php
/**
 * REST endpoint for turning anonymous usage statistics on or off.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Runtime\UsageStats;
use WP_Error;
use WP_REST_Request;
use WP_REST_Response;

final class UsageStatsController {

	private const NAMESPACE = 'cortext/v1';

	private UsageStats $usage;

	public function __construct( ?UsageStats $usage = null ) {
		$this->usage = $usage ?? new UsageStats();
	}

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		register_rest_route(
			self::NAMESPACE,
			'/usage-stats',
			array(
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
				),
			)
		);
	}

	public function can_manage(): bool {
		return current_user_can( 'manage_options' );
	}

	public function update( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		if ( $this->usage->is_locked() ) {
			return new WP_Error(
				'cortext_usage_stats_locked',
				__( 'This site sets usage statistics in its configuration.', 'cortext' ),
				array( 'status' => 409 )
			);
		}
		$this->usage->set_enabled( (bool) $request->get_param( 'enabled' ) );

		return new WP_REST_Response( $this->usage->to_client_settings(), 200 );
	}
}
