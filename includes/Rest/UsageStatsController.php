<?php
/**
 * REST endpoints for turning anonymous usage statistics on or off, and for
 * counting the features someone uses.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Admin\Screen;
use Cortext\Capabilities;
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
		register_rest_route(
			self::NAMESPACE,
			'/usage-stats/count',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'count' ),
				'permission_callback' => array( $this, 'can_count' ),
				'args'                => array(
					'feature' => array(
						'type'     => 'string',
						'required' => true,
						'enum'     => UsageStats::FEATURES,
					),
				),
			)
		);
	}

	public function can_count(): bool {
		return current_user_can( Screen::CAPABILITY );
	}

	public function count( WP_REST_Request $request ): WP_REST_Response {
		$this->usage->count_feature( (string) $request->get_param( 'feature' ) );
		return new WP_REST_Response( null, 204 );
	}

	public function can_manage(): bool {
		return current_user_can( Capabilities::MANAGE );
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
