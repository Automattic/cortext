<?php
/**
 * Signs the filters a published data-view block saved, so a visitor's rows
 * request can carry them without the endpoint taking filters from anyone.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use WP_Error;

final class SavedViewToken {

	public const PARAM = 'saved_view';

	/**
	 * Request args carrying a view's saved filters, or none when it has
	 * none. The value is the signature, a dot, then the JSON.
	 *
	 * @param int   $collection_id Collection the view lists.
	 * @param array $view          The block's saved view.
	 * @return array<string,string>
	 */
	public static function args_for( int $collection_id, array $view ): array {
		$filters = is_array( $view['filters'] ?? null ) ? array_values( $view['filters'] ) : array();
		if ( count( $filters ) === 0 ) {
			return array();
		}

		$blob = (string) wp_json_encode( array( 'filters' => $filters ) );

		return array( self::PARAM => self::signature( $collection_id, $blob ) . '.' . $blob );
	}

	/**
	 * Reads the saved filters back from a request's arg.
	 *
	 * @param int    $collection_id Collection the request lists.
	 * @param string $token         Value from args_for().
	 * @return array{filters:array}|WP_Error
	 */
	public static function read( int $collection_id, string $token ): array|WP_Error {
		list( $signature, $blob ) = array_pad( explode( '.', $token, 2 ), 2, '' );
		$decoded                  = json_decode( $blob, true );
		if (
			! hash_equals( self::signature( $collection_id, $blob ), $signature )
			|| ! is_array( $decoded )
		) {
			return new WP_Error(
				'cortext_invalid_saved_view',
				__( 'This saved view is not valid for this collection.', 'cortext' ),
				array( 'status' => 403 )
			);
		}

		return array(
			'filters' => is_array( $decoded['filters'] ?? null ) ? $decoded['filters'] : array(),
		);
	}

	private static function signature( int $collection_id, string $blob ): string {
		return hash_hmac( 'sha256', $collection_id . '|' . $blob, wp_salt( 'auth' ) );
	}
}
