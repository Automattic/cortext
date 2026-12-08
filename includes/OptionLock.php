<?php
/**
 * A lock kept in an option, so two requests don't run the same background
 * work at once.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext;

defined( 'ABSPATH' ) || exit;

final class OptionLock {

	/**
	 * Takes the lock. `add_option()` returns false when the option already
	 * exists, so a request that finds a live lock backs off. A lock older than
	 * `$ttl` seconds was left by a request that died and is taken over.
	 *
	 * @param string $option Option that holds the lock.
	 * @param int    $ttl    Seconds after which a lock is ignored.
	 */
	public static function claim( string $option, int $ttl ): bool {
		if ( add_option( $option, time(), '', false ) ) {
			return true;
		}

		if ( (int) get_option( $option, 0 ) > time() - $ttl ) {
			return false;
		}

		delete_option( $option );
		return add_option( $option, time(), '', false );
	}

	/**
	 * Lets the lock go.
	 *
	 * @param string $option Option that holds the lock.
	 */
	public static function release( string $option ): void {
		delete_option( $option );
	}
}
