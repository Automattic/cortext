<?php
/**
 * Tests for Cortext\Admin\Screen.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Admin\Screen;
use Cortext\PostType\Document;
use WorDBless\BaseTestCase;

final class Test_Admin_Screen extends BaseTestCase {

	public function test_register_menu_adds_top_level_page_with_expected_slug_and_capability(): void {
		global $menu, $submenu, $admin_page_hooks;
		$menu             = array();
		$submenu          = array();
		$admin_page_hooks = array();

		( new Screen() )->register_menu();

		$this->assertArrayHasKey( Screen::MENU_SLUG, $admin_page_hooks );

		$cortext_item = null;
		foreach ( $menu as $item ) {
			if ( isset( $item[2] ) && Screen::MENU_SLUG === $item[2] ) {
				$cortext_item = $item;
				break;
			}
		}

		$this->assertNotNull( $cortext_item, 'Cortext menu entry was not registered.' );
		$this->assertSame( 'publish_posts', $cortext_item[1], 'Cortext menu capability should be publish_posts.' );
		$this->assertSame( 'Cortext', $cortext_item[0], 'Cortext menu title should be "Cortext".' );
		$this->assertSame( 'dashicons-welcome-write-blog', $cortext_item[6], 'Cortext should keep the compact wp-admin menu icon.' );

		foreach ( $submenu[ Screen::MENU_SLUG ] ?? array() as $item ) {
			$this->assertNotSame( 'Manage Documents', $item[0] ?? null, 'Cortext should not add a Manage Documents submenu.' );
			$this->assertNotSame( 'edit.php?post_type=' . Document::POST_TYPE, $item[2] ?? null, 'Cortext should not link to the core crtxt_document list table.' );
		}
	}

	public function test_add_body_class_appends_fullscreen_class_on_cortext_screen(): void {
		set_current_screen( Screen::HOOK_SUFFIX );

		$classes = ( new Screen() )->add_body_class( 'wp-admin' );

		$this->assertStringContainsString( 'cortext-fullscreen', $classes );
		$this->assertStringStartsWith( 'wp-admin ', $classes );
	}

	public function test_render_favicon_outputs_product_icon_link(): void {
		ob_start();
		( new Screen() )->render_favicon();
		$markup = (string) ob_get_clean();

		$this->assertStringContainsString( 'rel="icon"', $markup );
		$this->assertStringContainsString( 'href="' . CORTEXT_URL . 'assets/brand/icon-light.png"', $markup );
		$this->assertStringContainsString( 'type="image/png"', $markup );
	}

	public function test_editor_canvas_assets_leave_out_the_session_check(): void {
		wp_scripts();
		wp_styles();
		add_action( 'wp_print_footer_scripts', 'wp_auth_check_html', 5 );

		$settings = ( new Screen() )->block_editor_settings();

		$this->assertStringNotContainsString( 'wp-auth-check-wrap', $settings['__unstableResolvedAssets']['scripts'] );
		$this->assertSame( 5, has_action( 'wp_print_footer_scripts', 'wp_auth_check_html' ) );

		remove_action( 'wp_print_footer_scripts', 'wp_auth_check_html', 5 );
	}

	public function test_add_body_class_passes_through_on_other_screens(): void {
		set_current_screen( 'dashboard' );

		$classes = ( new Screen() )->add_body_class( 'wp-admin' );

		$this->assertSame( 'wp-admin', $classes );
	}
}
