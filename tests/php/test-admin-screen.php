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

	public function test_add_body_class_lets_embeds_keep_their_height_in_the_canvas(): void {
		set_current_screen( Screen::HOOK_SUFFIX );

		$classes = ( new Screen() )->add_body_class( 'wp-admin' );

		$this->assertContains( 'wp-embed-responsive', explode( ' ', $classes ) );
	}

	public function test_render_favicon_follows_the_browser_scheme(): void {
		ob_start();
		( new Screen() )->render_favicon();
		$markup = (string) ob_get_clean();

		$this->assertSame( 2, substr_count( $markup, 'rel="icon"' ) );
		$this->assertStringContainsString( 'href="' . CORTEXT_URL . 'assets/brand/icon-light.png" sizes="256x256" type="image/png" />', $markup );
		$this->assertStringContainsString( 'href="' . CORTEXT_URL . 'assets/brand/icon-dark.png" sizes="256x256" type="image/png" media="(prefers-color-scheme: dark)"', $markup );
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

	public function test_preloads_what_the_sidebar_asks_for_as_it_mounts(): void {
		$paths = Screen::preload_paths();

		foreach ( array( '/cortext/v1/favorites', '/cortext/v1/recents', '/cortext/v1/notifications', '/cortext/v1/workspace-home', '/cortext/v1/sidebar-tree-preferences', '/wp/v2/types?context=view' ) as $path ) {
			$this->assertContains( $path, $paths );
		}
		// The same query as buildSidebarTreeBranchPath( 0 ) in useSidebarTree.js.
		$this->assertContains(
			array(
				'context'            => 'edit',
				'parent'             => '0',
				'page'               => '1',
				'per_page'           => '20',
				'status'             => array( 'draft', 'private', 'publish' ),
				'cortext_in_tree'    => '1',
				'cortext_tree_order' => '1',
				'orderby'            => 'menu_order',
				'order'              => 'asc',
				'_fields'            => 'id,type,parent,menu_order,status,slug,title,meta,cortext_defines_trait,cortext_has_tree_children,cortext_frozen,modified_gmt',
			),
			array_map( array( $this, 'query_of' ), $paths )
		);
		// The same query as COLLECTION_QUERY in collections.js.
		$this->assertContains(
			array(
				'context'             => 'edit',
				'per_page'            => '100',
				'status'              => array( 'draft', 'private', 'publish' ),
				'cortext_collections' => '1',
				'_fields'             => 'id,parent,slug,title,meta,cortext_defines_trait,crtxt_trait',
			),
			array_map( array( $this, 'query_of' ), $paths )
		);
	}

	public function test_preloads_an_expanded_page_under_another_as_the_sidebar_fetches_it(): void {
		$user   = wp_insert_user(
			array(
				'user_login' => 'expander',
				'user_pass'  => 'secret',
				'role'       => 'administrator',
			)
		);
		$parent = wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Parent',
				'post_author' => $user,
			)
		);
		$child  = wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Child',
				'post_parent' => $parent,
				'post_author' => $user,
			)
		);
		wp_set_current_user( $user );
		update_user_meta( $user, 'cortext_sidebar_expanded_documents', array( $child ) );

		// The same path as buildSidebarTreeRecordPath( id ) in useSidebarTree.js.
		$this->assertContains(
			'/wp/v2/crtxt_documents/' . $child . '?' . http_build_query(
				array(
					'context' => 'edit',
					'_fields' => 'id,type,parent,menu_order,status,slug,title,meta,cortext_defines_trait,cortext_has_tree_children,cortext_frozen,modified_gmt,cortext_in_tree',
				)
			),
			Screen::preload_paths()
		);
	}

	public function test_prints_the_look_fonts_as_preloads(): void {
		ob_start();
		( new Screen() )->render_font_preloads();
		$markup = (string) ob_get_clean();

		$this->assertStringContainsString( 'assets/fonts/inter-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin="anonymous" />', $markup );
		$this->assertStringContainsString( 'assets/fonts/inter-tight-latin-wght-normal.woff2"', $markup );
		$this->assertSame( 2, substr_count( $markup, '<link rel="preload"' ) );
	}

	/**
	 * The query of a REST path, parsed.
	 *
	 * @param string $path REST path.
	 * @return array<string, mixed>
	 */
	private function query_of( string $path ): array {
		wp_parse_str( (string) wp_parse_url( $path, PHP_URL_QUERY ), $query );
		return $query;
	}

	public function test_add_body_class_passes_through_on_other_screens(): void {
		set_current_screen( 'dashboard' );

		$classes = ( new Screen() )->add_body_class( 'wp-admin' );

		$this->assertSame( 'wp-admin', $classes );
	}
}
