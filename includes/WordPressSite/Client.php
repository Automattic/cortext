<?php
/**
 * Small client for another WordPress site's REST API.
 *
 * Requests go through `wp_safe_remote_*`, so private and local addresses
 * are refused. With credentials, each request carries them as Basic auth,
 * and only to https addresses. Answers come back decoded, with the number
 * of pages the site counts. A rate limit, or trouble on the site's side,
 * comes back as a `WP_Error` carrying `retry_after` seconds, so a sync
 * waits and goes on from where it was.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\WordPressSite;

defined( 'ABSPATH' ) || exit;

use Cortext\Sync\RetryLater;
use WP_Error;

final class Client {

	private const TIMEOUT = 15;

	/**
	 * Takes the credentials to send, if any.
	 *
	 * @param array{username:string,password:string}|null $credentials Username and application password.
	 */
	public function __construct( private readonly ?array $credentials = null ) {}

	public function authenticated(): bool {
		return null !== $this->credentials;
	}

	/**
	 * The REST root a page announces in its `Link` header, or null.
	 *
	 * @param string $url Page address.
	 */
	public function announced_root( string $url ): ?string {
		// A HEAD request doesn't follow redirects unless asked, and sites
		// often redirect, like example.com to www.example.com.
		$response = wp_safe_remote_head( $url, array( 'redirection' => 5 ) + $this->args() );
		if ( is_wp_error( $response ) ) {
			return null;
		}
		$links = wp_remote_retrieve_header( $response, 'link' );
		foreach ( explode( ',', implode( ',', (array) $links ) ) as $link ) {
			if ( preg_match( '#<([^>]+)>;\s*rel="https://api\.w\.org/"#', $link, $match ) ) {
				return html_entity_decode( $match[1], ENT_QUOTES, 'UTF-8' );
			}
		}
		return null;
	}

	/**
	 * GETs an address under the site's REST API.
	 *
	 * @param string $url Address.
	 * @return array{body:mixed,total:?int,total_pages:?int}|WP_Error
	 */
	public function get( string $url ): array|WP_Error {
		$response = wp_safe_remote_get( $url, $this->args( $url ) );
		if ( is_wp_error( $response ) ) {
			return RetryLater::unavailable( 'cortext_wordpress_site_unreachable', __( 'Couldn\'t reach the site. The sync goes on in a moment.', 'cortext' ) );
		}

		$status = (int) wp_remote_retrieve_response_code( $response );
		$body   = json_decode( (string) wp_remote_retrieve_body( $response ), true );
		if ( $status >= 200 && $status < 300 ) {
			if ( ! is_array( $body ) ) {
				return new WP_Error( 'cortext_wordpress_site_unreadable', __( 'Couldn\'t read what the site answered. Is it a WordPress site?', 'cortext' ), array( 'status' => 502 ) );
			}
			$total       = wp_remote_retrieve_header( $response, 'x-wp-total' );
			$total_pages = wp_remote_retrieve_header( $response, 'x-wp-totalpages' );
			return array(
				'body'        => $body,
				// Null when the site, or something between, leaves them out.
				'total'       => is_numeric( $total ) ? (int) $total : null,
				'total_pages' => is_numeric( $total_pages ) ? (int) $total_pages : null,
			);
		}
		return $this->error( $status, $response, is_array( $body ) ? $body : array() );
	}

	/**
	 * The error for an answer that isn't what was asked for.
	 *
	 * @param int   $status   HTTP status.
	 * @param array $response The response.
	 * @param array $body     The decoded body, a REST error when it's one.
	 */
	private function error( int $status, array $response, array $body ): WP_Error {
		$code        = (string) ( $body['code'] ?? '' );
		$retry_after = RetryLater::seconds( $response );
		if ( 429 === $status || ( 503 === $status && $retry_after > 0 ) ) {
			return RetryLater::rate_limited(
				'cortext_wordpress_site_rate_limited',
				__( 'Couldn\'t sync yet: the site asked to slow down. The sync goes on in a moment.', 'cortext' ),
				$retry_after > 0 ? $retry_after : RetryLater::SERVER_SECONDS
			);
		}
		if ( $status >= 500 ) {
			return RetryLater::unavailable( 'cortext_wordpress_site_unavailable', __( 'Couldn\'t sync yet: the site is having trouble. The sync goes on in a moment.', 'cortext' ) );
		}
		if ( 401 === $status || 403 === $status ) {
			if ( ! $this->authenticated() ) {
				return new WP_Error( 'cortext_wordpress_site_private', __( 'Couldn\'t read that site: it isn\'t public. For now, only public sites and self-hosted sites you sign in to with an application password work.', 'cortext' ), array( 'status' => 403 ) );
			}
			// WordPress turns down credentials it doesn't take with codes
			// of its own, like `incorrect_password`, and the REST API turns
			// down what the account can't see with `rest_` ones.
			if ( 401 === $status && ! str_starts_with( $code, 'rest_' ) ) {
				return new WP_Error( 'cortext_wordpress_site_unauthorized', __( 'Couldn\'t sign in to the site with the saved application password. Sign in again with a new one.', 'cortext' ), array( 'status' => 401 ) );
			}
			return new WP_Error( 'cortext_wordpress_site_forbidden', __( 'Couldn\'t read that: the account you signed in with can\'t see it.', 'cortext' ), array( 'status' => 403 ) );
		}
		if ( $status >= 300 && $status < 400 ) {
			return new WP_Error( 'cortext_wordpress_site_redirected', __( 'Couldn\'t sign in: the site sent the request somewhere else. Use the site\'s address as it ends up in the browser.', 'cortext' ), array( 'status' => 400 ) );
		}
		if ( 400 === $status && 'rest_post_invalid_page_number' === $code ) {
			return new WP_Error( 'cortext_wordpress_site_past_end', __( 'Couldn\'t find that page of the listing.', 'cortext' ), array( 'status' => 400 ) );
		}
		if ( 404 === $status ) {
			return new WP_Error( 'cortext_wordpress_site_not_found', __( 'Couldn\'t find that on the site.', 'cortext' ), array( 'status' => 404 ) );
		}
		$message = (string) ( $body['message'] ?? '' );
		return new WP_Error(
			'cortext_wordpress_site_error',
			'' === $message ? __( 'Couldn\'t sync: the site turned the request down.', 'cortext' ) : wp_strip_all_tags( $message ),
			array( 'status' => 400 )
		);
	}

	/**
	 * Request arguments, with the credentials when the address is https.
	 *
	 * @param string $url Address the request goes to.
	 */
	private function args( string $url = '' ): array {
		$headers = array(
			'Accept'     => 'application/json',
			'User-Agent' => 'Cortext',
		);
		if ( null !== $this->credentials && 'https' === strtolower( (string) wp_parse_url( $url, PHP_URL_SCHEME ) ) ) {
			// phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode -- Basic auth.
			$headers['Authorization'] = 'Basic ' . base64_encode( $this->credentials['username'] . ':' . $this->credentials['password'] );
		}
		return array(
			'timeout'     => self::TIMEOUT,
			'headers'     => $headers,
			// A redirect would carry the password along, maybe to another
			// host or over http, so with one nothing is followed.
			'redirection' => isset( $headers['Authorization'] ) ? 0 : 5,
		);
	}
}
