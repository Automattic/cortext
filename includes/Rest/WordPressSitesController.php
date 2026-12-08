<?php
/**
 * REST endpoints for synced collections of another WordPress site.
 *
 *   GET|PUT|DELETE /cortext/v1/wordpress-sites/connection?url=
 *   GET            /cortext/v1/wordpress-sites/types?url=
 *
 * `connection` keeps the current user's application password for a site.
 * Saving one checks it with the site first, and it never comes back in a
 * response. `types` finds the site's REST API and lists the kinds of
 * content a collection can bring, signed in when the user saved
 * credentials for the site.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\WordPressSite\Client;
use Cortext\WordPressSite\Credentials;
use Cortext\WordPressSite\Site;
use WP_Error;
use WP_REST_Request;
use WP_REST_Response;

final class WordPressSitesController {

	private const NAMESPACE = 'cortext/v1';

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		$url = array(
			'url' => array(
				'type'     => 'string',
				'required' => true,
			),
		);
		register_rest_route(
			self::NAMESPACE,
			'/wordpress-sites/connection',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( $this, 'get_connection' ),
					'permission_callback' => array( $this, 'can_use' ),
					'args'                => $url,
				),
				array(
					'methods'             => 'PUT',
					'callback'            => array( $this, 'connect' ),
					'permission_callback' => array( $this, 'can_use' ),
					'args'                => $url + array(
						'username' => array(
							'type'     => 'string',
							'required' => true,
						),
						'password' => array(
							'type'     => 'string',
							'required' => true,
						),
					),
				),
				array(
					'methods'             => 'DELETE',
					'callback'            => array( $this, 'disconnect' ),
					'permission_callback' => array( $this, 'can_use' ),
					'args'                => $url,
				),
			)
		);
		register_rest_route(
			self::NAMESPACE,
			'/wordpress-sites/types',
			array(
				'methods'             => 'GET',
				'callback'            => array( $this, 'get_types' ),
				'permission_callback' => array( $this, 'can_use' ),
				'args'                => $url,
			)
		);
	}

	public function can_use(): bool|WP_Error {
		return ( new SourcesController() )->can_create();
	}

	/**
	 * Whether the user signed in to the site, and as whom.
	 *
	 * @param WP_REST_Request $request Request with `url`.
	 */
	public function get_connection( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$site = self::site( $request );
		if ( $site instanceof WP_Error ) {
			return $site;
		}
		return new WP_REST_Response( $this->credentials()->to_response( $site ), 200 );
	}

	/**
	 * Checks the username and application password with the site and saves
	 * them. Credentials the site turns down leave any earlier ones in place.
	 *
	 * @param WP_REST_Request $request Request with `url`, `username` and `password`.
	 */
	public function connect( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$site = self::site( $request );
		if ( $site instanceof WP_Error ) {
			return $site;
		}
		if ( ! str_starts_with( $site, 'https://' ) ) {
			return new WP_Error( 'cortext_wordpress_site_insecure', __( 'Couldn\'t sign in: an application password only travels over https, and this address doesn\'t use it.', 'cortext' ), array( 'status' => 400 ) );
		}
		$username = trim( (string) $request->get_param( 'username' ) );
		$password = trim( (string) $request->get_param( 'password' ) );
		if ( '' === $username || '' === $password ) {
			return new WP_Error( 'cortext_wordpress_site_credentials_missing', __( 'Type a username and an application password.', 'cortext' ), array( 'status' => 400 ) );
		}

		$client = new Client(
			array(
				'username' => $username,
				'password' => $password,
			)
		);
		$found  = Site::discover( $site, $client );
		$me     = $found instanceof WP_Error
			? $found
			: $client->get( Site::endpoint( $found['root'], 'wp/v2/users/me', array( 'context' => 'edit' ) ) );
		if ( $me instanceof WP_Error ) {
			$status = (int) ( $me->get_error_data()['status'] ?? 0 );
			return 401 === $status || 403 === $status
				? new WP_Error( 'cortext_wordpress_site_unauthorized', __( 'Couldn\'t sign in with that username and application password.', 'cortext' ), array( 'status' => 401 ) )
				: $me;
		}

		$credentials = $this->credentials();
		$credentials->save( $site, $username, $password, Site::text( (string) ( $me['body']['name'] ?? $username ) ) );
		return new WP_REST_Response( $credentials->to_response( $site ), 200 );
	}

	/**
	 * Forgets the user's credentials for the site.
	 *
	 * @param WP_REST_Request $request Request with `url`.
	 */
	public function disconnect( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$site = self::site( $request );
		if ( $site instanceof WP_Error ) {
			return $site;
		}
		$credentials = $this->credentials();
		$credentials->delete( $site );
		return new WP_REST_Response( $credentials->to_response( $site ), 200 );
	}

	/**
	 * The site's REST root and name, and the kinds of content it lists.
	 *
	 * @param WP_REST_Request $request Request with `url`.
	 */
	public function get_types( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$site = self::site( $request );
		if ( $site instanceof WP_Error ) {
			return $site;
		}
		$saved  = $this->credentials()->get( $site );
		$client = new Client( $saved );
		$found  = Site::discover( $site, $client );
		if ( $found instanceof WP_Error ) {
			return $found;
		}
		$types = Site::types( $client, $found['root'] );
		if ( $types instanceof WP_Error ) {
			return $types;
		}
		return new WP_REST_Response(
			array(
				'site'          => $site,
				'url'           => $found['root'],
				'site_name'     => $found['name'],
				'authenticated' => null !== $saved,
				'types'         => $types,
			),
			200
		);
	}

	/**
	 * The site address a request names.
	 *
	 * @param WP_REST_Request $request Request with `url`.
	 */
	private static function site( WP_REST_Request $request ): string|WP_Error {
		return Site::address( (string) $request->get_param( 'url' ) )
			?? new WP_Error( 'cortext_wordpress_site_address', __( 'Couldn\'t tell which site that is. Type its address, like example.com.', 'cortext' ), array( 'status' => 400 ) );
	}

	private function credentials(): Credentials {
		return new Credentials( get_current_user_id() );
	}
}
