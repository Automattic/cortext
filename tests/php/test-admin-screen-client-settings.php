<?php
/**
 * Tests for Cortext\Admin\Screen client settings.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Admin\Screen;
use Cortext\CLI\SeedDummyCollections;
use Cortext\PostType\Document;
use Cortext\Runtime\Experiments;
use WorDBless\BaseTestCase;

final class Test_Admin_Screen_Client_Settings extends BaseTestCase {
	use InMemoryPostsQuery;

	public function set_up(): void {
		parent::set_up();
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

	public function test_the_tour_learns_about_sample_pages_while_it_is_on(): void {
		$user_id = $this->create_user( 'administrator' );
		wp_set_current_user( $user_id );
		$page_id = wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_title'  => 'Welcome to Cortext',
				'post_status' => 'private',
			)
		);
		update_post_meta( $page_id, SeedDummyCollections::PAGE_CONTENT_VERSION_META, 'v1' );

		$this->assertTrue( ( new Screen() )->client_settings()['sampleContent'] );

		update_user_meta(
			$user_id,
			'cortext_tour',
			array(
				'off'  => true,
				'done' => array(),
			)
		);
		$this->assertFalse( ( new Screen() )->client_settings()['sampleContent'] );

		wp_trash_post( $page_id );
		delete_user_meta( $user_id, 'cortext_tour' );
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
