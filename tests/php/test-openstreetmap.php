<?php
/**
 * Tests for turning OpenStreetMap on or off.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

defined( 'ABSPATH' ) || exit;

use Cortext\Rest\OpenStreetMapController;
use Cortext\Runtime\OpenStreetMap;
use WorDBless\BaseTestCase;
use WP_REST_Request;

final class Test_OpenStreetMap extends BaseTestCase {

	public function set_up(): void {
		parent::set_up();
		global $wp_rest_server;
		$wp_rest_server = null;
		( new OpenStreetMapController() )->register();
	}

	public function test_a_site_that_never_chose_uses_it(): void {
		$this->assertTrue( ( new OpenStreetMap() )->is_enabled() );
	}

	public function test_an_administrator_turns_it_off_and_on(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$this->assertSame( array( 'enabled' => false ), $this->put( false )->get_data() );
		$this->assertFalse( ( new OpenStreetMap() )->is_enabled() );
		$this->put( true );
		$this->assertTrue( ( new OpenStreetMap() )->is_enabled() );
	}

	public function test_an_editor_cannot_turn_it_off(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );

		$this->assertSame( 403, $this->put( false )->get_status() );
		$this->assertTrue( ( new OpenStreetMap() )->is_enabled() );
	}

	private function put( bool $enabled ) {
		$request = new WP_REST_Request( 'PUT', '/cortext/v1/openstreetmap' );
		$request->set_param( 'enabled', $enabled );
		return rest_get_server()->dispatch( $request );
	}

	private function create_user( string $role ): int {
		return wp_insert_user(
			array(
				'user_login' => uniqid( $role ),
				'user_pass'  => 'pass',
				'user_email' => uniqid( $role ) . '@example.com',
				'role'       => $role,
			)
		);
	}
}
