<?php
/**
 * Errors that tell a sync to wait and try again.
 *
 * A source that hits a rate limit, or trouble on the other side, returns
 * one of these. `SyncRunner` keeps the run where it was and waits the
 * `retry_after` seconds they carry before asking the source again.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Sync;

defined( 'ABSPATH' ) || exit;

use WP_Error;

final class RetryLater {

	/** Seconds a sync waits after trouble on the other side. */
	public const SERVER_SECONDS = 5;

	/** Longest wait for a rate limit to reset that's worth asking for. */
	public const MAX_SECONDS = 3600;

	/**
	 * The service asked to slow down.
	 *
	 * @param string $code    Error code.
	 * @param string $message What to tell people.
	 * @param int    $seconds Seconds the service asked to wait.
	 */
	public static function rate_limited( string $code, string $message, int $seconds ): WP_Error {
		return new WP_Error(
			$code,
			$message,
			array(
				'status'      => 429,
				'retry_after' => min( max( 1, $seconds ), self::MAX_SECONDS ),
			)
		);
	}

	/**
	 * The service couldn't be reached, or had trouble answering.
	 *
	 * @param string $code    Error code.
	 * @param string $message What to tell people.
	 */
	public static function unavailable( string $code, string $message ): WP_Error {
		return new WP_Error(
			$code,
			$message,
			array(
				'status'      => 502,
				'retry_after' => self::SERVER_SECONDS,
			)
		);
	}

	/**
	 * Seconds a response's `Retry-After` header asks to wait, given as
	 * seconds or as a date, or 0 when it has none.
	 *
	 * @param array|\WP_Error $response HTTP response.
	 */
	public static function seconds( $response ): int {
		$header = trim( (string) wp_remote_retrieve_header( $response, 'retry-after' ) );
		if ( '' === $header ) {
			return 0;
		}
		if ( ctype_digit( $header ) ) {
			return (int) $header;
		}
		$when = strtotime( $header );
		return false === $when ? 0 : max( 0, $when - time() );
	}
}
