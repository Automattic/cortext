<?php
/**
 * Tests for Cortext\Admin\Screen client settings.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Admin\Screen;
use Cortext\PostType\Document;
use Cortext\SampleContent;
use Cortext\Runtime\Experiments;
use WorDBless\BaseTestCase;

final class Test_Admin_Screen_Client_Settings extends BaseTestCase {
	use InMemoryPostsQuery;

	public function set_up(): void {
		parent::set_up();
		( new Document() )->register_post_type();
		$this->install_in_memory_posts_query();
	}

	public function tear_down(): void {
		$this->uninstall_in_memory_posts_query();
		remove_all_filters( 'cortext_experiments' );
		delete_option( Experiments::OPTION );
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_client_settings_include_experiments_and_capabilities(): void {
		add_filter(
			'cortext_experiments',
			static fn () => array(
				array(
					'id'          => 'fast_mode',
					'label'       => 'Fast mode',
					'description' => 'Makes things faster.',
				),
			)
		);
		update_option( Experiments::OPTION, array( 'fast_mode' => true ), false );
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$settings = ( new Screen() )->client_settings();

		$this->assertSame( array( 'fast_mode' => true ), $settings['experiments'] );
		$this->assertTrue( $settings['capabilities']['manageOptions'] );
		$this->assertSame( Screen::MENU_SLUG, $settings['menuSlug'] );
		$this->assertFalse( $settings['sampleContent'] );
		$this->assertFalse( $settings['hasPublished'] );
		$this->assertSame( array( 'enabled' => true ), $settings['openStreetMap'] );
		$this->assertSame(
			array(
				'off'  => false,
				'done' => array(),
			),
			$settings['tour']
		);
		$this->assertSame(
			array(
				'enabled'       => false,
				'locked'        => false,
				'decided'       => false,
				'visitUrl'      => null,
				'featuresToday' => array(),
			),
			$settings['usageStats']
		);
	}

	public function test_the_app_learns_whether_sample_pages_are_left(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_title'  => 'My notes',
				'post_status' => 'private',
			)
		);
		$this->assertFalse( ( new Screen() )->client_settings()['sampleContent'] );

		$sample_page = wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_title'  => 'Welcome to Cortext',
				'post_status' => 'private',
			)
		);
		update_post_meta( $sample_page, SampleContent::PAGE_META, 'v1' );
		$this->assertTrue( ( new Screen() )->client_settings()['sampleContent'] );

		wp_trash_post( $sample_page );
		$this->assertFalse( ( new Screen() )->client_settings()['sampleContent'] );
	}

	private function create_user( string $role ): int {
		return (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'cortext_', false ),
				'user_pass'  => 'password',
				'role'       => $role,
			)
		);
	}
}
