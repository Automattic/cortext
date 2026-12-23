<?php
/**
 * Tests for HEIC photo support in the desktop app.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use WorDBless\BaseTestCase;

final class Test_Desktop_Heic_Photos extends BaseTestCase {

	private function load_heic_photos(): void {
		require dirname( __DIR__, 2 ) . '/apps/desktop/runtime/mu-plugins/cortext-heic-photos.php';
	}

	/**
	 * Regular WordPress keeps deciding by itself.
	 *
	 * @runInSeparateProcess
	 * @preserveGlobalState disabled
	 */
	public function test_regular_wordpress_load_is_inert(): void {
		$this->load_heic_photos();

		$this->assertFalse( has_filter( 'wp_client_side_media_processing_enabled' ) );
	}

	/**
	 * Desktop runs on 127.0.0.1, where WordPress leaves the conversion off.
	 *
	 * @runInSeparateProcess
	 * @preserveGlobalState disabled
	 */
	public function test_desktop_load_enables_the_conversion(): void {
		define( 'CORTEXT_DESKTOP', true );

		$this->load_heic_photos();

		$this->assertTrue( apply_filters( 'wp_client_side_media_processing_enabled', false ) );
	}
}
