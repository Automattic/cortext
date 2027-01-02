<?php
/**
 * Tests for a user's own palette: storage, derivation and preview.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Rest\PaletteController;
use Cortext\Theming\Color;
use Cortext\Theming\Preferences;
use Cortext\Theming\Themes;
use WorDBless\BaseTestCase;

final class Test_Theming_Palette extends BaseTestCase {

	private const PALETTE = array(
		'id'      => 'custom-mine',
		'name'    => 'Mine',
		'surface' => '#101010',
		'sidebar' => '#000000',
		'text'    => '#EEEEEE',
		'accent'  => '#ffcc00',
	);

	public function set_up(): void {
		parent::set_up();
		( new Preferences() )->register_meta();
		( new PaletteController() )->register_routes();
	}

	public function tear_down(): void {
		unregister_meta_key( 'user', Preferences::META_KEY );
		unregister_meta_key( 'user', Preferences::PALETTES_META_KEY );
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_sanitize_lowercases_colors_and_rejects_bad_ones(): void {
		$this->assertSame( '#eeeeee', Themes::sanitize_palette( self::PALETTE )['text'] );

		$broken            = self::PALETTE;
		$broken['surface'] = 'red';
		$this->assertNull( Themes::sanitize_palette( $broken ) );

		$bad_id       = self::PALETTE;
		$bad_id['id'] = 'dracula-dark';
		$this->assertNull( Themes::sanitize_palette( $bad_id ) );
	}

	public function test_a_palette_files_itself_under_its_surfaces_scheme(): void {
		$dark = Themes::custom_palette( Themes::sanitize_palette( self::PALETTE ) );
		$this->assertSame( 'dark', $dark['scheme'] );

		$light            = self::PALETTE;
		$light['surface'] = '#fdfdfd';
		$this->assertSame( 'light', Themes::custom_palette( Themes::sanitize_palette( $light ) )['scheme'] );
	}

	public function test_a_palette_is_for_the_mode_it_says(): void {
		$chosen           = self::PALETTE;
		$chosen['scheme'] = 'light';
		$this->assertSame( 'light', Themes::custom_palette( Themes::sanitize_palette( $chosen ) )['scheme'] );

		$unknown           = self::PALETTE;
		$unknown['scheme'] = 'sepia';
		$this->assertArrayNotHasKey( 'scheme', Themes::sanitize_palette( $unknown ) );
	}

	public function test_palette_css_derives_every_token_under_its_id(): void {
		$css = Themes::palette_css( 'custom-mine', Themes::custom_palette( Themes::sanitize_palette( self::PALETTE ) ) );

		$this->assertStringContainsString( ':root[data-cortext-palette="custom-mine"]{', $css );
		$this->assertStringContainsString( '--cortext-canvas-surface:#101010;', $css );
		// Dark text reads on the yellow accent.
		$this->assertStringContainsString( '--cortext-accent-contrast:#111111;', $css );
		$this->assertStringContainsString( ':root[data-cortext-palette="custom-mine"]{color-scheme:dark}', $css );
	}

	public function test_a_sidebar_the_text_gets_lost_on_takes_ink_of_its_own(): void {
		$lost = array(
			'#ffffff' => array( '#1e1e1e', '#1e1e1e' ),
			'#101010' => array( '#fafafa', '#eeeeee' ),
		);
		foreach ( $lost as $surface => list( $sidebar, $text ) ) {
			$palette = Themes::custom_palette( Themes::sanitize_palette( compact( 'surface', 'sidebar', 'text' ) + self::PALETTE ) );

			$this->assertSame( $sidebar, $palette['sidebar']['sidebar-surface'] );
			$this->assertGreaterThanOrEqual( 4.5, Color::contrast( $palette['sidebar']['text-strong'], $sidebar ) );
			$this->assertGreaterThanOrEqual( 4.5, Color::contrast( $palette['sidebar']['text-muted'], $sidebar ) );
			$this->assertSame( $text, $palette['tokens']['text-strong'] );
		}
	}

	public function test_a_sidebar_the_text_reads_on_keeps_it(): void {
		$this->assertArrayNotHasKey( 'sidebar', Themes::custom_palette( Themes::sanitize_palette( self::PALETTE ) ) );
	}

	public function test_own_palettes_count_as_picks_only_for_their_scheme(): void {
		$user_id = $this->create_user();
		update_user_meta( $user_id, Preferences::PALETTES_META_KEY, array( self::PALETTE ) );
		update_user_meta(
			$user_id,
			Preferences::META_KEY,
			array(
				'lightPalette' => 'custom-mine',
				'darkPalette'  => 'custom-mine',
				'colorScheme'  => 'dark',
			)
		);

		$appearance = Themes::user_appearance( $user_id );

		$this->assertSame( 'cortext-light', $appearance['lightPalette'] );
		$this->assertSame( 'custom-mine', $appearance['darkPalette'] );
		$this->assertStringContainsString( 'data-cortext-palette="custom-mine"', Themes::user_css( $user_id ) );
	}

	public function test_palette_css_serves_built_in_palettes_and_the_users_own(): void {
		$user_id = $this->create_user();
		update_user_meta( $user_id, Preferences::PALETTES_META_KEY, array( self::PALETTE ) );
		wp_set_current_user( $user_id );

		$request = new \WP_REST_Request( 'GET', '/cortext/v1/palette-css' );
		$request->set_query_params( array( 'ids' => array( 'nord-dark', 'custom-mine', 'gone' ) ) );
		$response = rest_do_request( $request );

		$this->assertSame( 200, $response->get_status() );
		$css = (array) $response->get_data()['css'];
		$this->assertSame( array( 'nord-dark', 'custom-mine' ), array_keys( $css ) );
		$this->assertStringContainsString( ':root[data-cortext-palette="custom-mine"]', $css['custom-mine'] );
	}

	public function test_palette_css_keeps_other_users_palettes_to_themselves(): void {
		$owner = $this->create_user();
		update_user_meta( $owner, Preferences::PALETTES_META_KEY, array( self::PALETTE ) );
		wp_set_current_user( $this->create_user() );

		$request = new \WP_REST_Request( 'GET', '/cortext/v1/palette-css' );
		$request->set_query_params( array( 'ids' => array( 'custom-mine' ) ) );

		$this->assertSame( array(), (array) rest_do_request( $request )->get_data()['css'] );
	}

	public function test_palette_css_needs_someone_who_edits(): void {
		$request = new \WP_REST_Request( 'GET', '/cortext/v1/palette-css' );
		$request->set_query_params( array( 'ids' => array( 'nord-dark' ) ) );

		$this->assertSame( 401, rest_do_request( $request )->get_status() );
	}

	public function test_users_save_their_palettes_over_rest(): void {
		wp_set_current_user( $this->create_user() );

		$request = new \WP_REST_Request( 'POST', '/wp/v2/users/me' );
		$request->set_body_params( array( 'meta' => array( Preferences::PALETTES_META_KEY => array( self::PALETTE ) ) ) );

		$this->assertSame( 200, rest_do_request( $request )->get_status() );
		$this->assertArrayHasKey( 'custom-mine', Themes::user_palettes( get_current_user_id() ) );
	}

	public function test_preview_returns_the_css_and_scheme_and_checks_colors(): void {
		wp_set_current_user( $this->create_user() );

		$request = new \WP_REST_Request( 'POST', '/cortext/v1/palette-preview' );
		$request->set_body_params( array( 'palette' => self::PALETTE ) );
		$response = rest_do_request( $request );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 'dark', $response->get_data()['scheme'] );
		$this->assertTrue( $response->get_data()['fits'] );
		$this->assertStringContainsString( '--cortext-sidebar-surface:#000000;', $response->get_data()['css'] );

		// A dark background for light mode doesn't fit.
		$light           = self::PALETTE;
		$light['scheme'] = 'light';
		$request         = new \WP_REST_Request( 'POST', '/cortext/v1/palette-preview' );
		$request->set_body_params( array( 'palette' => $light ) );
		$this->assertFalse( rest_do_request( $request )->get_data()['fits'] );

		$bad           = self::PALETTE;
		$bad['accent'] = 'url(x)';
		$request       = new \WP_REST_Request( 'POST', '/cortext/v1/palette-preview' );
		$request->set_body_params( array( 'palette' => $bad ) );
		$this->assertSame( 400, rest_do_request( $request )->get_status() );
	}

	private function create_user(): int {
		return (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'cortext_', false ),
				'user_pass'  => 'password',
				'role'       => 'editor',
			)
		);
	}
}
