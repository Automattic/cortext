<?php
/**
 * Tests for Cortext\Rest\TourController.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Rest\TourController;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Rest_Tour_Controller extends BaseTestCase {

	private const META_KEY = 'cortext_tour';

	private int $admin_id;

	private TourController $controller;

	public function set_up(): void {
		parent::set_up();

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		$this->controller          = new TourController();
		$this->controller->register();
		do_action( 'rest_api_init' );

		$this->admin_id = $this->create_user( 'administrator' );
		wp_set_current_user( $this->admin_id );
	}

	public function tear_down(): void {
		delete_user_meta( $this->admin_id, self::META_KEY );
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_registers_route(): void {
		$this->assertArrayHasKey( '/cortext/v1/tour', rest_get_server()->get_routes() );
	}

	public function test_state_starts_empty(): void {
		$this->assertSame(
			array(
				'off'  => false,
				'done' => array(),
			),
			$this->controller->get_state( $this->admin_id )
		);
	}

	public function test_saves_progress_per_user(): void {
		$response = $this->put_state( false, array( 'welcome', 'create-document', 'welcome' ) );

		$expected = array(
			'off'  => false,
			'done' => array( 'welcome', 'create-document' ),
		);
		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( $expected, $response->get_data() );
		$this->assertSame( $expected, $this->controller->get_state( $this->admin_id ) );

		$other_user = $this->create_user( 'administrator' );
		$this->assertSame( array(), $this->controller->get_state( $other_user )['done'] );
	}

	public function test_saves_the_tour_turned_off(): void {
		$this->put_state( true, array() );

		$this->assertTrue( $this->controller->get_state( $this->admin_id )['off'] );
	}

	public function test_drops_step_ids_with_an_unexpected_shape(): void {
		$response = $this->put_state( false, array( 'welcome', 'Not A Step', '<script>', '' ) );

		$this->assertSame( array( 'welcome' ), $response->get_data()['done'] );
	}

	public function test_ignores_malformed_stored_progress(): void {
		update_user_meta( $this->admin_id, self::META_KEY, 'broken' );

		$this->assertSame(
			array(
				'off'  => false,
				'done' => array(),
			),
			$this->controller->get_state( $this->admin_id )
		);
	}

	public function test_rejects_a_payload_without_progress(): void {
		$response = rest_do_request( new WP_REST_Request( 'PUT', '/cortext/v1/tour' ) );

		$this->assertSame( 400, $response->get_status() );
	}

	public function test_rejects_users_who_cannot_edit(): void {
		wp_set_current_user( $this->create_user( 'subscriber' ) );

		$response = $this->put_state( true, array() );

		$this->assertSame( 403, $response->get_status() );
	}

	private function put_state( bool $off, array $done ) {
		$request = new WP_REST_Request( 'PUT', '/cortext/v1/tour' );
		$request->set_param( 'off', $off );
		$request->set_param( 'done', $done );
		return rest_do_request( $request );
	}

	private function create_user( string $role ): int {
		return (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'tour_user_', true ),
				'user_pass'  => 'password',
				'user_email' => uniqid( 'tour-user-', true ) . '@example.test',
				'role'       => $role,
			)
		);
	}
}
