<?php
/**
 * Site-level identity for Cortext sync snapshots.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Sync;

defined( 'ABSPATH' ) || exit;

final class Instance {

	public const OPTION_KEY = 'cortext_instance_uuid';

	public function uuid(): string {
		$uuid = get_option( self::OPTION_KEY, '' );
		if ( is_string( $uuid ) && '' !== Identity::sanitize_uuid( $uuid ) ) {
			return strtolower( $uuid );
		}

		$uuid = wp_generate_uuid4();
		update_option( self::OPTION_KEY, $uuid, false );
		return $uuid;
	}
}
