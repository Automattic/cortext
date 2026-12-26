<?php
/**
 * Stores the row `Cortext\Import\Lock` inserts in WorDBless's options.
 *
 * WorDBless turns `$wpdb->query()` into a no-op, so without this a taken lock
 * leaves nothing behind and a test can't tell whether it was released.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

trait InMemoryLock {

	protected function install_in_memory_lock(): void {
		add_filter( 'wordbless_wpdb_query_results', array( $this, 'mock_lock_insert' ), 10, 2 );
	}

	protected function uninstall_in_memory_lock(): void {
		remove_filter( 'wordbless_wpdb_query_results', array( $this, 'mock_lock_insert' ), 10 );
	}

	/**
	 * @param array  $result Query results.
	 * @param string $query  SQL query.
	 * @return array
	 */
	public function mock_lock_insert( $result, $query ) {
		if ( preg_match( "/^INSERT IGNORE INTO `\w*options` .* VALUES \( '(\w+)', '(\d+)'/", $query, $matches ) ) {
			add_option( $matches[1], $matches[2] );
		}
		return $result;
	}
}
