<?php
/**
 * JSON values written to post meta.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext;

defined( 'ABSPATH' ) || exit;

final class MetaJson {

	/**
	 * Encodes data as JSON ready to pass to `update_post_meta()` or
	 * `meta_input`.
	 *
	 * Both run `wp_unslash()` on the value, which eats the backslashes JSON
	 * uses to escape quotes. Unicode stays literal so there are fewer of them
	 * to protect, and the slashes added here are the ones core removes.
	 *
	 * @param mixed $data Data to store.
	 */
	public static function encode( mixed $data ): string {
		return wp_slash( (string) wp_json_encode( $data, JSON_UNESCAPED_UNICODE ) );
	}
}
