<?php
/**
 * REST endpoints for a user's GitHub connection.
 *
 *   GET|PUT|DELETE /cortext/v1/github/connection
 *
 * Saving a token checks it with GitHub first and keeps the login it belongs
 * to. The token never comes back in a response.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\GitHub\Client;
use Cortext\GitHub\Connection;
use Cortext\Sources\Sources;
use WP_Error;
use WP_REST_Request;
use WP_REST_Response;

final class GitHubController {

	private const NAMESPACE = 'cortext/v1';

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		register_rest_route(
			self::NAMESPACE,
			'/github/connection',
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
	 * Checks the token with GitHub and saves it. A token GitHub turns down
	 * leaves any earlier connection in place.
	 *
	 * @param WP_REST_Request $request Request with `token`.
	 */
	public function connect( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$token = trim( (string) $request->get_param( 'token' ) );
		if ( '' === $token ) {
			return new WP_Error( 'cortext_github_token_missing', __( 'Paste a GitHub token.', 'cortext' ), array( 'status' => 400 ) );
		}
		$user = ( new Client( $token ) )->get( '/user' );
		if ( $user instanceof WP_Error ) {
			return $user;
		}

		$connection = $this->connection();
		$connection->save( $token, (string) ( $user['body']['login'] ?? '' ) );
		return new WP_REST_Response( $connection->to_response(), 200 );
	}

	public function disconnect(): WP_REST_Response {
		$connection = $this->connection();
		$connection->delete();
		return new WP_REST_Response( $connection->to_response(), 200 );
	}

	private function connection(): Connection {
		return new Connection( get_current_user_id() );
	}
}
