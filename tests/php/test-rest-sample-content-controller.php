<?php
/**
 * Tests for Cortext\Rest\SampleContentController permissions.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Rest\SampleContentController;
use WorDBless\BaseTestCase;

final class Test_Rest_Sample_Content_Controller extends BaseTestCase {

	public function tear_down(): void {
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_only_administrators_can_add_sample_content(): void {
		$expected = array(
			'contributor'   => false,
			'author'        => false,
			'editor'        => false,
			'administrator' => true,
		);

		foreach ( $expected as $role => $allowed ) {
			wp_set_current_user(
				(int) wp_insert_user(
					array(
						'user_login' => uniqid( "cortext_{$role}_", false ),
						'user_pass'  => 'password',
						'role'       => $role,
					)
				)
			);
			$this->assertSame( $allowed, ( new SampleContentController() )->can_seed(), $role );
		}
	}
}
