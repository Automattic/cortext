<?php
/**
 * A lock one request at a time can hold, kept in the options table.
 *
 * An import's steps run as separate requests, and a request the client
 * gave up on can still be running when the client tries again. Migrations and
 * other background work run in whichever request comes first. A lock
 * older than its time belonged to a request that died, so it's taken over.
 * The lock row is inserted with `INSERT IGNORE`, the way WordPress locks
 * core updates, so only one of two requests arriving together gets it.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Import;

defined( 'ABSPATH' ) || exit;

final class Lock {

	/**
	 * Takes the lock, or returns false while another request holds it.
	 *
	 * @param string $name    Option name of the lock.
	 * @param int    $seconds How long the lock lasts unless released.
	 */
	public static function take( string $name, int $seconds ): bool {
		global $wpdb;

		$expires = (int) get_option( $name, 0 );
		if ( $expires > time() ) {
			return false;
		}
		if ( $expires > 0 ) {
			delete_option( $name );
		}

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$locked = (bool) $wpdb->query(
			$wpdb->prepare(
				"INSERT IGNORE INTO `$wpdb->options` ( `option_name`, `option_value`, `autoload` ) VALUES ( %s, %s, 'off' )",
				$name,
				(string) ( time() + $seconds )
			)
		);
		// The row went in behind the options cache; drop what it might
		// remember so the next request reads the lock from the database.
		wp_cache_delete( $name, 'options' );
		wp_cache_delete( 'notoptions', 'options' );

		return $locked;
	}

	/**
	 * Lets the lock go.
	 *
	 * @param string $name Option name of the lock.
	 */
	public static function release( string $name ): void {
		delete_option( $name );
	}
}
