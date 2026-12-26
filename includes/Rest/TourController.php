<?php
/**
 * REST endpoint for the current user's onboarding tour progress.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;
use Cortext\Runtime\UsageStats;
use WP_REST_Request;
use WP_REST_Response;

final class TourController {

	private const NAMESPACE = 'cortext/v1';
	private const META_KEY  = 'cortext_tour';
	private const MAX_STEPS = 50;

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		register_rest_route(
			self::NAMESPACE,
			'/tour',
			array(
				array(
					'methods'             => 'PUT',
					'callback'            => array( $this, 'update_state' ),
					'permission_callback' => array( $this, 'can_update' ),
					'args'                => array(
						'off'  => array(
							'type'     => 'boolean',
							'required' => true,
						),
						'done' => array(
							'type'     => 'array',
							'required' => true,
							'items'    => array(
								'type' => 'string',
							),
						),
					),
				),
			)
		);
	}

	public function can_update(): bool {
		return current_user_can( Document::CAPABILITY );
	}

	public function update_state( WP_REST_Request $request ): WP_REST_Response {
		$state  = $this->normalize(
			array(
				'off'  => $request->get_param( 'off' ),
				'done' => $request->get_param( 'done' ),
			)
		);
		$before = $this->get_state( get_current_user_id() );
		update_user_meta( get_current_user_id(), self::META_KEY, $state );
		$this->count_progress( $before, $state );

		return new WP_REST_Response( $state, 200 );
	}

	/**
	 * Counts each step this user finishes and turning the tour off, so the
	 * totals show where people stop. Restarting the tour counts its steps
	 * again.
	 *
	 * @param array{off:bool,done:string[]} $before Progress before the update.
	 * @param array{off:bool,done:string[]} $after  Progress after it.
	 */
	private function count_progress( array $before, array $after ): void {
		$steps = array_values( array_diff( $after['done'], $before['done'] ) );
		if ( $after['off'] && ! $before['off'] ) {
			$steps[] = 'off';
		}
		if ( array() !== $steps ) {
			( new UsageStats() )->send( array( UsageStats::GROUP_TOUR => $steps ) );
		}
	}

	/**
	 * Returns the saved tour progress for a user.
	 *
	 * @param int $user_id User to read the progress for.
	 * @return array{off:bool,done:string[]}
	 */
	public function get_state( int $user_id ): array {
		return $this->normalize( get_user_meta( $user_id, self::META_KEY, true ) );
	}

	/**
	 * Normalizes stored or requested tour progress.
	 *
	 * Step ids are defined by the app, so the server only checks their shape.
	 *
	 * @param mixed $raw Stored or requested progress.
	 * @return array{off:bool,done:string[]}
	 */
	private function normalize( $raw ): array {
		$raw  = is_array( $raw ) ? $raw : array();
		$done = array();
		foreach ( is_array( $raw['done'] ?? null ) ? $raw['done'] : array() as $step ) {
			if ( ! is_string( $step ) || 1 !== preg_match( '/^[a-z0-9-]{1,40}$/', $step ) ) {
				continue;
			}
			$done[ $step ] = true;
		}

		return array(
			'off'  => true === ( $raw['off'] ?? false ),
			'done' => array_slice( array_map( 'strval', array_keys( $done ) ), 0, self::MAX_STEPS ),
		);
	}
}
