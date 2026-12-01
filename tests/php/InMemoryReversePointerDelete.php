<?php
/**
 * Applies the reverse-pointer bulk DELETE to WorDBless's in-memory postmeta.
 *
 * WorDBless turns `$wpdb->query()` into a no-op, so the single
 * `DELETE FROM postmeta WHERE meta_key = ... AND meta_value = ... AND post_id IN (...)`
 * that `Relations` sends to detach reverse pointers never reaches the meta
 * store. This trait recognizes that statement and removes the matching
 * entries from `WorDBless\PostMeta`, so tests can assert on the meta API.
 *
 * Use by `use InMemoryReversePointerDelete;` in a test class and call
 * `install_in_memory_reverse_pointer_delete()` from `set_up()` plus
 * `uninstall_in_memory_reverse_pointer_delete()` from `tear_down()`.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use WorDBless\PostMeta;

trait InMemoryReversePointerDelete {

	protected function install_in_memory_reverse_pointer_delete(): void {
		add_filter( 'wordbless_wpdb_query_results', array( $this, 'mock_reverse_pointer_delete' ), 10, 2 );
	}

	protected function uninstall_in_memory_reverse_pointer_delete(): void {
		remove_filter( 'wordbless_wpdb_query_results', array( $this, 'mock_reverse_pointer_delete' ), 10 );
	}

	/**
	 * @param array  $result Query results.
	 * @param string $query  SQL query.
	 * @return array
	 */
	public function mock_reverse_pointer_delete( $result, $query ) {
		global $wpdb;

		$pattern = '/^DELETE FROM ' . preg_quote( $wpdb->postmeta, '/' )
			. "\s+WHERE meta_key = '([^']*)'\s+AND meta_value = '([^']*)'\s+AND post_id IN \(([\d,\s]+)\)$/";
		if ( 1 !== preg_match( $pattern, trim( $query ), $matches ) ) {
			return $result;
		}

		$store = PostMeta::init();
		foreach ( array_map( 'intval', explode( ',', $matches[3] ) ) as $post_id ) {
			$store->delete_for_object( $post_id, $matches[1], $matches[2] );
		}
		return $result;
	}
}
