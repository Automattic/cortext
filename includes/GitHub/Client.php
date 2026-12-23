<?php
/**
 * Small GitHub REST API client.
 *
 * A call made with a user's token keeps it on the server. Without one, GitHub
 * answers for public repositories only, up to 60 requests an hour.
 * Answers come back decoded, with the next page's address when GitHub paged
 * them. A rate limit, or trouble on GitHub's side, comes back as a
 * `WP_Error` carrying `retry_after` seconds, so a sync waits and goes on
 * from where it was.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\GitHub;

defined( 'ABSPATH' ) || exit;

use WP_Error;

final class Client {

	public const API = 'https://api.github.com';

	/** Seconds a sync waits after trouble on GitHub's side. */
	private const SERVER_RETRY_SECONDS = 5;

	/** Longest wait for a rate limit to reset that's worth asking for. */
	private const MAX_RETRY_SECONDS = 3600;

	public function __construct( private readonly ?string $token = null ) {}

	/**
	 * GETs a path or a full API address.
	 *
	 * @param string $path  Path under the API, or an address GitHub gave
	 *                      for the next page.
	 * @param array  $query Query arguments.
	 * @return array{body:mixed,next:?string,last:int}|WP_Error
	 */
	public function get( string $path, array $query = array() ): array|WP_Error {
		$url = str_starts_with( $path, self::API ) ? $path : self::API . $path;
		if ( array() !== $query ) {
			$url = add_query_arg( array_map( 'rawurlencode', array_map( 'strval', $query ) ), $url );
		}

		$headers = array(
			// Bodies come with `body_html` too, rendered by GitHub.
			'Accept'               => 'application/vnd.github.full+json',
			'X-GitHub-Api-Version' => '2022-11-28',
			'User-Agent'           => 'Cortext',
		);
		if ( null !== $this->token ) {
			$headers['Authorization'] = 'Bearer ' . $this->token;
		}
		$response = wp_remote_get(
			$url,
			array(
				'timeout' => 15,
				'headers' => $headers,
			)
		);
		if ( is_wp_error( $response ) ) {
			return new WP_Error(
				'cortext_github_unreachable',
				__( 'Couldn\'t reach GitHub. The sync goes on in a moment.', 'cortext' ),
				array(
					'status'      => 502,
					'retry_after' => self::SERVER_RETRY_SECONDS,
				)
			);
		}

		$status = (int) wp_remote_retrieve_response_code( $response );
		$body   = json_decode( (string) wp_remote_retrieve_body( $response ), true );
		if ( $status >= 200 && $status < 300 ) {
			$link = (string) wp_remote_retrieve_header( $response, 'link' );
			return array(
				'body' => $body,
				'next' => self::next_link( $link ),
				'last' => self::last_page( $link ),
			);
		}
		return $this->error( $status, $response, is_array( $body ) ? (string) ( $body['message'] ?? '' ) : '' );
	}

	/**
	 * The error for an answer GitHub didn't give what was asked for.
	 *
	 * @param int    $status   HTTP status.
	 * @param array  $response The response.
	 * @param string $message  GitHub's message.
	 */
	private function error( int $status, array $response, string $message ): WP_Error {
		$retry_after = (int) wp_remote_retrieve_header( $response, 'retry-after' );
		$remaining   = wp_remote_retrieve_header( $response, 'x-ratelimit-remaining' );
		if ( 429 === $status || ( 403 === $status && ( $retry_after > 0 || '0' === (string) $remaining ) ) ) {
			if ( $retry_after < 1 ) {
				$retry_after = max( 1, (int) wp_remote_retrieve_header( $response, 'x-ratelimit-reset' ) - time() );
			}
			return new WP_Error(
				'cortext_github_rate_limited',
				null === $this->token
					? __( 'Couldn\'t sync yet: without an account, GitHub answers 60 requests an hour. The sync goes on when it allows more, or sooner if you connect GitHub.', 'cortext' )
					: __( 'Couldn\'t sync yet: GitHub asked to slow down. The sync goes on in a moment.', 'cortext' ),
				array(
					'status'      => 429,
					'retry_after' => min( $retry_after, self::MAX_RETRY_SECONDS ),
				)
			);
		}
		if ( 401 === $status ) {
			return new WP_Error( 'cortext_github_unauthorized', __( 'Couldn\'t sign in to GitHub with the saved token. Connect again with a new one.', 'cortext' ), array( 'status' => 401 ) );
		}
		if ( 403 === $status || 404 === $status ) {
			return new WP_Error(
				'cortext_github_not_found',
				null === $this->token
					? __( 'Couldn\'t find that repository on GitHub. If it\'s private, connect GitHub first.', 'cortext' )
					: __( 'Couldn\'t find that repository on GitHub, or the token can\'t read it.', 'cortext' ),
				array( 'status' => 404 )
			);
		}
		if ( $status >= 500 ) {
			return new WP_Error(
				'cortext_github_unavailable',
				__( 'Couldn\'t sync yet: GitHub is having trouble. The sync goes on in a moment.', 'cortext' ),
				array(
					'status'      => 502,
					'retry_after' => self::SERVER_RETRY_SECONDS,
				)
			);
		}
		return new WP_Error(
			'cortext_github_error',
			'' === $message ? __( 'Couldn\'t sync: GitHub turned the request down.', 'cortext' ) : $message,
			array( 'status' => 400 )
		);
	}

	/**
	 * The `rel="next"` address in a `Link` header, or null.
	 *
	 * @param string $link `Link` header.
	 */
	private static function next_link( string $link ): ?string {
		foreach ( explode( ',', $link ) as $part ) {
			if ( preg_match( '#<([^>]+)>;\s*rel="next"#', $part, $match ) ) {
				return $match[1];
			}
		}
		return null;
	}

	/**
	 * How many pages a `Link` header says there are, or 1 without one.
	 *
	 * @param string $link `Link` header.
	 */
	private static function last_page( string $link ): int {
		return preg_match( '#[?&]page=(\d+)[^>]*>;\s*rel="last"#', $link, $match ) ? (int) $match[1] : 1;
	}
}
