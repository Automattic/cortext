<?php
/**
 * Tests for Cortext\Rest\PostLocksController.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Documents;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentFingerprint;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\Template;
use Cortext\Rest\PostLocksController;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Rest_Post_Locks_Controller extends BaseTestCase {

	public function set_up(): void {
		parent::set_up();

		require_once ABSPATH . 'wp-admin/includes/post.php';

		( new Document() )->register_post_type();
		( new DocumentIdentity() )->register();
		( new Template() )->register_post_type();

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new PostLocksController() )->register();
		( new DocumentFingerprint() )->register();
		do_action( 'rest_api_init' );
	}

	public function tear_down(): void {
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_route_is_registered(): void {
		$routes = rest_get_server()->get_routes();

		$this->assertArrayHasKey( '/cortext/v1/documents/(?P<id>\d+)/lock', $routes );
	}

	public function test_acquires_lock_when_document_is_unlocked(): void {
		$user_id = $this->create_user( 'administrator' );
		wp_set_current_user( $user_id );
		$post_id = $this->create_document();

		$response = $this->lock( $post_id );
		$data     = $response->get_data();

		$this->assertSame( 200, $response->get_status() );
		$this->assertFalse( $data['postLock']['isLocked'] );
		$this->assertStringContainsString( ':' . $user_id, $data['postLock']['activePostLock'] );
		$this->assertArrayHasKey( 'postLockUtils', $data );
		$this->assertStringContainsString( ':' . $user_id, (string) get_post_meta( $post_id, '_edit_lock', true ) );
	}

	public function test_returns_current_editor_when_locked_by_another_user(): void {
		$owner_id = $this->create_user( 'administrator', 'Current Editor' );
		$post_id  = $this->create_document();
		wp_set_current_user( $owner_id );
		wp_set_post_lock( $post_id );

		wp_set_current_user( $this->create_user( 'administrator', 'Second Editor' ) );
		$response = $this->lock( $post_id );
		$data     = $response->get_data();

		$this->assertSame( 200, $response->get_status() );
		$this->assertTrue( $data['postLock']['isLocked'] );
		$this->assertSame( 'Current Editor', $data['postLock']['user']['name'] );
		$this->assertStringContainsString( ':' . $owner_id, (string) get_post_meta( $post_id, '_edit_lock', true ) );
	}

	public function test_force_takes_over_lock_and_returns_fresh_post(): void {
		$owner_id = $this->create_user( 'administrator', 'Current Editor' );
		$post_id  = $this->create_document();
		wp_set_current_user( $owner_id );
		wp_set_post_lock( $post_id );

		$takeover_id = $this->create_user( 'administrator', 'Second Editor' );
		wp_set_current_user( $takeover_id );
		$response = $this->lock( $post_id, array( 'force' => true ) );
		$data     = $response->get_data();

		$this->assertSame( 200, $response->get_status() );
		$this->assertFalse( $data['postLock']['isLocked'] );
		$this->assertStringContainsString( ':' . $takeover_id, $data['postLock']['activePostLock'] );
		$this->assertSame( $post_id, $data['post']['id'] );
		$this->assertStringContainsString( ':' . $takeover_id, (string) get_post_meta( $post_id, '_edit_lock', true ) );
	}

	public function test_returns_the_document_only_when_the_copy_is_outdated(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$post_id     = $this->create_document();
		$fingerprint = DocumentFingerprint::of( get_post( $post_id ) );

		$this->assertArrayNotHasKey( 'post', $this->lock( $post_id )->get_data() );
		$this->assertArrayNotHasKey( 'post', $this->lock( $post_id, array( 'fingerprint' => $fingerprint ) )->get_data() );

		wp_update_post(
			array(
				'ID'           => $post_id,
				'post_content' => 'Newer text',
			)
		);
		$post = $this->lock( $post_id, array( 'fingerprint' => $fingerprint ) )->get_data()['post'];

		$this->assertSame( 'Newer text', $post['content']['raw'] );
		$this->assertArrayNotHasKey( 'post', $this->lock( $post_id, array( 'fingerprint' => $post['cortext_fingerprint'] ) )->get_data() );
	}

	public function test_locks_a_template_for_one_person_at_a_time(): void {
		$owner_id = $this->create_user( 'administrator', 'Current Editor' );
		wp_set_current_user( $owner_id );
		$template_id = (int) wp_insert_post(
			array(
				'post_type'   => Template::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Trip',
			)
		);
		$this->assertFalse( $this->lock( $template_id )->get_data()['postLock']['isLocked'] );

		$held     = get_post_meta( $template_id, '_edit_lock', true );
		$response = apply_filters(
			'heartbeat_received',
			array(),
			array(
				PostLocksController::HEARTBEAT_KEY => array(
					array(
						'post_id' => (string) $template_id,
						'lock'    => $held,
					),
				),
			),
			'toplevel_page_cortext'
		);
		$this->assertCount( 1, $response[ PostLocksController::HEARTBEAT_KEY ] );

		wp_set_current_user( $this->create_user( 'administrator' ) );
		$data = $this->lock( $template_id )->get_data();
		$this->assertTrue( $data['postLock']['isLocked'] );
		$this->assertSame( 'Current Editor', $data['postLock']['user']['name'] );
	}

	public function test_rejects_non_document_post_type(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$post_id = (int) wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_status' => 'private',
				'post_title'  => 'Plain post',
			)
		);

		$response = $this->lock( $post_id );

		$this->assertSame( 404, $response->get_status() );
	}

	public function test_rejects_trashed_document(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$post_id = $this->create_document();
		wp_trash_post( $post_id );

		$response = $this->lock( $post_id );

		$this->assertSame( 409, $response->get_status() );
		$this->assertSame( 'cortext_document_in_trash', $response->as_error()->get_error_code() );
	}

	public function test_rejects_archived_document(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$post_id = $this->create_document();
		wp_update_post(
			array(
				'ID'          => $post_id,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);

		$response = $this->lock( $post_id );

		$this->assertSame( 409, $response->get_status() );
		$this->assertSame( 'cortext_document_archived', $response->as_error()->get_error_code() );
	}

	public function test_rejects_user_without_edit_permission(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$post_id = $this->create_document();

		wp_set_current_user( $this->create_user( 'subscriber' ) );
		$response = $this->lock( $post_id );

		$this->assertSame( 403, $response->get_status() );
	}

	public function test_heartbeat_refreshes_every_held_lock_and_names_each_post(): void {
		$owner_id = $this->create_user( 'administrator', 'Current Editor' );
		$other_id = $this->create_user( 'administrator', 'Second Editor' );
		$page_id  = $this->create_document();
		$row_id   = $this->create_document();
		wp_set_current_user( $other_id );
		wp_set_post_lock( $row_id );
		wp_set_current_user( $owner_id );
		$page_lock = implode( ':', wp_set_post_lock( $page_id ) );

		$response = apply_filters(
			'heartbeat_received',
			array(),
			array(
				PostLocksController::HEARTBEAT_KEY => array(
					array(
						'post_id' => (string) $page_id,
						'lock'    => $page_lock,
					),
					array(
						'post_id' => (string) $row_id,
						'lock'    => 'stale:' . $owner_id,
					),
				),
			),
			'toplevel_page_cortext'
		);
		$replies  = $response[ PostLocksController::HEARTBEAT_KEY ];

		$this->assertCount( 2, $replies );
		$this->assertSame( $page_id, $replies[0]['post_id'] );
		$this->assertStringEndsWith( ':' . $owner_id, $replies[0]['new_lock'] );
		$this->assertArrayNotHasKey( 'lock_error', $replies[0] );
		$this->assertSame( $row_id, $replies[1]['post_id'] );
		$this->assertSame( 'Second Editor', $replies[1]['lock_error']['name'] );
		$this->assertArrayNotHasKey( 'new_lock', $replies[1] );
	}

	public function test_heartbeat_skips_posts_the_user_cannot_edit_or_that_are_not_documents(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$document_id = $this->create_document();
		$plain_id    = (int) wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_status' => 'private',
				'post_title'  => 'Plain post',
			)
		);

		wp_set_current_user( $this->create_user( 'subscriber' ) );
		$response = apply_filters(
			'heartbeat_received',
			array(),
			array(
				PostLocksController::HEARTBEAT_KEY => array(
					array(
						'post_id' => (string) $document_id,
						'lock'    => 'x',
					),
				),
			),
			'toplevel_page_cortext'
		);
		$this->assertSame( array(), $response[ PostLocksController::HEARTBEAT_KEY ] );
		$this->assertSame( '', (string) get_post_meta( $document_id, '_edit_lock', true ) );

		wp_set_current_user( $this->create_user( 'administrator' ) );
		$response = apply_filters(
			'heartbeat_received',
			array(),
			array(
				PostLocksController::HEARTBEAT_KEY => array(
					array(
						'post_id' => (string) $plain_id,
						'lock'    => 'x',
					),
				),
			),
			'toplevel_page_cortext'
		);
		$this->assertSame( array(), $response[ PostLocksController::HEARTBEAT_KEY ] );
		$this->assertSame( '', (string) get_post_meta( $plain_id, '_edit_lock', true ) );
	}

	public function test_heartbeat_refreshes_at_most_twenty_locks(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$entries = array();
		for ( $i = 0; $i < 25; $i++ ) {
			$entries[] = array(
				'post_id' => (string) $this->create_document(),
				'lock'    => 'x',
			);
		}

		$response = apply_filters(
			'heartbeat_received',
			array(),
			array( PostLocksController::HEARTBEAT_KEY => $entries ),
			'toplevel_page_cortext'
		);

		$this->assertCount( 20, $response[ PostLocksController::HEARTBEAT_KEY ] );
	}

	public function test_heartbeat_without_held_locks_is_left_alone(): void {
		$response = apply_filters( 'heartbeat_received', array( 'other' => true ), array(), 'toplevel_page_cortext' );

		$this->assertSame( array( 'other' => true ), $response );
	}

	private function lock( int $post_id, array $params = array() ) {
		$request = new WP_REST_Request( 'POST', '/cortext/v1/documents/' . $post_id . '/lock' );
		foreach ( $params as $key => $value ) {
			$request->set_param( $key, $value );
		}
		return rest_do_request( $request );
	}

	private function create_user( string $role, ?string $display_name = null ): int {
		$args = array(
			'user_login' => uniqid( 'cortext_', false ),
			'user_pass'  => 'password',
			'role'       => $role,
		);
		if ( null !== $display_name ) {
			$args['display_name'] = $display_name;
		}

		$user_id = (int) wp_insert_user( $args );

		$this->assertGreaterThan( 0, $user_id );
		return $user_id;
	}

	private function create_document(): int {
		$post_id = wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Test document ' . wp_generate_uuid4(),
			)
		);

		$this->assertIsInt( $post_id );
		$this->assertGreaterThan( 0, $post_id );
		return (int) $post_id;
	}
}
