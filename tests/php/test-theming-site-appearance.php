<?php
/**
 * Tests for Cortext\Theming\SiteAppearance.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Frontend\Assets;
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
		remove_filter( 'wp_preload_resources', array( $this->appearance, 'preload_fonts' ) );
		remove_filter( 'render_block_core/post-title', array( $this->appearance, 'add_dateline' ) );
		remove_all_filters( SiteAppearance::READER_CONTROLS_FILTER );
		remove_action( 'wp_head', array( $this->appearance, 'print_reader_appearance' ), 1 );
		remove_action( 'wp_enqueue_scripts', array( Assets::class, 'enqueue_frontend_runtime' ) );
		remove_action( 'wp_footer', array( $this->appearance, 'print_reader_controls' ) );
		wp_deregister_script( 'cortext-frontend' );
		if ( ! has_action( 'wp_head', 'wp_custom_css_cb' ) ) {
			add_action( 'wp_head', 'wp_custom_css_cb', 101 );
		}
		wp_deregister_style( 'theme-style' );
		wp_deregister_style( 'other-style' );
		wp_deregister_style( 'cortext-frontend' );
		delete_option( SiteAppearance::PUBLIC_OPTION );
		delete_option( SiteAppearance::STYLE_OPTION );
		delete_option( 'date_format' );
		parent::tear_down();
	}

	public function test_published_pages_take_the_cortext_look_by_default(): void {
		$this->view( Document::POST_TYPE );

		$this->appearance->maybe_apply();

		$this->assertNotFalse( has_filter( 'wp_theme_json_data_theme', array( CanvasStyles::class, 'theme_origin' ) ) );
		// The published styles that read Cortext's tokens hang off this class.
		$this->assertContains( 'cortext-public-page--cortext-look', apply_filters( 'body_class', array() ) );
	}

	public function test_published_pages_in_the_cortext_look_preload_the_style_fonts(): void {
		update_option( SiteAppearance::STYLE_OPTION, 'editorial' );
		$this->view( Document::POST_TYPE );

		$this->appearance->maybe_apply();

		$hrefs = array_column( apply_filters( 'wp_preload_resources', array() ), 'href' );
		$this->assertSame( array( CORTEXT_URL . 'assets/fonts/inter-tight-latin-wght-normal.woff2', CORTEXT_URL . 'assets/fonts/newsreader-latin-wght-normal.woff2' ), $hrefs );
	}

	public function test_published_titles_carry_the_documents_date(): void {
		// WorDBless starts without WordPress's default options.
		update_option( 'date_format', 'F j, Y' );
		$post_id = wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_title'  => 'News',
				'post_status' => 'publish',
				'post_date'   => '2026-12-15 10:00:00',
			)
		);
		$title   = new \WP_Block( array( 'blockName' => 'core/post-title' ), array( 'postId' => $post_id ) );

		$html = $this->appearance->add_dateline( '<h1 class="wp-block-post-title">News</h1>', array(), $title );

		$this->assertStringEndsWith( '<time class="cortext-dateline" datetime="2026-12-15T10:00:00+00:00">December 15, 2026</time>', $html );
	}

	public function test_cortext_pages_keep_the_site_theme_when_the_site_picks_it(): void {
		update_option( SiteAppearance::PUBLIC_OPTION, array( 'mode' => 'site' ) );
		$this->view( Document::POST_TYPE );

		$this->appearance->maybe_apply();

		$this->assertFalse( has_filter( 'wp_theme_json_data_theme', array( CanvasStyles::class, 'theme_origin' ) ) );
		$this->assertNotContains( 'cortext-public-page--cortext-look', apply_filters( 'body_class', array() ) );
		$this->assertSame( array(), apply_filters( 'wp_preload_resources', array() ) );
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

	public function test_published_pages_in_the_site_theme_print_only_the_default_tokens(): void {
		update_option( SiteAppearance::PUBLIC_OPTION, array( 'mode' => 'site' ) );
		update_option( SiteAppearance::STYLE_OPTION, 'editorial' );

		$css = $this->published_css();

		$this->assertStringContainsString( '@font-face{font-family:"Inter";', $css );
		// Cortext's blocks read the default palette, style and interface.
		$this->assertMatchesRegularExpression( '/^@font-face[^:]*.*\}:root\{[^}]*--cortext-accent:[^}]*--cortext-font-body:[^}]*--cortext-shell-font-family:/', $css );
		$this->assertStringNotContainsString( 'Newsreader, ', $css );
		// Nothing on a published page stamps these, or wraps blocks this way.
		$this->assertStringNotContainsString( 'data-cortext-', $css );
		$this->assertStringNotContainsString( '.editor-styles-wrapper', $css );
	}

	public function test_published_pages_in_the_cortext_look_add_the_site_style(): void {
		update_option( SiteAppearance::STYLE_OPTION, 'editorial' );

		$css = $this->published_css();

		$this->assertStringContainsString( '@font-face{font-family:"Inter";', $css );
		$this->assertStringContainsString( '--cortext-font-display:Newsreader', $css );
		$this->assertStringContainsString( '.cortext-public-page__body .wp-block-quote', $css );
		$this->assertStringNotContainsString( 'data-cortext-', $css );
		$this->assertStringNotContainsString( '.editor-styles-wrapper', $css );
	}

	public function test_readers_get_no_picker_unless_the_site_turns_it_on(): void {
		$css = $this->published_css();

		$this->assertStringNotContainsString( 'data-cortext-', $css );
		$this->assertFalse( has_action( 'wp_head', array( $this->appearance, 'print_reader_appearance' ) ) );
		$this->assertFalse( has_action( 'wp_enqueue_scripts', array( Assets::class, 'enqueue_frontend_runtime' ) ) );
	}

	public function test_the_picker_is_turned_on_for_one_document(): void {
		$seen = null;
		add_filter(
			SiteAppearance::READER_CONTROLS_FILTER,
			static function ( bool $enabled, \WP_Post $post ) use ( &$seen ): bool {
				$seen = $post;
				return true;
			},
			10,
			2
		);

		$css = $this->published_css();

		$this->assertSame( get_queried_object_id(), $seen->ID );
		$this->assertTrue( wp_script_is( 'cortext-frontend', 'enqueued' ) );
		// Every look's palettes and styles hang off `<html>`, and the site's
		// style also applies before anything is stamped.
		$this->assertStringContainsString( ':root[data-cortext-palette="gazette-dark"]{color-scheme:dark;', $css );
		$this->assertStringContainsString( ':root[data-cortext-style="doodle"] .cortext-public-page__body .wp-block-quote', $css );
		$this->assertStringContainsString( ':root:is(:not([data-cortext-style]),[data-cortext-style="cortext"]){', $css );

		ob_start();
		$this->appearance->print_reader_appearance();
		$this->appearance->print_reader_controls();
		$html = (string) ob_get_clean();
		$this->assertStringContainsString( 'window.cortextReaderAppearance={', $html );
		$this->assertStringContainsString( '"' . SiteAppearance::READER_STORAGE_KEY . '"', $html );
		$this->assertStringContainsString( 'id="cortext-reader-appearance"', $html );
	}

	public function test_the_picker_stays_off_on_pages_in_the_site_theme(): void {
		update_option( SiteAppearance::PUBLIC_OPTION, array( 'mode' => 'site' ) );
		add_filter( SiteAppearance::READER_CONTROLS_FILTER, '__return_true' );

		$this->view( Document::POST_TYPE );
		$this->appearance->maybe_apply();

		$this->assertFalse( has_action( 'wp_head', array( $this->appearance, 'print_reader_appearance' ) ) );
	}

	/**
	 * The CSS printed inline with the public stylesheet on a published
	 * document.
	 */
	private function published_css(): string {
		$this->view( Document::POST_TYPE );
		( new Assets() )->register_style();
		$this->appearance->maybe_apply();
		do_action( 'wp_enqueue_scripts' );
		return implode( '', (array) wp_styles()->get_data( 'cortext-frontend', 'after' ) );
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

	public function test_published_look_takes_an_accent_and_a_version_of_a_palette(): void {
		$this->assertSame(
			array(
				'mode'  => 'cortext',
				'light' => 'cortext-light--teal',
				'dark'  => 'cortext-dark--teal--deep',
			),
			SiteAppearance::sanitize_public(
				array(
					'mode'  => 'cortext',
					'light' => 'cortext-light--teal',
					'dark'  => 'cortext-dark--teal--deep',
				)
			)
		);

		// An accent the palette doesn't have, or a dark variant for light,
		// falls back to the default.
		$this->assertSame(
			array(
				'mode'  => 'cortext',
				'light' => 'cortext-light',
				'dark'  => 'cortext-dark',
			),
			SiteAppearance::sanitize_public(
				array(
					'mode'  => 'cortext',
					'light' => 'cortext-dark--teal',
					'dark'  => 'cortext-dark--nope',
				)
			)
		);

		update_option(
			SiteAppearance::PUBLIC_OPTION,
			array(
				'mode'  => 'cortext',
				'light' => 'cortext-light--teal',
				'dark'  => 'cortext-dark--teal--deep',
			)
		);
		$css = $this->published_css();

		// Readers get the accent in light and the deep background in dark.
		$this->assertStringContainsString( '--cortext-accent:#0a8282', $css );
		$this->assertMatchesRegularExpression( '/prefers-color-scheme: dark\)\{:root\{[^}]*--cortext-canvas-surface:#131416/', $css );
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
