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
	 * Encodes data as JSON for a meta value, keeping unicode as is.
	 *
	 * Meta writes run `wp_unslash()`, which eats the backslashes JSON uses
	 * to escape quotes. Slash the result where it is written: wrap it in
	 * `wp_slash()` for `update_post_meta()`, or slash the whole `meta_input`
	 * array once.
	 *
	 * @param mixed $data Data to store.
	 */
	public static function encode( mixed $data ): string {
		return (string) wp_json_encode( $data, JSON_UNESCAPED_UNICODE );
	}
}
