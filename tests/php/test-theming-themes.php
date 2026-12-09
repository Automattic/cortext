<?php
/**
 * Tests for Cortext\Theming\Themes: palettes, styles and the user's picks.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Theming\Color;
use Cortext\Theming\Preferences;
use Cortext\Theming\Themes;
use WorDBless\BaseTestCase;

final class Test_Theming_Themes extends BaseTestCase {

	public function set_up(): void {
		parent::set_up();
		( new Preferences() )->register_meta();
	}

	public function tear_down(): void {
		unregister_meta_key( 'user', Preferences::META_KEY );
		unregister_meta_key( 'user', Preferences::PALETTES_META_KEY );
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_css_paints_the_default_palette_and_style_without_attributes(): void {
		$css = Themes::css();

		$this->assertStringContainsString( '}:root,:root[data-cortext-palette="cortext-light"]{--cortext-accent:#00798d;', $css );
		$this->assertStringContainsString( ':root,:root[data-cortext-style="cortext"]{--cortext-font-body:', $css );
	}

	public function test_each_palette_sets_its_own_color_scheme(): void {
		$css = implode( '', Themes::palettes_css( array( 'dracula-dark', 'dracula-light' ), 0 ) );

		$this->assertStringContainsString( ':root[data-cortext-palette="dracula-dark"]{color-scheme:dark}', $css );
		$this->assertStringContainsString( ':root[data-cortext-palette="dracula-light"]{color-scheme:light}', $css );
	}

	public function test_css_has_only_the_default_palette(): void {
		$css = Themes::css();

		$this->assertStringContainsString( 'data-cortext-palette="cortext-light"', $css );
		$this->assertStringNotContainsString( 'data-cortext-palette="cortext-dark"', $css );
		$this->assertStringNotContainsString( 'data-cortext-palette="nord-dark"', $css );
	}

	public function test_palettes_css_skips_the_default_and_palettes_that_dont_exist(): void {
		$css = Themes::palettes_css( array( 'cortext-light', 'nord-dark', 'gone', 'nord-dark' ), 0 );

		$this->assertSame( array( 'nord-dark' ), array_keys( $css ) );
		$this->assertStringStartsWith( ':root[data-cortext-palette="nord-dark"]{--cortext-accent:#88c0d0;', $css['nord-dark'] );
	}

	public function test_the_app_prints_the_palettes_a_user_shows(): void {
		$user_id = $this->create_user();
		update_user_meta(
			$user_id,
			Preferences::META_KEY,
			array(
				'lightPalette' => 'nord-light',
				'darkPalette'  => 'dracula-dark',
				'colorScheme'  => 'light',
			)
		);

		$this->assertSame( array( 'cortext-light', 'nord-light', 'dracula-dark' ), Themes::printed_palettes( $user_id ) );
		$css = Themes::user_css( $user_id );
		$this->assertStringContainsString( 'data-cortext-palette="nord-light"', $css );
		$this->assertStringContainsString( 'data-cortext-palette="dracula-dark"', $css );
		$this->assertStringNotContainsString( 'data-cortext-palette="nord-dark"]', $css );
		$this->assertSame( array( 'cortext-light', 'nord-light', 'dracula-dark' ), Themes::client_data( $user_id )['printedPalettes'] );
	}

	public function test_families_come_from_the_palette_files(): void {
		$files = glob( CORTEXT_PATH . 'palettes/*.json' );
		$names = array_column( Themes::families(), 'name' );

		$this->assertCount( count( $files ), $names, 'Every file holds a family that validates.' );
		$this->assertContains( 'Nord', $names );
		$this->assertSame( 'Nord', Themes::palettes()['nord-dark']['family'] );
	}

	public function test_other_plugins_add_families(): void {
		$add = static function ( array $families ): array {
			$families[] = array(
				'name'     => 'Sea',
				'palettes' => array(
					array(
						'slug'   => 'sea-day',
						'name'   => 'Sea Day',
						'colors' => self::colors( '#f4fbff', '#0b3a4a' ),
					),
					array(
						'slug'   => 'sea-night',
						'name'   => 'Sea Night',
						'colors' => self::colors( '#06202a', '#e6f6ff' ),
					),
				),
			);
			return $families;
		};
		add_filter( 'cortext_palette_families', $add );
		$palettes = Themes::palettes();
		remove_filter( 'cortext_palette_families', $add );

		// The scheme follows the surface, and the two sides pair up.
		$this->assertSame( 'light', $palettes['sea-day']['scheme'] );
		$this->assertSame( 'dark', $palettes['sea-night']['scheme'] );
		$this->assertSame( 'sea-night', $palettes['sea-day']['pair'] );
		$this->assertSame( 'Sea', $palettes['sea-night']['family'] );
	}

	/**
	 * A family palette with a missing or malformed color doesn't load.
	 *
	 * @dataProvider provide_broken_palettes
	 *
	 * @param array<string, mixed> $palette A palette that shouldn't load.
	 */
	public function test_palettes_that_dont_validate_are_left_out( array $palette ): void {
		$wrong = array();
		$catch = static function ( string $method ) use ( &$wrong ): void {
			$wrong[] = $method;
		};
		add_action( 'doing_it_wrong_run', $catch );
		add_filter( 'doing_it_wrong_trigger_error', '__return_false' );
		$add = static function ( array $families ) use ( $palette ): array {
			$families[] = array(
				'name'     => 'Broken',
				'palettes' => array( $palette ),
			);
			return $families;
		};
		add_filter( 'cortext_palette_families', $add );
		$families = Themes::families();
		remove_filter( 'cortext_palette_families', $add );
		remove_filter( 'doing_it_wrong_trigger_error', '__return_false' );
		remove_action( 'doing_it_wrong_run', $catch );

		$this->assertNotContains( 'Broken', array_column( $families, 'name' ) );
		$this->assertContains( Themes::class . '::sanitize_family', $wrong );
	}

	/**
	 * Family palettes that are each wrong in one way.
	 *
	 * @return array<string, array{0: array<string, mixed>}>
	 */
	public static function provide_broken_palettes(): array {
		$good = array(
			'slug'   => 'broken',
			'name'   => 'Broken',
			'colors' => self::colors( '#ffffff', '#111111' ),
		);
		return array(
			'css in a color'           => array( array_replace_recursive( $good, array( 'colors' => array( 'line' => 'red;}body{display:none' ) ) ) ),
			'rgba where hex is needed' => array( array_replace_recursive( $good, array( 'colors' => array( 'surface' => 'rgba(0, 0, 0, 0.5)' ) ) ) ),
			'a color missing'          => array( array_replace( $good, array( 'colors' => array_slice( $good['colors'], 1 ) ) ) ),
			'an uppercase slug'        => array( array_replace( $good, array( 'slug' => 'Broken' ) ) ),
			'a slug for own palettes'  => array( array_replace( $good, array( 'slug' => 'custom-broken' ) ) ),
			'a slug already taken'     => array( array_replace( $good, array( 'slug' => 'nord-dark' ) ) ),
			'a bad sidebar color'      => array( $good + array( 'sidebarColors' => array( 'surface' => '#000' ) ) ),
			'half a primary pair'      => array( array_replace_recursive( $good, array( 'colors' => array( 'primary' => '#55e6ff' ) ) ) ),
			'an rgba primary'          => array(
				array_replace_recursive(
					$good,
					array(
						'colors' => array(
							'primary'    => 'rgba(0, 0, 0, 0.5)',
							'on-primary' => '#ffffff',
						),
					)
				),
			),
			'an rgba danger'           => array( array_replace_recursive( $good, array( 'colors' => array( 'danger' => 'rgba(204, 24, 24, 0.9)' ) ) ) ),
		);
	}

	/**
	 * Eight colors for a palette on a surface, with an ink.
	 *
	 * @param string $surface Surface color.
	 * @param string $ink     Ink color.
	 * @return array<string, string>
	 */
	private static function colors( string $surface, string $ink ): array {
		return array(
			'surface'   => $surface,
			'sidebar'   => $surface,
			'strong'    => $ink,
			'text'      => $ink,
			'muted'     => $ink,
			'line'      => 'rgba(0, 0, 0, 0.1)',
			'accent'    => '#2271b1',
			'on-accent' => '#ffffff',
		);
	}

	public function test_every_palette_is_for_one_scheme_and_its_pair_for_the_other(): void {
		$palettes = Themes::palettes();

		foreach ( $palettes as $id => $palette ) {
			$this->assertContains( $palette['scheme'], array( 'light', 'dark' ), $id );
			$this->assertSame( 'light' === $palette['scheme'], Color::is_light( $palette['tokens']['canvas-surface'] ), "$id is filed under the wrong scheme." );
			$pair = $palettes[ $palette['pair'] ] ?? null;
			$this->assertNotNull( $pair, "$id names a pair that doesn't exist." );
			$this->assertNotSame( $palette['scheme'], $pair['scheme'], "$id pairs with a palette of its own scheme." );
			$this->assertSame( $id, $pair['pair'], "$id and its pair don't point at each other." );
			$this->assertSame( $palette['family'], $pair['family'], "$id and its pair name different families." );
		}
	}

	public function test_every_palette_sets_every_token_the_default_sets(): void {
		$palettes = Themes::palettes();
		$expected = array_keys( $palettes[ Themes::DEFAULT_LIGHT ]['tokens'] );

		foreach ( $palettes as $id => $palette ) {
			$keys = array_keys( $palette['tokens'] );
			$this->assertSame( array(), array_values( array_diff( $expected, $keys ) ), "$id misses tokens." );
			// Only the components accent is optional; Cortext's palettes skip it.
			$this->assertSame( array(), array_values( array_diff( $keys, $expected, array( 'components-accent' ) ) ), "$id adds unknown tokens." );
		}
	}

	public function test_palettes_carry_colors_and_styles_carry_fonts(): void {
		foreach ( Themes::palettes() as $id => $palette ) {
			$this->assertArrayNotHasKey( 'font-body', $palette['tokens'], $id );
		}
		foreach ( Themes::styles() as $id => $style ) {
			$this->assertSame( array( 'font-body', 'font-display', 'heading-weight' ), array_keys( $style['tokens'] ), $id );
		}
	}

	public function test_every_palette_reads_well(): void {
		$failures = array();
		foreach ( Themes::palettes() as $id => $palette ) {
			$tokens  = $palette['tokens'];
			$sidebar = $palette['sidebar'] ?? $tokens;
			$pairs   = array(
				'text'            => array( $tokens['text'], $tokens['canvas-surface'], 4.5 ),
				'muted'           => array( $tokens['text-muted'], $tokens['canvas-surface'], 4.5 ),
				'accent'          => array( $tokens['accent'], $tokens['canvas-surface'], 3.0 ),
				'on-accent'       => array( $tokens['accent-contrast'], $tokens['accent'], 4.5 ),
				'on-primary'      => array( $tokens['button-primary-text'], $tokens['button-primary-surface'], 4.5 ),
				'sidebar'         => array( $sidebar['text-muted'], $sidebar['sidebar-surface'], 4.5 ),
				'danger'          => array( $tokens['danger'], $tokens['canvas-surface'], 4.5 ),
				'danger on hover' => array( $tokens['danger-strong'], $tokens['canvas-surface'], 4.5 ),
				'sidebar danger'  => array( $sidebar['danger'] ?? $tokens['danger'], $sidebar['sidebar-surface'], 4.5 ),
			);
			foreach ( $pairs as $name => list( $ink, $ground, $minimum ) ) {
				if ( Color::contrast( $ink, $ground ) < $minimum ) {
					$failures[] = "$id $name";
				}
			}
		}

		$this->assertSame( array(), $failures );
	}

	public function test_derived_grays_mix_the_ink_into_the_surface(): void {
		$tokens = Themes::palettes()['nord-light']['tokens'];

		// 6% of #2e3440 into #eceff4.
		$this->assertSame( '#e1e4e9', $tokens['gray-100'] );
		// The accent at 14%, half again as strong on hover.
		$this->assertSame( 'rgba(85, 120, 163, 0.21)', $tokens['state-selected-hover'] );
	}

	public function test_only_palettes_with_their_own_sidebar_restyle_it(): void {
		$css = implode( '', Themes::palettes_css( array( 'wordpress-light', 'nord-light' ), 0 ) );

		// WordPress's sidebar is dark on a light palette, like the dashboard's menu.
		$this->assertMatchesRegularExpression( '/:root\[data-cortext-palette="wordpress-light"\] :is\(\.cortext-sidebar,\.cortext-topbar\)\{color-scheme:dark;--cortext-sidebar-surface:#1e1e1e;/', $css );
		$this->assertStringNotContainsString( ':root[data-cortext-palette="nord-light"] :is(', $css );
		// Its swatches show the dark sidebar.
		$palettes = array_column( Themes::client_data( 0 )['palettes'], null, 'id' );
		$this->assertSame( '#1e1e1e', $palettes['wordpress-light']['swatches'][1] );
		// And the light ink drawn on it.
		$this->assertSame( '#ffffff', $palettes['wordpress-light']['swatches'][4] );
	}

	public function test_every_look_names_a_family_an_interface_and_a_style(): void {
		$palettes   = Themes::palettes();
		$interfaces = Themes::interfaces();
		$styles     = Themes::styles();

		foreach ( Themes::looks() as $id => $look ) {
			$light = $palettes[ $look['palettes']['light'] ] ?? null;
			$this->assertNotNull( $light, "$id: no light palette." );
			$this->assertSame( $look['palettes']['dark'], $light['pair'], "$id: its palettes aren't a family." );
			$this->assertArrayHasKey( $look['interface'], $interfaces, $id );
			$this->assertArrayHasKey( $look['style'], $styles, $id );
		}
	}

	public function test_client_data_has_what_the_selector_draws(): void {
		$data     = Themes::client_data( 0 );
		$palettes = array_column( $data['palettes'], null, 'id' );

		$this->assertSame( array( 'cortext', 'wordpress', 'margin', 'doodle', 'console', 'gazette' ), array_column( $data['looks'], 'id' ) );
		$this->assertSame( 'classic', $palettes['catppuccin-light']['group'] );
		$this->assertSame( 'Latte', $palettes['catppuccin-light']['official'] );
		$this->assertSame( 'cortext', $palettes['margin-dark']['group'] );
		$this->assertSame( '2px', array_column( $data['interfaces'], null, 'id' )['doodle']['tokens']['shell-border-width'] );
	}

	public function test_each_person_writes_in_their_own_document_style(): void {
		update_option( \Cortext\Theming\SiteAppearance::STYLE_OPTION, 'editorial' );
		$user_id = $this->create_user();

		// Until they pick one, the one readers see.
		$this->assertSame( 'editorial', Themes::user_appearance( $user_id )['style'] );

		update_user_meta( $user_id, Preferences::META_KEY, array( 'style' => 'gazette' ) );
		$this->assertSame( 'gazette', Themes::user_appearance( $user_id )['style'] );

		update_user_meta( $user_id, Preferences::META_KEY, array( 'style' => 'gone' ) );
		$this->assertSame( 'editorial', Themes::user_appearance( $user_id )['style'] );
		delete_option( \Cortext\Theming\SiteAppearance::STYLE_OPTION );
	}

		public function test_every_interface_style_sets_every_token(): void {
		$interfaces = Themes::interfaces();
		$expected   = array_keys( $interfaces[ Themes::DEFAULT_INTERFACE ]['tokens'] );

		foreach ( $interfaces as $id => $interface ) {
			$this->assertSame( $expected, array_keys( $interface['tokens'] ), $id );
		}
	}

	public function test_a_palette_may_name_its_selection_and_primary_buttons(): void {
		$light = Themes::palettes()['cortext-light']['tokens'];
		$nord  = Themes::palettes()['nord-light']['tokens'];

		$this->assertSame( 'rgba(0, 152, 175, 0.12)', $light['state-selected'] );
		$this->assertSame( '#55e6ff', $light['button-primary-surface'] );
		$this->assertSame( '#0a1530', $light['button-primary-text'] );
		// Without a primary pair, primary buttons take the accent.
		$this->assertSame( $nord['accent'], $nord['button-primary-surface'] );
		$this->assertSame( $nord['accent-contrast'], $nord['button-primary-text'] );
	}

	public function test_interface_styles_set_the_shell_and_default_without_attributes(): void {
		$css = Themes::css();

		$this->assertStringContainsString( ':root,:root[data-cortext-interface="cortext"],:root[data-cortext-interface="cortext"] :is(.cortext-sidebar,.cortext-topbar){--cortext-shell-font-family:', $css );
		// A choice becomes what it draws.
		$this->assertMatchesRegularExpression( '/:root\[data-cortext-interface="compact"\][^{]*\{[^}]*--cortext-row-selected-shadow:inset 3px 0 0 var\(--cortext-accent\);/', $css );
		$this->assertStringNotContainsString( '--cortext-selected-style:', $css );
		$this->assertMatchesRegularExpression( '/:root\[data-cortext-interface="rounded"\][^{]*\{[^}]*--cortext-shell-radius:10px;/', $css );
		// A toggle that's on is filled, or tinted with a ring in the accent.
		$this->assertMatchesRegularExpression( '/:root\[data-cortext-interface="console"\][^{]*\{[^}]*--cortext-toggle-text:var\(--cortext-on-strong\);/', $css );
		$this->assertMatchesRegularExpression( '/:root\[data-cortext-interface="cortext"\][^{]*\{[^}]*--cortext-toggle-ring:inset 0 0 0 1\.5px var\(--cortext-accent\);/', $css );
		// Only WordPress labels its controls in capitals.
		$this->assertMatchesRegularExpression( '/:root\[data-cortext-interface="wordpress"\][^{]*\{[^}]*--cortext-control-label-transform:uppercase;/', $css );
		$this->assertMatchesRegularExpression( '/:root\[data-cortext-interface="doodle"\][^{]*\{[^}]*--cortext-control-label-transform:none;/', $css );

		$interfaces = array_column( Themes::client_data( 0 )['interfaces'], null, 'id' );
		$this->assertSame( 'pronounced', $interfaces['rounded']['corners'] );
	}

	public function test_bundled_fonts_are_declared(): void {
		$css = Themes::css();

		$this->assertStringContainsString( '@font-face{font-family:"Inter Tight";font-style:normal;font-weight:100 900;', $css );
		$this->assertStringContainsString( 'assets/fonts/newsreader-latin-wght-italic.woff2', $css );
		$this->assertStringContainsString( '@font-face{font-family:"Virgil";font-style:normal;font-weight:400;', $css );
		$this->assertStringContainsString( '@font-face{font-family:"mononoki";font-style:normal;font-weight:700;', $css );
	}

	public function test_visitor_css_shows_the_dark_palette_behind_the_readers_preference(): void {
		$css = Themes::visitor_css( 'editorial', 'solarized-light', 'solarized-dark' );

		$this->assertStringStartsWith( ':root{color-scheme:light;--cortext-accent:#268bd2;', $css );
		$this->assertStringContainsString( '--cortext-font-display:Newsreader', $css );
		$this->assertMatchesRegularExpression( '/@media \(prefers-color-scheme: dark\)\{:root\{color-scheme:dark;[^}]*--cortext-canvas-surface:#002b36;[^}]*--wpds-color-background-surface-neutral-strong:var\(--cortext-canvas-surface\);/', $css );
	}

	public function test_client_data_lists_palettes_with_scheme_pair_and_swatches(): void {
		$data     = Themes::client_data( 0 );
		$palettes = array_column( $data['palettes'], null, 'id' );

		$this->assertSame( 'dark', $palettes['dracula-dark']['scheme'] );
		$this->assertSame( 'dracula-light', $palettes['dracula-dark']['pair'] );
		// Short hex is written out, since swatches seed new palettes.
		$this->assertSame( '#ffffff', $palettes['cortext-light']['swatches'][0] );
		$this->assertSame( array( 'cortext', 'editorial', 'margin', 'doodle', 'console', 'gazette' ), array_column( $data['styles'], 'id' ) );
	}

	public function test_user_appearance_defaults_when_nothing_is_stored(): void {
		$this->assertSame(
			array(
				'lightPalette' => 'cortext-light',
				'darkPalette'  => 'cortext-dark',
				'interface'    => 'cortext',
				'style'        => 'cortext',
				'colorScheme'  => 'auto',
				'stored'       => false,
			),
			Themes::user_appearance( $this->create_user() )
		);
	}

	public function test_user_appearance_drops_palettes_for_the_wrong_scheme_or_gone(): void {
		$user_id = $this->create_user();
		update_user_meta(
			$user_id,
			Preferences::META_KEY,
			array(
				'lightPalette' => 'dracula-dark',
				'darkPalette'  => 'gone',
				'colorScheme'  => 'sepia',
			)
		);

		$appearance = Themes::user_appearance( $user_id );

		$this->assertSame( 'cortext-light', $appearance['lightPalette'] );
		$this->assertSame( 'cortext-dark', $appearance['darkPalette'] );
		$this->assertSame( 'auto', $appearance['colorScheme'] );
	}

	public function test_users_save_their_picks_over_rest(): void {
		$user_id = $this->create_user();
		wp_set_current_user( $user_id );

		$request = new \WP_REST_Request( 'POST', '/wp/v2/users/me' );
		$request->set_body_params(
			array(
				'meta' => array(
					Preferences::META_KEY => array(
						'lightPalette' => 'solarized-light',
						'darkPalette'  => 'dracula-dark',
						'colorScheme'  => 'dark',
					),
				),
			)
		);

		$this->assertSame( 200, rest_do_request( $request )->get_status() );
		$this->assertSame( 'dracula-dark', Themes::user_appearance( $user_id )['darkPalette'] );
	}

	public function test_rest_rejects_unknown_schemes(): void {
		wp_set_current_user( $this->create_user() );

		$request = new \WP_REST_Request( 'POST', '/wp/v2/users/me' );
		$request->set_body_params(
			array(
				'meta' => array(
					Preferences::META_KEY => array(
						'lightPalette' => 'cortext-light',
						'darkPalette'  => 'cortext-dark',
						'colorScheme'  => 'sepia',
					),
				),
			)
		);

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
