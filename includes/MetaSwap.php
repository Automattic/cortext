<?php
/**
 * Post meta that only changes when nobody else changed it first.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext;

defined( 'ABSPATH' ) || exit;

final class MetaSwap {

	/**
	 * Replaces the value just read from a single meta key. Another request can
	 * write it in between, and then nothing is saved.
	 *
	 * @param int    $post_id Post ID.
	 * @param string $key     Meta key.
	 * @param mixed  $stored  Value just read, or an empty string when there is none.
	 * @param mixed  $value   New value, unslashed.
	 * @return bool Whether the meta holds the new value.
	 */
	public static function replace( int $post_id, string $key, mixed $stored, mixed $value ): bool {
		if ( $stored === $value ) {
			return true;
		}
		return (bool) ( '' === $stored
			? add_post_meta( $post_id, $key, wp_slash( $value ), true )
			: update_post_meta( $post_id, $key, wp_slash( $value ), $stored ) );
	}
}
