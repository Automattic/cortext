<?php
/**
 * REST endpoints for a user's Linear connection.
 *
 *   GET|PUT|DELETE /cortext/v1/linear/connection
 *   GET            /cortext/v1/linear/teams
 *
 * Saving a key checks it with Linear first and keeps the name of the
 * workspace it belongs to. The key never comes back in a response. The
 * teams are the ones the current user's key can read, to pick one to sync.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Linear\Client;
use Cortext\Linear\Connection;
use Cortext\Sources\Sources;
use WP_Error;
use WP_REST_Request;
use WP_REST_Response;

final class LinearController {

	private const NAMESPACE = 'cortext/v1';

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		register_rest_route(
			self::NAMESPACE,
			'/linear/connection',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( $this, 'get_connection' ),
					'permission_callback' => array( $this, 'can_connect' ),
				),
				array(
					'methods'             => 'PUT',
					'callback'            => array( $this, 'connect' ),
					'permission_callback' => array( $this, 'can_connect' ),
					'args'                => array(
						'token' => array(
							'type'     => 'string',
							'required' => true,
						),
					),
				),
				array(
					'methods'             => 'DELETE',
					'callback'            => array( $this, 'disconnect' ),
					'permission_callback' => array( $this, 'can_connect' ),
				),
			)
		);
		register_rest_route(
			self::NAMESPACE,
			'/linear/teams',
			array(
				'methods'             => 'GET',
				'callback'            => array( $this, 'get_teams' ),
				'permission_callback' => array( $this, 'can_connect' ),
			)
		);
	}

	public function can_connect(): bool|WP_Error {
		if ( ! Sources::enabled() ) {
			return new WP_Error( 'cortext_synced_collections_disabled', __( 'Couldn\'t use synced collections: the experiment is turned off.', 'cortext' ), array( 'status' => 404 ) );
		}
		return current_user_can( 'edit_posts' );
	}

	public function get_connection(): WP_REST_Response {
		return new WP_REST_Response( $this->connection()->to_response(), 200 );
	}

	/**
	 * Checks the key with Linear and saves it. A key Linear turns down
	 * leaves any earlier connection in place.
	 *
	 * @param WP_REST_Request $request Request with `token`.
	 */
	public function connect( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$key = trim( (string) $request->get_param( 'token' ) );
		if ( '' === $key ) {
			return new WP_Error( 'cortext_linear_key_missing', __( 'Paste a Linear API key.', 'cortext' ), array( 'status' => 400 ) );
		}
		$viewer = ( new Client( $key ) )->query( 'query { viewer { name organization { name } } }' );
		if ( $viewer instanceof WP_Error ) {
			return $viewer;
		}

		$connection = $this->connection();
		$connection->save( $key, (string) ( $viewer['viewer']['organization']['name'] ?? '' ) );
		return new WP_REST_Response( $connection->to_response(), 200 );
	}

	public function disconnect(): WP_REST_Response {
		$connection = $this->connection();
		$connection->delete();
		return new WP_REST_Response( $connection->to_response(), 200 );
	}

	/**
	 * The teams the current user's key can read, by name, as `{ id, key,
	 * name }`.
	 */
	public function get_teams(): WP_REST_Response|WP_Error {
		$key = $this->connection()->token();
		if ( null === $key ) {
			return new WP_Error( 'cortext_linear_not_connected', __( 'Couldn\'t reach Linear: connect it first.', 'cortext' ), array( 'status' => 409 ) );
		}
		$data = ( new Client( $key ) )->query( 'query { teams(first: 250) { nodes { id key name } } }' );
		if ( $data instanceof WP_Error ) {
			return $data;
		}

		$teams = array_map(
			static fn( array $team ): array => array(
				'id'   => (string) ( $team['id'] ?? '' ),
				'key'  => (string) ( $team['key'] ?? '' ),
				'name' => (string) ( $team['name'] ?? '' ),
			),
			array_filter( (array) ( $data['teams']['nodes'] ?? array() ), 'is_array' )
		);
		usort( $teams, static fn( array $a, array $b ): int => strcasecmp( $a['name'], $b['name'] ) );
		return new WP_REST_Response( $teams, 200 );
	}

	private function connection(): Connection {
		return new Connection( get_current_user_id() );
	}
}
