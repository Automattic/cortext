<?php
/**
 * Tests for Cortext\Theming\SiteAppearance.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\PostType\Document;
use Cortext\Theming\CanvasStyles;
use Cortext\Theming\SiteAppearance;
use WorDBless\BaseTestCase;
use WP_Query;

final class Test_Theming_Site_Appearance extends BaseTestCase {

	private ?WP_Query $previous_wp_query = null;

	private SiteAppearance $appearance;

	public function set_up(): void {
		parent::set_up();
		global $wp_query;
		$this->previous_wp_query = $wp_query;
		$this->appearance        = new SiteAppearance();
	}

	public function tear_down(): void {
		global $wp_query;
		// phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- Restore the query object swapped in by this test.
		$wp_query = $this->previous_wp_query;

		remove_filter( 'wp_theme_json_data_theme', array( CanvasStyles::class, 'theme_origin' ), PHP_INT_MAX );
		remove_filter( 'wp_theme_json_data_user', array( CanvasStyles::class, 'user_origin' ), PHP_INT_MAX );
		remove_action( 'wp_enqueue_scripts', array( $this->appearance, 'add_cortext_look' ), 20 );
		remove_action( 'wp_enqueue_scripts', array( $this->appearance, 'dequeue_theme_stylesheets' ), PHP_INT_MAX );
		remove_action( 'wp_footer', array( $this->appearance, 'dequeue_theme_stylesheets' ), 1 );
		remove_filter( 'body_class', array( $this->appearance, 'add_body_class' ) );
		if ( ! has_action( 'wp_head', 'wp_custom_css_cb' ) ) {
			add_action( 'wp_head', 'wp_custom_css_cb', 101 );
		}
		wp_deregister_style( 'theme-style' );
		wp_deregister_style( 'other-style' );
		delete_option( SiteAppearance::PUBLIC_OPTION );
		delete_option( SiteAppearance::STYLE_OPTION );
		parent::tear_down();
	}

	public function test_published_pages_take_the_cortext_look_by_default(): void {
		$this->view( Document::POST_TYPE );

		$this->appearance->maybe_apply();

		$this->assertNotFalse( has_filter( 'wp_theme_json_data_theme', array( CanvasStyles::class, 'theme_origin' ) ) );
		// The published styles that read Cortext's tokens hang off this class.
		$this->assertContains( 'cortext-public-page--cortext-look', apply_filters( 'body_class', array() ) );
	}

	public function test_cortext_pages_keep_the_site_theme_when_the_site_picks_it(): void {
		update_option( SiteAppearance::PUBLIC_OPTION, array( 'mode' => 'site' ) );
		$this->view( Document::POST_TYPE );

		$this->appearance->maybe_apply();

		$this->assertFalse( has_filter( 'wp_theme_json_data_theme', array( CanvasStyles::class, 'theme_origin' ) ) );
		$this->assertNotContains( 'cortext-public-page--cortext-look', apply_filters( 'body_class', array() ) );
	}

	public function test_themed_pages_drop_the_theme_stylesheets_and_keep_the_rest(): void {
		wp_enqueue_style( 'theme-style', get_stylesheet_directory_uri() . '/style.css', array(), '1' );
		wp_enqueue_style( 'other-style', 'https://example.com/other.css', array(), '1' );

		$this->appearance->dequeue_theme_stylesheets();

		$this->assertFalse( wp_style_is( 'theme-style' ) );
		$this->assertTrue( wp_style_is( 'other-style' ) );
	}

	public function test_themed_pages_drop_the_additional_css(): void {
		update_option( SiteAppearance::PUBLIC_OPTION, array( 'mode' => 'cortext' ) );
		$this->view( Document::POST_TYPE );

		$this->appearance->maybe_apply();

		$this->assertFalse( has_action( 'wp_head', 'wp_custom_css_cb' ) );
	}

	public function test_the_rest_of_the_site_keeps_its_theme(): void {
		update_option( SiteAppearance::PUBLIC_OPTION, array( 'mode' => 'cortext' ) );
		$this->view( 'post' );

		$this->appearance->maybe_apply();

		$this->assertFalse( has_filter( 'wp_theme_json_data_theme', array( CanvasStyles::class, 'theme_origin' ) ) );
	}

	public function test_published_look_drops_palettes_that_are_gone_or_for_the_wrong_scheme(): void {
		$this->assertSame(
			array(
				'mode'  => 'cortext',
				'light' => 'cortext-light',
				'dark'  => 'cortext-dark',
			),
			SiteAppearance::sanitize_public(
				array(
					'mode'  => 'sepia',
					'light' => 'dracula-dark',
					'dark'  => 'gone',
				)
			)
		);
		$this->assertSame( 'editorial', SiteAppearance::sanitize_style( 'editorial' ) );
		$this->assertSame( 'cortext', SiteAppearance::sanitize_style( 'gone' ) );
	}

	private function view( string $post_type ): void {
		$post_id = wp_insert_post(
			array(
				'post_type'   => $post_type,
				'post_status' => 'publish',
				'post_title'  => 'Public appearance ' . wp_generate_uuid4(),
			)
		);
		$post    = get_post( $post_id );

		global $wp_query;
		// phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- Exercise the same query conditional the hook uses.
		$wp_query                    = new WP_Query();
		$wp_query->post              = $post;
		$wp_query->queried_object    = $post;
		$wp_query->queried_object_id = $post_id;
		$wp_query->is_single         = true;
		$wp_query->is_singular       = true;
	}
}
