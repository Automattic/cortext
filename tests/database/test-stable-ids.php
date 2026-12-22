<?php
/**
 * UUIDs of documents, properties, templates and attachments, on real post meta:
 * the tests without a database keep it in memory and ignore refused values.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Database;

use Cortext\PostType\Document;
use Cortext\PostType\Field;
use Cortext\PostType\Template;
use Cortext\Sync\Identity;
use PHPUnit\Framework\TestCase;

final class Test_Stable_Ids extends TestCase {

	/**
	 * Posts to delete.
	 *
	 * @var int[]
	 */
	private array $posts = array();

	protected function setUp(): void {
		wp_set_current_user( 1 );
	}

	protected function tearDown(): void {
		foreach ( $this->posts as $post_id ) {
			wp_delete_post( $post_id, true );
		}
	}

	public function test_every_type_gets_one_and_keeps_it(): void {
		foreach ( array( Document::POST_TYPE, Field::POST_TYPE, Template::POST_TYPE, 'attachment' ) as $post_type ) {
			$post_id = $this->create( $post_type );
			$uuid    = $this->only_uuid( $post_id );

			wp_update_post(
				array(
					'ID'         => $post_id,
					'post_title' => 'Renamed',
				)
			);
			$this->assertSame( $uuid, $this->only_uuid( $post_id ), $post_type );
		}
	}

	public function test_going_through_the_trash_keeps_it(): void {
		$post_id = $this->create( Document::POST_TYPE );
		$uuid    = $this->only_uuid( $post_id );

		wp_trash_post( $post_id );
		$this->assertSame( $uuid, $this->only_uuid( $post_id ) );
		wp_untrash_post( $post_id );
		$this->assertSame( $uuid, $this->only_uuid( $post_id ) );
	}

	public function test_a_copy_that_takes_every_meta_value_keeps_its_own(): void {
		$source_id = $this->create( Document::POST_TYPE );
		$copy_id   = $this->create( Document::POST_TYPE );
		$own       = $this->only_uuid( $copy_id );

		foreach ( array( 'add_post_meta', 'update_post_meta' ) as $store ) {
			foreach ( get_post_meta( $source_id ) as $key => $values ) {
				foreach ( $values as $value ) {
					$store( $copy_id, $key, $value );
				}
			}
			$this->assertSame( $own, $this->only_uuid( $copy_id ), $store );
		}
	}

	public function test_a_copy_cleared_before_it_takes_each_value_keeps_its_own(): void {
		$source_id = $this->create( Document::POST_TYPE );
		$copy_id   = $this->create( Document::POST_TYPE );
		$own       = $this->only_uuid( $copy_id );

		// Yoast Duplicate Post empties each key of the copy before filling it.
		foreach ( get_post_meta( $source_id ) as $key => $values ) {
			delete_post_meta( $copy_id, $key );
			foreach ( $values as $value ) {
				add_post_meta( $copy_id, $key, $value );
			}
		}

		$this->assertFalse( delete_post_meta( $copy_id, Identity::META_KEY, $own ) );
		$this->assertSame( $own, $this->only_uuid( $copy_id ) );
	}

	public function test_a_post_inserted_with_another_posts_uuid_gets_its_own(): void {
		$source  = $this->only_uuid( $this->create( Document::POST_TYPE ) );
		$copy_id = $this->create( Document::POST_TYPE, array( Identity::META_KEY => $source ) );

		$this->assertNotSame( $source, $this->only_uuid( $copy_id ) );
	}

	public function test_deleting_a_post_takes_its_uuid_along(): void {
		$post_id = $this->create( Document::POST_TYPE );
		wp_delete_post( $post_id, true );

		$this->assertSame( array(), get_post_meta( $post_id, Identity::META_KEY, false ) );
	}

	public function test_two_requests_at_once_answer_the_same_one(): void {
		$post_id = $this->create( Document::POST_TYPE );
		$this->forget( $post_id );
		$other = wp_generate_uuid4();

		// The other request stores its UUID once this one has seen there is
		// none, right before it writes.
		$store = function ( int $object_id, string $key ) use ( $other, $post_id ): void {
			if ( $object_id === $post_id && Identity::META_KEY === $key ) {
				$this->store( $post_id, $other );
			}
		};
		add_action( 'add_post_meta', $store, 10, 2 );
		$answered = ( new Identity() )->ensure_post_uuid( $post_id );
		remove_action( 'add_post_meta', $store, 10 );

		$this->assertSame( $other, $answered );
		$this->assertSame( $other, ( new Identity() )->ensure_post_uuid( $post_id ) );
		$this->assertSame( $other, $this->only_uuid( $post_id ) );
	}

	public function test_one_stored_since_this_request_read_the_post_is_the_answer(): void {
		$post_id = $this->create( Document::POST_TYPE );
		$this->forget( $post_id );
		$this->assertSame( array(), get_post_meta( $post_id, Identity::META_KEY, false ) );
		$other = wp_generate_uuid4();
		$this->store( $post_id, $other );

		$this->assertSame( $other, ( new Identity() )->ensure_post_uuid( $post_id ) );
		$this->assertSame( $other, $this->only_uuid( $post_id ) );
	}

	public function test_removing_extra_ones_never_leaves_a_post_without_its_own(): void {
		$post_id = $this->create( Document::POST_TYPE );
		$uuid    = $this->only_uuid( $post_id );
		$this->store( $post_id, wp_generate_uuid4() );
		wp_cache_delete( $post_id, 'post_meta' );

		$left  = array();
		$watch = static function () use ( &$left, $post_id ): void {
			$left[] = get_post_meta( $post_id, Identity::META_KEY, true );
		};
		add_action( 'deleted_post_meta', $watch );
		( new Identity() )->ensure_post_uuid( $post_id );
		remove_action( 'deleted_post_meta', $watch );

		$this->assertSame( array( $uuid ), $left );
		$this->assertSame( $uuid, $this->only_uuid( $post_id ) );
	}

	/**
	 * Leaves a post as it was before UUIDs existed.
	 *
	 * @param int $post_id Post ID.
	 */
	private function forget( int $post_id ): void {
		global $wpdb;
		// phpcs:disable WordPress.DB.SlowDBQuery, WordPress.DB.DirectDatabaseQuery
		$wpdb->delete(
			$wpdb->postmeta,
			array(
				'post_id'  => $post_id,
				'meta_key' => Identity::META_KEY,
			)
		);
		// phpcs:enable
		wp_cache_delete( $post_id, 'post_meta' );
	}

	/**
	 * Stores a UUID as another request would, past the check for a second one.
	 *
	 * @param int    $post_id Post ID.
	 * @param string $uuid    UUID.
	 */
	private function store( int $post_id, string $uuid ): void {
		global $wpdb;
		// phpcs:disable WordPress.DB.SlowDBQuery, WordPress.DB.DirectDatabaseQuery
		$wpdb->insert(
			$wpdb->postmeta,
			array(
				'post_id'    => $post_id,
				'meta_key'   => Identity::META_KEY,
				'meta_value' => $uuid,
			)
		);
		// phpcs:enable
	}

	private function create( string $post_type, array $meta = array() ): int {
		$post_id       = (int) wp_insert_post(
			array(
				'post_type'   => $post_type,
				'post_status' => 'private',
				'post_title'  => 'Any title',
				'meta_input'  => $meta,
			)
		);
		$this->posts[] = $post_id;
		$this->assertGreaterThan( 0, $post_id );
		return $post_id;
	}

	private function only_uuid( int $post_id ): string {
		$values = get_post_meta( $post_id, Identity::META_KEY, false );
		$this->assertCount( 1, $values );
		$this->assertNotSame( '', Identity::sanitize_uuid( $values[0] ) );
		return $values[0];
	}
}
