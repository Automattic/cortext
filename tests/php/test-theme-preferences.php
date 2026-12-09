<?php
/**
 * Tests for Cortext\Theming\Preferences.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Theming\Preferences;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;

final class Test_Theme_Preferences extends BaseTestCase {

	private const ROUTE = '/cortext/v1/color-scheme';

	private Preferences $preferences;

	public function set_up(): void {
		parent::set_up();
		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		$this->preferences         = new Preferences();
		$this->preferences->register();
		do_action( 'rest_api_init' );
	}

	public function test_color_scheme_is_saved_for_the_current_account(): void {
		$editor_id = $this->create_user( 'editor' );
		$other_id  = $this->create_user( 'editor' );
		wp_set_current_user( $editor_id );
		$this->assertStringContainsString( '})( null );', $this->preferences->get_bootstrap_js() );

		$response = $this->put_scheme( 'dark' );
		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 200, $this->put_scheme( 'dark' )->get_status(), 'Saving the same scheme is successful.' );
		$this->assertStringContainsString( '})( "dark" );', $this->preferences->get_bootstrap_js() );

		wp_set_current_user( $other_id );
		$this->assertStringContainsString( '})( null );', $this->preferences->get_bootstrap_js() );

		wp_set_current_user( $editor_id );
		$this->assertSame( 200, $this->put_scheme( 'auto' )->get_status() );
		$this->assertStringContainsString( '})( "auto" );', $this->preferences->get_bootstrap_js() );
	}

	public function test_rejects_an_unknown_scheme(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$this->assertSame( 400, $this->put_scheme( 'sepia' )->get_status() );
		$this->assertStringContainsString( '})( null );', $this->preferences->get_bootstrap_js() );
	}

	public function test_requires_access_to_the_workspace(): void {
		wp_set_current_user( 0 );
		$this->assertSame( 401, $this->put_scheme( 'dark' )->get_status() );

		wp_set_current_user( $this->create_user( 'subscriber' ) );
		$this->assertSame( 403, $this->put_scheme( 'dark' )->get_status() );
	}

	private function put_scheme( string $scheme ): WP_REST_Response {
		$request = new WP_REST_Request( 'PUT', self::ROUTE );
		$request->set_param( 'colorScheme', $scheme );
		return rest_do_request( $request );
	}

	private function create_user( string $role ): int {
		return (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'scheme-user-', true ),
				'user_pass'  => 'password',
				'role'       => $role,
			)
		);
	}
}
