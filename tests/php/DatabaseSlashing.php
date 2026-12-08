<?php
/**
 * Makes WorDBless handle slashes the way the database-backed functions do.
 *
 * WorDBless saves posts from its own priority 10 `wp_insert_post_data`
 * filter, before later filters run, and keeps the data slashed. It also
 * passes the already unslashed value of an `update_post_meta()` on a new
 * key to `add_metadata()`, which unslashes it again. Both hide a missing
 * `wp_slash()` in the code under test.
 *
 * Use by `use DatabaseSlashing;` in a test class and call
 * `install_database_slashing()` where real slashing matters and
 * `uninstall_database_slashing()` from `tear_down()`.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use WorDBless\PostMeta;
use WorDBless\Posts;

trait DatabaseSlashing {

	protected function install_database_slashing(): void {
		$this->install_final_post_storage();
		add_filter( 'update_post_metadata', array( $this, 'add_new_meta_unslashed_once' ), 9, 4 );
	}

	/**
	 * Stores posts as every `wp_insert_post_data` filter left them, without
	 * the meta handling of `install_database_slashing()`.
	 * `uninstall_database_slashing()` undoes it too.
	 */
	protected function install_final_post_storage(): void {
		remove_filter( 'wp_insert_post_data', array( Posts::init(), 'insert_post' ), 10 );
		add_filter( 'wp_insert_post_data', array( $this, 'store_final_post_data' ), PHP_INT_MAX, 3 );
	}

	protected function uninstall_database_slashing(): void {
		remove_filter( 'update_post_metadata', array( $this, 'add_new_meta_unslashed_once' ), 9 );
		remove_filter( 'wp_insert_post_data', array( $this, 'store_final_post_data' ), PHP_INT_MAX );
		add_filter( 'wp_insert_post_data', array( Posts::init(), 'insert_post' ), 10, 3 );
	}

	/**
	 * Saves the post data every other filter produced, unslashed.
	 *
	 * @param array $data                Slashed post data.
	 * @param array $postarr             Sanitized post data.
	 * @param array $unsanitized_postarr Original post data.
	 */
	public function store_final_post_data( array $data, array $postarr, array $unsanitized_postarr ): array {
		$stored     = Posts::init()->insert_post( wp_unslash( $data ), $postarr, $unsanitized_postarr );
		$data['ID'] = $stored['ID'];
		return $data;
	}

	/**
	 * Adds a meta key that doesn't exist yet the way core does, slashing the
	 * value so `add_metadata()` unslashes it only once.
	 *
	 * @param mixed  $check      Short-circuit value.
	 * @param int    $object_id  Post id.
	 * @param string $meta_key   Meta key.
	 * @param mixed  $meta_value Unslashed meta value.
	 */
	public function add_new_meta_unslashed_once( $check, int $object_id, string $meta_key, $meta_value ) {
		if ( PostMeta::init()->key_exists_for_object( $meta_key, $object_id ) ) {
			return $check;
		}
		return (bool) add_metadata( 'post', $object_id, $meta_key, wp_slash( $meta_value ) );
	}
}
