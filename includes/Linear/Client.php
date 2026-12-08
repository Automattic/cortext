<?php
/**
 * Small Linear GraphQL API client.
 *
 * Every call is made with a user's personal API key, which never leaves
 * the server. Answers come back as the query's `data`. A rate limit, or
 * trouble on Linear's side, comes back as a `WP_Error` carrying
 * `retry_after` seconds, so a sync waits and goes on from where it was.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Linear;

defined( 'ABSPATH' ) || exit;

use Cortext\Sync\RetryLater;
use WP_Error;

final class Client {

	public const API = 'https://api.linear.app/graphql';

	/** Seconds a sync waits after a rate limit that didn't say how long. */
	private const RATE_LIMIT_RETRY_SECONDS = 60;

	public function __construct( private readonly string $key ) {}

	/**
	 * Runs a GraphQL query.
	 *
	 * @param string $query     GraphQL query.
	 * @param array  $variables Its variables.
	 * @return array|WP_Error The query's `data`.
	 */
	public function query( string $query, array $variables = array() ): array|WP_Error {
		$response = wp_safe_remote_post(
			self::API,
			array(
				'timeout' => 15,
				'headers' => array(
					// Personal API keys go as they are, without `Bearer`.
					'Authorization' => $this->key,
					'Content-Type'  => 'application/json',
					'User-Agent'    => 'Cortext',
				),
				'body'    => (string) wp_json_encode(
					array(
						'query'     => $query,
						'variables' => (object) $variables,
					)
				),
			)
		);
		if ( is_wp_error( $response ) ) {
			return RetryLater::unavailable( 'cortext_linear_unreachable', __( 'Couldn\'t reach Linear. The sync goes on in a moment.', 'cortext' ) );
		}

		$status = (int) wp_remote_retrieve_response_code( $response );
		$body   = json_decode( (string) wp_remote_retrieve_body( $response ), true );
		$body   = is_array( $body ) ? $body : array();
		$codes  = array_map( static fn( $error ): string => (string) ( $error['extensions']['code'] ?? '' ), (array) ( $body['errors'] ?? array() ) );

		if ( 429 === $status || in_array( 'RATELIMITED', $codes, true ) ) {
			return RetryLater::rate_limited( 'cortext_linear_rate_limited', __( 'Couldn\'t sync yet: Linear asked to slow down. The sync goes on in a moment.', 'cortext' ), self::retry_after( $response ) );
		}
		if ( 401 === $status || in_array( 'AUTHENTICATION_ERROR', $codes, true ) ) {
			return new WP_Error( 'cortext_linear_unauthorized', __( 'Couldn\'t sign in to Linear with the saved key. Connect again with a new one.', 'cortext' ), array( 'status' => 401 ) );
		}
		if ( $status >= 500 ) {
			return RetryLater::unavailable( 'cortext_linear_unavailable', __( 'Couldn\'t sync yet: Linear is having trouble. The sync goes on in a moment.', 'cortext' ) );
		}
		if ( array() !== $codes || $status >= 300 || ! is_array( $body['data'] ?? null ) ) {
			$message = (string) ( $body['errors'][0]['extensions']['userPresentableMessage'] ?? '' );
			return new WP_Error(
				'cortext_linear_error',
				'' === $message
					? __( 'Couldn\'t get that from Linear: it turned the request down.', 'cortext' )
					/* translators: %s: Linear's explanation. */
					: sprintf( __( 'Couldn\'t get that from Linear: %s', 'cortext' ), $message ),
				array( 'status' => 400 )
			);
		}
		return $body['data'];
	}

	/**
	 * Seconds until Linear takes requests again: what `Retry-After` says,
	 * or else until the request limit resets.
	 *
	 * @param array $response The response.
	 */
	private static function retry_after( array $response ): int {
		$seconds = RetryLater::seconds( $response );
		if ( $seconds < 1 ) {
			// A time in milliseconds.
			$reset   = (int) wp_remote_retrieve_header( $response, 'x-ratelimit-requests-reset' );
			$seconds = $reset > 0 ? (int) ceil( $reset / 1000 ) - time() : self::RATE_LIMIT_RETRY_SECONDS;
		}
		return $seconds;
	}
}
