<?php
/**
 * Two people on the same document at almost the same moment. Taking or
 * renewing the lock checks it, then writes it, and the other person takes over
 * in between: they have to stay the one who edits.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Database;

use Cortext\Rest\PostLocksController;
use PHPUnit\Framework\TestCase;

final class Test_Simultaneous_Locks extends TestCase {

	use DatabaseDocuments;

	private const FIRST = 1;

	private int $second;
	private int $document_id;

	protected function setUp(): void {
		$this->second = (int) wp_insert_user(
			array(
				'user_login'   => 'second',
				'user_pass'    => 'password',
				'display_name' => 'Second Editor',
				'role'         => 'administrator',
			)
		);
		wp_set_current_user( self::FIRST );
		$this->document_id = self::create_document( 'Trip plan' );
	}

	protected function tearDown(): void {
		wp_delete_post( $this->document_id, true );
		require_once ABSPATH . 'wp-admin/includes/user.php';
		wp_delete_user( $this->second );
	}

	public function test_renewing_the_lock_does_not_undo_a_takeover(): void {
		update_post_meta( $this->document_id, '_edit_lock', ( time() - 5 ) . ':' . self::FIRST );
		$taken = $this->take_over_before_the_next_write();

		$reply = $this->heartbeat();

		$this->assertSame( 'Second Editor', $reply['lock_error']['name'] ?? null );
		$this->assertArrayNotHasKey( 'new_lock', $reply );
		$this->assertSame( $taken, $this->stored_lock() );
	}

	public function test_opening_a_document_does_not_undo_a_takeover(): void {
		update_post_meta( $this->document_id, '_edit_lock', ( time() - 500 ) . ':' . $this->second );
		$taken = $this->take_over_before_the_next_write();

		$lock = self::request( 'POST', "/cortext/v1/documents/{$this->document_id}/lock" )->get_data()['postLock'];

		$this->assertTrue( $lock['isLocked'] );
		$this->assertSame( 'Second Editor', $lock['user']['name'] );
		$this->assertSame( $taken, $this->stored_lock() );
	}

	public function test_renews_a_lock_that_nobody_took(): void {
		update_post_meta( $this->document_id, '_edit_lock', ( time() - 5 ) . ':' . self::FIRST );

		$first  = $this->heartbeat();
		$second = $this->heartbeat();

		$this->assertStringEndsWith( ':' . self::FIRST, $first['new_lock'] );
		$this->assertSame( $second['new_lock'], $this->stored_lock() );
	}

	private function heartbeat(): array {
		$response = apply_filters(
			'heartbeat_received',
			array(),
			array( PostLocksController::HEARTBEAT_KEY => array( array( 'post_id' => $this->document_id ) ) ),
			'toplevel_page_cortext'
		);
		return $response[ PostLocksController::HEARTBEAT_KEY ][0];
	}

	/**
	 * Has the second person take over once the lock was checked, straight in the
	 * database, as another request would.
	 *
	 * @return string Their lock.
	 */
	private function take_over_before_the_next_write(): string {
		$taken     = time() . ':' . $this->second;
		$take_over = function ( $check, $object_id, $key ) use ( &$take_over, $taken ) {
			if ( $this->document_id === $object_id && '_edit_lock' === $key ) {
				remove_filter( 'update_post_metadata', $take_over );
				global $wpdb;
				// phpcs:disable WordPress.DB
				$wpdb->update(
					$wpdb->postmeta,
					array( 'meta_value' => $taken ),
					array(
						'post_id'  => $this->document_id,
						'meta_key' => '_edit_lock',
					)
				);
				// phpcs:enable
			}
			return $check;
		};
		add_filter( 'update_post_metadata', $take_over, 10, 3 );
		return $taken;
	}

	private function stored_lock(): string {
		wp_cache_delete( $this->document_id, 'post_meta' );
		return (string) get_post_meta( $this->document_id, '_edit_lock', true );
	}
}
