<?php
/**
 * Tests for Cortext\Theming\Themes: palettes, styles and the user's picks.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\PostType\Document;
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

		$this->assertStringContainsString( '}:root,:root[data-cortext-palette="cortext-light"]{--cortext-accent:#0371e0;', $css );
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
			'css in a color'                         => array( array_replace_recursive( $good, array( 'colors' => array( 'line' => 'red;}body{display:none' ) ) ) ),
			'rgba where hex is needed'               => array( array_replace_recursive( $good, array( 'colors' => array( 'surface' => 'rgba(0, 0, 0, 0.5)' ) ) ) ),
			'a color missing'                        => array( array_replace( $good, array( 'colors' => array_slice( $good['colors'], 1 ) ) ) ),
			'an uppercase slug'                      => array( array_replace( $good, array( 'slug' => 'Broken' ) ) ),
			'a slug for own palettes'                => array( array_replace( $good, array( 'slug' => 'custom-broken' ) ) ),
			'a slug already taken'                   => array( array_replace( $good, array( 'slug' => 'nord-dark' ) ) ),
			'a bad sidebar color'                    => array( $good + array( 'sidebarColors' => array( 'surface' => '#000' ) ) ),
			'half a primary pair'                    => array( array_replace_recursive( $good, array( 'colors' => array( 'primary' => '#55e6ff' ) ) ) ),
			'an rgba primary'                        => array(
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
			'an rgba danger'                         => array( array_replace_recursive( $good, array( 'colors' => array( 'danger' => 'rgba(204, 24, 24, 0.9)' ) ) ) ),
			'an accent missing a color'              => array( $good + array( 'accents' => array( 'teal' => array( 'accent' => '#0a8282' ) ) ) ),
			'an accent with a bad name'              => array(
				$good + array(
					'accents' => array(
						'Teal' => array(
							'accent'    => '#0a8282',
							'on-accent' => '#ffffff',
						),
					),
				),
			),
			'five hues'                              => array( $good + array( 'spectrum' => array( '#ec5a7f', '#c37f00', '#09a079', '#0099c0', '#6686f7' ) ) ),
			'a version with no label'                => array( $good + array( 'versions' => array( 'deep' => array( 'colors' => array( 'surface' => '#000000' ) ) ) ) ),
			'an accent and a version sharing a name' => array(
				$good + array(
					'accents'  => array(
						'deep' => array(
							'accent'    => '#0a8282',
							'on-accent' => '#ffffff',
						),
					),
					'versions' => array(
						'deep' => array(
							'label'  => 'Deep',
							'colors' => array( 'surface' => '#000000' ),
						),
					),
				),
			),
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
			$this->assertSame( array(), array_values( array_diff( $keys, $expected ) ), "$id adds unknown tokens." );
		}
	}

	public function test_palettes_carry_colors_and_styles_carry_fonts(): void {
		foreach ( Themes::palettes() as $id => $palette ) {
			$this->assertArrayNotHasKey( 'font-body', $palette['tokens'], $id );
		}
		$expected = array_keys( Themes::styles()[ Themes::DEFAULT_STYLE ]['tokens'] );
		foreach ( Themes::styles() as $id => $style ) {
			$this->assertSame( $expected, array_keys( $style['tokens'] ), $id );
			$this->assertArrayNotHasKey( 'accent', $style['tokens'], $id );
		}
	}

	public function test_every_palette_reads_well(): void {
		$this->assertSame( array(), self::contrast_failures( Themes::palettes() ) );
	}

	public function test_every_accent_and_version_reads_well(): void {
		$variants = array();
		foreach ( Themes::palettes() as $id => $palette ) {
			$accents  = array_merge( array( '' ), array_keys( $palette['accents'] ?? array() ) );
			$versions = array_merge( array( '' ), array_keys( $palette['versions'] ?? array() ) );
			foreach ( $accents as $accent ) {
				foreach ( $versions as $version ) {
					$variant              = implode( Themes::VARIANT_SEPARATOR, array_filter( array( $id, $accent, $version ) ) );
					$variants[ $variant ] = Themes::palette( $variant );
				}
			}
		}

		$this->assertGreaterThan( 100, count( $variants ) );
		$this->assertNotContains( null, $variants );
		$this->assertSame( array(), self::contrast_failures( $variants ) );
	}

	public function test_every_palette_colors_collections(): void {
		$cortext = Themes::palettes()['cortext-light']['tokens'];
		$nord    = Themes::palettes()['nord-light']['tokens'];

		// A palette's own hues.
		$this->assertSame( '#ec5a7f', $cortext['collection-0'] );
		$this->assertSame( '#a078e9', $cortext['collection-5'] );
		// Without them, its chips' text: pink first, green and blue mixed
		// for cyan.
		$this->assertSame( $nord['option-pink-fg'], $nord['collection-0'] );
		$this->assertSame( Color::mix( $nord['option-green-fg'], $nord['option-blue-fg'], 50 ), $nord['collection-3'] );
		// Every palette has all six, each a color that stands out from the
		// document's surface, as a collection's chips need.
		foreach ( Themes::palettes() as $id => $palette ) {
			for ( $index = 0; $index < Document::COLLECTION_COLORS; $index++ ) {
				$hue = $palette['tokens'][ 'collection-' . $index ] ?? '';
				$this->assertMatchesRegularExpression( '/^#[0-9a-f]{6}$/i', $hue, "$id, hue $index" );
				$this->assertGreaterThanOrEqual( 3, Color::contrast( $hue, $palette['tokens']['canvas-surface'] ), "$id, hue $index" );
			}
		}
		// A variant keeps its palette's hues.
		$this->assertSame( '#ec5a7f', Themes::palette( 'cortext-light--teal' )['tokens']['collection-0'] );
	}

	public function test_a_variant_repaints_the_accent_and_the_version(): void {
		$teal = Themes::palette( 'cortext-dark--teal' )['tokens'];
		$deep = Themes::palette( 'cortext-dark--teal--deep' )['tokens'];

		$this->assertSame( '#04a3a3', $teal['accent'] );
		$this->assertSame( '#272a31', $teal['canvas-surface'] );
		$this->assertSame( '#04a3a3', $deep['accent'] );
		$this->assertSame( '#131416', $deep['canvas-surface'] );
		// A version that repaints the accent, then the accent picked over it.
		$this->assertSame( '#ca9ee6', Themes::palette( 'catppuccin-dark--frappe' )['tokens']['accent'] );
		$this->assertNotSame( '#ca9ee6', Themes::palette( 'catppuccin-dark--pink--frappe' )['tokens']['accent'] );
		// Cortext light's Gray repaints the accent and the button too.
		$gray = Themes::palette( 'cortext-light--gray' )['tokens'];
		$this->assertSame( '#2f3e5c', $gray['accent'] );
		$this->assertSame( '#2f3e5c', $gray['button-primary-surface'] );
		$this->assertSame( '#f6f6f4', $gray['sidebar-surface'] );
		// Out of order, unknown, or another palette's.
		$this->assertNull( Themes::palette( 'cortext-dark--deep--teal' ) );
		$this->assertNull( Themes::palette( 'cortext-dark--magenta' ) );
		$this->assertNull( Themes::palette( 'ink-dark--teal' ) );
		$this->assertNull( Themes::palette( 'cortext-dark--teal--deep--black' ) );
	}

	public function test_doodle_offers_its_handwriting_on_titles_only(): void {
		$titles = Themes::styles()['doodle--titles'];

		$this->assertSame( 'doodle', $titles['base'] );
		// Hand-lettered titles, plain text.
		$this->assertStringStartsWith( 'Virgil', $titles['tokens']['font-display'] );
		$this->assertStringStartsWith( '"Inter Tight"', $titles['tokens']['font-body'] );
		$this->assertStringContainsString( ':root[data-cortext-style="doodle--titles"]', Themes::css() );
	}

	public function test_versions_say_what_they_change(): void {
		$palettes = array_column( Themes::client_data( get_current_user_id() )['palettes'], null, 'id' );

		$this->assertSame( 'background', $palettes['cortext-dark']['versionsKind'] );
		$this->assertArrayNotHasKey( 'versionsDefault', $palettes['cortext-dark'] );
		$this->assertSame( 'flavor', $palettes['catppuccin-dark']['versionsKind'] );
		$this->assertSame( 'Mocha', $palettes['catppuccin-dark']['versionsDefault'] );
		// A side without versions says nothing about them.
		$this->assertArrayNotHasKey( 'versionsKind', $palettes['catppuccin-light'] );
	}

	public function test_variants_print_and_save_like_palettes(): void {
		$css = Themes::palettes_css( array( 'cortext-dark--teal--deep', 'cortext-dark--nope' ), 0 );

		$this->assertSame( array( 'cortext-dark--teal--deep' ), array_keys( $css ) );
		$this->assertStringStartsWith( ':root[data-cortext-palette="cortext-dark--teal--deep"]{', $css['cortext-dark--teal--deep'] );

		$user_id = $this->create_user();
		update_user_meta(
			$user_id,
			Preferences::META_KEY,
			array(
				'darkPalette'  => 'cortext-dark--teal--deep',
				'lightPalette' => 'cortext-dark--teal',
			)
		);
		$appearance = Themes::user_appearance( $user_id );
		$this->assertSame( 'cortext-dark--teal--deep', $appearance['darkPalette'] );
		// A dark variant can't be the light palette.
		$this->assertSame( Themes::DEFAULT_LIGHT, $appearance['lightPalette'] );
	}

	/**
	 * The pairs each palette must read at, as "<id> <pair>" for each that
	 * falls short.
	 *
	 * @param array<string, array<string, mixed>> $palettes Palettes by id.
	 * @return array<string>
	 */
	private static function contrast_failures( array $palettes ): array {
		$failures = array();
		foreach ( $palettes as $id => $palette ) {
			$tokens  = $palette['tokens'];
			$sidebar = $palette['sidebar'] ?? $tokens;
			$pairs   = array(
				'text'            => array( $tokens['text'], $tokens['canvas-surface'], 4.5 ),
				'muted'           => array( $tokens['text-muted'], $tokens['canvas-surface'], 4.5 ),
				// Grays the interface sets text and control outlines in.
				'gray-700'        => array( $tokens['gray-700'], $tokens['canvas-surface'], 4.5 ),
				'gray-600'        => array( $tokens['gray-600'], $tokens['canvas-surface'], 3.0 ),
				'accent'          => array( $tokens['accent'], $tokens['canvas-surface'], 3.0 ),
				// The accent where it's text, as links, and text selected.
				'accent text'     => array( $tokens['accent-text'], $tokens['canvas-surface'], 4.5 ),
				'selected text'   => array( $tokens['text-strong'], Color::over( $tokens['text-selection'], $tokens['canvas-surface'] ), 4.5 ),
				'code in accent'  => array( $tokens['code-accent-text'], Color::over( Color::rgba( $tokens['accent'], 0.12 ), $tokens['canvas-surface'] ), 4.5 ),
				'on-accent'       => array( $tokens['accent-contrast'], $tokens['accent'], 4.5 ),
				'on-primary'      => array( $tokens['button-primary-text'], $tokens['button-primary-surface'], 4.5 ),
				'sidebar'         => array( $sidebar['text-muted'], $sidebar['sidebar-surface'], 4.5 ),
				'danger'          => array( $tokens['danger'], $tokens['canvas-surface'], 4.5 ),
				'danger on hover' => array( $tokens['danger-strong'], $tokens['canvas-surface'], 4.5 ),
				'sidebar danger'  => array( $sidebar['danger'] ?? $tokens['danger'], $sidebar['sidebar-surface'], 4.5 ),
			);
			// Each collection hue, where the palette has them, at 3:1 on the
			// surface its chips and band sit on. The sidebar shows none.
			for ( $index = 0; 'initial' !== ( $tokens[ 'collection-' . $index ] ?? 'initial' ); $index++ ) {
				$pairs[ "hue $index" ] = array( $tokens[ 'collection-' . $index ], $tokens['canvas-surface'], 3.0 );
			}
			foreach ( $pairs as $name => list( $ink, $ground, $minimum ) ) {
				if ( Color::contrast( $ink, $ground ) < $minimum ) {
					$failures[] = "$id $name";
				}
			}
		}
		return $failures;
	}

	public function test_derived_grays_mix_the_ink_into_the_surface(): void {
		$tokens = Themes::palettes()['nord-light']['tokens'];

		// 6% of #2e3440 into #eceff4.
		$this->assertSame( '#e1e4e9', $tokens['gray-100'] );
		// The accent at 14%, half again as strong on hover.
		$this->assertSame( 'rgba(85, 120, 163, 0.21)', $tokens['state-selected-hover'] );
	}

	public function test_popovers_outline_in_a_lighter_gray_in_dark_schemes(): void {
		$light = Themes::palettes()['cortext-light']['tokens'];
		$dark  = Themes::palettes()['cortext-dark']['tokens'];

		$this->assertSame( $light['chrome-border'], $light['popover-border'] );
		$this->assertSame( $dark['gray-600'], $dark['popover-border'] );
	}

	public function test_only_palettes_with_their_own_sidebar_restyle_it(): void {
		$css = implode( '', Themes::palettes_css( array( 'wordpress-light', 'nord-light' ), 0 ) );

		// WordPress's sidebar is dark on a light palette, like the Site Editor's.
		$this->assertMatchesRegularExpression( '/:root\[data-cortext-palette="wordpress-light"\] :is\(\.cortext-sidebar,\.cortext-topbar\)\{color-scheme:dark;--cortext-sidebar-surface:#1e1e1e;/', $css );
		$this->assertStringNotContainsString( ':root[data-cortext-palette="nord-light"] :is(', $css );
		// Its swatches show the dark sidebar.
		$palettes = array_column( Themes::client_data( 0 )['palettes'], null, 'id' );
		$this->assertSame( '#1e1e1e', $palettes['wordpress-light']['swatches'][1] );
		// And the light ink drawn on it.
		$this->assertSame( '#f0f0f0', $palettes['wordpress-light']['swatches'][4] );
	}

	public function test_the_mark_draws_its_lines_in_the_accent_only_where_it_reads(): void {
		// WordPress's blue and purple fall under 3:1 on its dark sidebar, so
		// the mark there takes the sidebar's ink; on the white app they read.
		foreach ( array( 'wordpress-light', 'wordpress-light--ectoplasm' ) as $id ) {
			$palette = Themes::palette( $id );
			$this->assertSame( '#f0f0f0', $palette['sidebar']['brand-mark-lines'], $id );
			$this->assertSame( $palette['tokens']['accent'], $palette['tokens']['brand-mark-lines'], $id );
		}
		// Midnight's red reads on it.
		$this->assertSame( '#d34037', Themes::palette( 'wordpress-light--midnight' )['sidebar']['brand-mark-lines'] );
		// Without a sidebar of its own, the accent has to read on both.
		$nord = Themes::palette( 'nord-light' )['tokens'];
		$this->assertSame( $nord['accent'], $nord['brand-mark-lines'] );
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

		// Until they pick one, Cortext's, whatever readers see.
		$this->assertSame( 'cortext', Themes::user_appearance( $user_id )['style'] );

		update_user_meta( $user_id, Preferences::META_KEY, array( 'style' => 'gazette' ) );
		$this->assertSame( 'gazette', Themes::user_appearance( $user_id )['style'] );

		update_user_meta( $user_id, Preferences::META_KEY, array( 'style' => 'gone' ) );
		$this->assertSame( 'cortext', Themes::user_appearance( $user_id )['style'] );
		delete_option( \Cortext\Theming\SiteAppearance::STYLE_OPTION );
	}

	public function test_styles_that_link_in_the_accent_draw_details_in_it(): void {
		$css = Themes::css();

		// One rule per detail, scoped to the two styles and no other.
		$details = array(
			':not(pre)>code:not(.dataviews-wrapper *)' => '{background:color-mix(in srgb,var(--cortext-accent) 12%,transparent);color:var(--cortext-code-accent-text)}',
			':is(ul,ol).wp-block-list>li::marker'      => '{color:var(--cortext-accent-text)}',
		);
		foreach ( $details as $selector => $declarations ) {
			$rule = ':root[data-cortext-style="cortext"] .editor-styles-wrapper ' . $selector . ',:root[data-cortext-style="console"] .editor-styles-wrapper ' . $selector . $declarations;
			$this->assertStringContainsString( $rule, $css );
		}
		$this->assertStringContainsString( '.wp-block-separator:not([class*="is-style-"]){border-top-color:var(--cortext-accent)}', $css );
		$this->assertDoesNotMatchRegularExpression( '/data-cortext-style="gazette"\] \.editor-styles-wrapper [^{]*\{[^}]*cortext-code-accent-text/', $css );
		// Published pages in a style that draws them.
		$this->assertStringContainsString( '.cortext-public-page__body :is(ul,ol).wp-block-list>li::marker{color:var(--cortext-accent-text)}', Themes::visitor_css( 'console', 'console-light', 'console-dark' ) );
	}

	public function test_the_accent_as_text_reads_where_the_accent_alone_falls_short(): void {
		$solarized = Themes::palettes()['solarized-light']['tokens'];
		$cortext   = Themes::palettes()['cortext-light']['tokens'];

		// Solarized's blue reads at 3.4:1, so its links take some of the ink.
		$this->assertNotSame( $solarized['accent'], $solarized['accent-text'] );
		$this->assertGreaterThanOrEqual( 4.5, Color::contrast( $solarized['accent-text'], $solarized['canvas-surface'] ) );
		// Cortext's already reads and stays as it is.
		$this->assertSame( $cortext['accent'], $cortext['accent-text'] );
	}

	public function test_document_styles_draw_blocks_their_own_way(): void {
		$css = Themes::css();

		// Choices become rules, shared by the styles that make them.
		$this->assertStringContainsString( ':root[data-cortext-style="gazette--classic"] .editor-styles-wrapper .wp-block-separator:not([class*="is-style-"])::before{content:"\\2042"', $css );
		$this->assertMatchesRegularExpression( '/:root\[data-cortext-style="console"\] \.editor-styles-wrapper \.wp-block-quote:not\(\[class\*="is-style-"\]\)::before\{content:">"/', $css );
		// A style variation the author picked keeps its look.
		$this->assertStringContainsString( '.wp-block-quote.is-style-plain{', $css );
		// Values become tokens, choices don't.
		$this->assertStringContainsString( '--cortext-h1-size:2.8em;', $css );
		$this->assertStringNotContainsString( '--cortext-quote-style:', $css );
		// Collection views in the canvas keep their own tables and links.
		$this->assertStringNotContainsString( '.editor-styles-wrapper :is(th,td){', $css );
		$this->assertStringContainsString( ':not(.dataviews-wrapper *){text-decoration:underline', $css );
		// Chips and row titles in published collection views draw their own.
		$this->assertStringContainsString( '.cortext-relation-ref,.cortext-public-row-link,.cortext-url-link)):not(.dataviews-wrapper *)', $css );
	}

	public function test_table_cells_keep_the_alignment_of_their_column_or_table(): void {
		foreach ( array( Themes::css(), Themes::visitor_css( 'cortext', 'cortext-light', 'cortext-dark' ) ) as $css ) {
			preg_match_all( '/([^{}]*\.wp-block-table :is\(th,td\)[^{}]*)\{[^}]*text-align:([^;}]*)/', $css, $rules );
			$this->assertNotEmpty( $rules[1] );
			foreach ( $rules[1] as $selectors ) {
				$this->assertStringContainsString( ':is(th,td):not([class*="has-text-align-"])', $selectors );
			}
			$this->assertSame( array( 'inherit' ), array_unique( $rules[2] ), 'Cells without one follow the table.' );
		}
	}

	public function test_labels_in_collections_take_the_styles_label_font(): void {
		$css = Themes::css();

		$this->assertMatchesRegularExpression( '/:root\[data-cortext-style="doodle"\][^{]*\{[^}]*--cortext-label-font-family:var\(--cortext-font-display\);/', $css );
		$this->assertMatchesRegularExpression( '/:root\[data-cortext-style="gazette"\][^{]*\{[^}]*--cortext-label-font-family:var\(--cortext-font-body\);/', $css );
		$this->assertStringNotContainsString( '--cortext-label-font:', $css );
	}

	public function test_the_wordpress_look_writes_like_ipsum(): void {
		$look = Themes::looks()['wordpress'];
		$this->assertSame( $look['interface'], $look['style'] );

		$css    = Themes::css();
		$quote  = ':root[data-cortext-style="wordpress"] .editor-styles-wrapper .wp-block-quote:not([class*="is-style-"])';
		$bullet = ':root[data-cortext-style="wordpress"] .editor-styles-wrapper ul.wp-block-list>li::marker';
		$this->assertStringContainsString( $quote . '{padding:1.5em 1em;border-radius:5px;', $css );
		$this->assertStringContainsString( $quote . '::before{content:"\\275D"/"";', $css );
		$this->assertStringContainsString( $bullet . '{font-family:Manrope,', $css );
		$this->assertStringContainsString( '@font-face{font-family:"Manrope";', $css );
	}

	public function test_doodle_draws_wavy_links_and_rules(): void {
		$doodle = Themes::styles()['doodle']['tokens'];
		$this->assertStringStartsWith( 'Virgil', $doodle['font-body'] );

		$css = Themes::css();
		$this->assertStringContainsString( ':root[data-cortext-style="doodle"]{', $css );
		$this->assertStringContainsString( '--cortext-link-decoration-style:wavy', $css );
		// Its version on titles only draws the same rules, in one rule.
		$this->assertStringContainsString( ':root[data-cortext-style="doodle"] .editor-styles-wrapper .wp-block-separator:not([class*="is-style-"]),:root[data-cortext-style="doodle--titles"] .editor-styles-wrapper .wp-block-separator:not([class*="is-style-"]){height:.5em;border:0;', $css );
	}

	public function test_gazette_sets_documents_as_a_newspaper(): void {
		$css   = Themes::css();
		$root  = ':root[data-cortext-style="gazette"] .editor-styles-wrapper ';
		$first = 'p:is(.is-root-container>*,.cortext-public-page__body>*):first-of-type:not(:focus,[data-empty="true"])';

		// A drop cap opens the document, held in its paragraph, with the
		// first line in capitals.
		$this->assertStringContainsString( $root . $first . '{display:flow-root}', $css );
		$this->assertStringContainsString( $root . $first . '::first-line{text-transform:uppercase;', $css );
		// The title sits over a rule; paragraphs keep their gap, and only
		// the classic version indents them instead.
		$this->assertStringNotContainsString( $root . 'p:is(.is-root-container>*,.cortext-public-page__body>*)+p', $css );
		$this->assertStringContainsString( ':root[data-cortext-style="gazette--classic"] .editor-styles-wrapper p:is(.is-root-container>*,.cortext-public-page__body>*)+p{margin-block-start:0;text-indent:1.2em}', $css );
		$this->assertStringContainsString( $root . '.wp-block-post-title{padding-bottom:.25em;border-bottom:4px double', $css );
		$this->assertStringContainsString( '--cortext-heading-leading:1.05;', $css );
		// The document's date sits under the title; other styles hide it.
		$this->assertStringContainsString( $root . '.cortext-dateline,', $css );
		$this->assertStringContainsString( ':root[data-cortext-style="cortext"] .editor-styles-wrapper .cortext-dateline,', $css );
		// Other styles open as the author writes.
		$this->assertStringNotContainsString( ':root[data-cortext-style="cortext"] .editor-styles-wrapper ' . $first, $css );

		// The classic version: headlines in capitals, no capitals on the first line.
		$classic = Themes::styles()['gazette--classic'];
		$this->assertSame( 'gazette', $classic['base'] );
		$this->assertStringContainsString( ':root[data-cortext-style="gazette--classic"] .editor-styles-wrapper .wp-block-post-title{padding-bottom:.3em;border-bottom:4px double var(--cortext-text-strong);text-transform:uppercase;', $css );
		$this->assertStringNotContainsString( ':root[data-cortext-style="gazette--classic"] .editor-styles-wrapper ' . $first . '::first-line', $css );

		// Published pages open the same way.
		$public = Themes::visitor_css( 'gazette', 'cortext-light', 'cortext-dark' );
		$this->assertStringContainsString( '.cortext-public-page__body ' . $first . '::first-letter{float:left;', $public );
	}

	public function test_published_pages_draw_blocks_in_the_sites_style(): void {
		$css = Themes::visitor_css( 'gazette', 'cortext-light', 'cortext-dark' );

		$this->assertStringContainsString( '.cortext-public-page__body .wp-block-quote:not([class*="is-style-"]){padding:.7em 0;', $css );
		$this->assertStringNotContainsString( 'data-cortext-style', $css );
	}

	public function test_readers_switch_looks_without_losing_the_sites(): void {
		$css = Themes::reader_css( 'gazette', 'gazette-light', 'gazette-dark' );

		// The site's palettes stay on `:root`; the default one only answers
		// to its id.
		$this->assertStringStartsWith( ':root{color-scheme:light;', $css );
		$this->assertStringNotContainsString( ':root,:root[data-cortext-palette', $css );
		$this->assertStringContainsString( ':root[data-cortext-palette="cortext-light"]{color-scheme:light;', $css );
		// Only the styles readers can reach.
		$this->assertStringContainsString( ':root:is(:not([data-cortext-style]),[data-cortext-style="gazette"]) .cortext-public-page__body', $css );
		$this->assertStringNotContainsString( 'data-cortext-style="editorial"', $css );
	}

	public function test_the_readers_picker_knows_the_sites_look(): void {
		$data = Themes::reader_data( 'cortext', 'cortext-light', 'cortext-dark' );
		$this->assertSame( 'cortext', $data['site']['id'] );
		$this->assertSame( array_keys( Themes::looks() ), array_column( $data['looks'], 'id' ) );
		$this->assertArrayHasKey( 'swatches', $data['palettes']['gazette-dark'] );
		$this->assertStringStartsWith( 'Virgil', $data['fonts']['doodle'] );

		// A mix that isn't one of the looks gets a tile of its own.
		$this->assertSame( 'site', Themes::reader_data( 'editorial', 'nord-light', 'nord-dark' )['site']['id'] );
	}

	public function test_document_styles_shape_select_chips(): void {
		$css = Themes::css();
		$this->assertStringContainsString( ':root[data-cortext-style="doodle"] .cortext-chip{box-shadow:inset 0 0 0 1px color-mix(in srgb,currentcolor 45%,transparent)}', $css );
		$this->assertStringContainsString( ':root[data-cortext-style="console"] .cortext-chip::before{content:"["}', $css );
		$this->assertStringNotContainsString( ':root[data-cortext-style="cortext"] .cortext-chip', $css );

		$public = Themes::visitor_css( 'gazette', 'cortext-light', 'cortext-dark' );
		$this->assertStringContainsString( '.cortext-public-page__body .cortext-chip{background:transparent;', $public );
	}

	public function test_document_styles_shape_linked_documents_as_their_select_chips(): void {
		$css     = Themes::css();
		$gazette = ':root[data-cortext-style="gazette"] ';
		// Each chip kind takes the scope, not just the first in the list.
		$this->assertStringContainsString( $gazette . '.cortext-relation-ref,' . $gazette . '.cortext-relation-edit__toggle-ref,' . $gazette . '.cortext-relation-edit__selected-pill{background:transparent;box-shadow:inset 0 0 0 1px var(--cortext-ref-color,currentcolor)}', $css );
		$this->assertStringContainsString( ':root[data-cortext-style="console"] .cortext-relation-ref::before', $css );
		$this->assertStringNotContainsString( ':root[data-cortext-style="cortext"] .cortext-relation-ref', $css );
	}

	public function test_a_palette_colors_its_select_chips(): void {
		$nord = Themes::palettes()['nord-light']['tokens'];
		$this->assertSame( '#d6e2ee', $nord['option-blue-bg'] );
		$this->assertSame( '#395877', $nord['option-blue-fg'] );

		foreach ( Themes::palettes() as $id => $palette ) {
			foreach ( \Cortext\OptionPalette::names() as $name ) {
				$bg = $palette['tokens'][ "option-$name-bg" ] ?? null;
				$fg = $palette['tokens'][ "option-$name-fg" ] ?? null;
				$this->assertNotNull( $bg, "$id $name" );
				$this->assertGreaterThanOrEqual( 4.5, \Cortext\Theming\Color::contrast( $fg, $bg ), "$id $name" );
			}
		}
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
		$navy  = Themes::palette( 'cortext-light--navy' )['tokens'];
		$teal  = Themes::palette( 'cortext-light--teal' )['tokens'];

		// The selection tint comes from the accent, the one the person picks too.
		$this->assertSame( 'rgba(3, 113, 224, 0.14)', $light['state-selected'] );
		$this->assertSame( 'rgba(10, 130, 130, 0.14)', $teal['state-selected'] );
		$this->assertSame( '#0a1530', $navy['button-primary-surface'] );
		$this->assertSame( '#55e6ff', $navy['button-primary-text'] );
		// Without a primary pair, primary buttons take the accent, the one
		// the person picks too.
		$this->assertSame( $light['accent'], $light['button-primary-surface'] );
		$this->assertSame( $light['accent-contrast'], $light['button-primary-text'] );
		$this->assertSame( '#0a8282', $teal['button-primary-surface'] );
	}

	public function test_interface_styles_set_the_shell_and_default_without_attributes(): void {
		$css = Themes::css();

		$this->assertStringContainsString( ':root,:root[data-cortext-interface="cortext"],:root[data-cortext-interface="cortext"] :is(.cortext-sidebar,.cortext-topbar){--cortext-shell-font-family:', $css );
		// A choice becomes what it draws.
		$this->assertMatchesRegularExpression( '/:root\[data-cortext-interface="gazette"\][^{]*\{[^}]*--cortext-row-selected-decoration:underline 2px var\(--cortext-accent\);/', $css );
		$this->assertStringNotContainsString( '--cortext-selected-style:', $css );
		$this->assertMatchesRegularExpression( '/:root\[data-cortext-interface="margin"\][^{]*\{[^}]*--cortext-shell-radius:6px;/', $css );
		// A toggle that's on is filled, or tinted with a ring in the accent.
		$this->assertMatchesRegularExpression( '/:root\[data-cortext-interface="console"\][^{]*\{[^}]*--cortext-toggle-text:var\(--cortext-on-strong\);/', $css );
		$this->assertMatchesRegularExpression( '/:root\[data-cortext-interface="cortext"\][^{]*\{[^}]*--cortext-toggle-ring:inset 0 0 0 1\.5px var\(--cortext-accent\);/', $css );
		// Only WordPress labels its controls in capitals.
		$this->assertMatchesRegularExpression( '/:root\[data-cortext-interface="wordpress"\][^{]*\{[^}]*--cortext-control-label-transform:uppercase;/', $css );
		$this->assertMatchesRegularExpression( '/:root\[data-cortext-interface="doodle"\][^{]*\{[^}]*--cortext-control-label-transform:none;/', $css );

		$interfaces = array_column( Themes::client_data( 0 )['interfaces'], null, 'id' );
		$this->assertSame( 'none', $interfaces['console']['corners'] );
		$this->assertSame( array( 'cortext', 'wordpress', 'margin', 'doodle', 'console', 'gazette', 'doodle--everything', 'gazette--sans' ), array_keys( $interfaces ) );
	}

	public function test_doodle_offers_its_handwriting_everywhere_as_an_interface_version(): void {
		$interfaces = array_column( Themes::client_data( 0 )['interfaces'], null, 'id' );

		$this->assertSame( 'Handwriting', $interfaces['doodle']['versionsLabel'] );
		$this->assertSame( 'doodle', $interfaces['doodle--everything']['base'] );
		$this->assertStringContainsString( 'Virgil', $interfaces['doodle--everything']['tokens']['shell-font-family'] );
		$this->assertStringContainsString( ':root[data-cortext-interface="doodle--everything"]', Themes::css() );
	}

	public function test_gazette_offers_a_sans_interface_with_serif_titles(): void {
		$interfaces = array_column( Themes::client_data( 0 )['interfaces'], null, 'id' );

		$this->assertSame( 'Type', $interfaces['gazette']['versionsLabel'] );
		$this->assertSame( 'gazette', $interfaces['gazette--sans']['base'] );
		$this->assertStringStartsWith( '"Inter Tight"', $interfaces['gazette--sans']['tokens']['shell-font-family'] );
		$this->assertStringStartsWith( 'Newsreader', $interfaces['gazette--sans']['tokens']['title-font-family'] );
	}

	public function test_bundled_fonts_are_declared(): void {
		$css = Themes::css();

		$this->assertStringContainsString( '@font-face{font-family:"Inter";font-style:normal;font-weight:100 900;', $css );
		$this->assertStringContainsString( '@font-face{font-family:"Inter Tight";font-style:normal;font-weight:100 900;', $css );
		$this->assertStringContainsString( 'assets/fonts/newsreader-latin-wght-italic.woff2', $css );
		$this->assertStringContainsString( '@font-face{font-family:"Virgil";font-style:normal;font-weight:400;', $css );
		$this->assertStringContainsString( '@font-face{font-family:"mononoki";font-style:normal;font-weight:700;', $css );
	}

	public function test_the_default_look_preloads_the_upright_inter_and_inter_tight(): void {
		$preloads = Themes::look_font_preloads( Themes::DEFAULT_STYLE, Themes::DEFAULT_INTERFACE );

		$this->assertSame(
			array(
				array(
					'href'        => CORTEXT_URL . 'assets/fonts/inter-latin-wght-normal.woff2',
					'as'          => 'font',
					'type'        => 'font/woff2',
					'crossorigin' => 'anonymous',
				),
				array(
					'href'        => CORTEXT_URL . 'assets/fonts/inter-tight-latin-wght-normal.woff2',
					'as'          => 'font',
					'type'        => 'font/woff2',
					'crossorigin' => 'anonymous',
				),
			),
			$preloads
		);
	}

	public function test_font_preloads_follow_the_look(): void {
		$files = static fn( array $preloads ): array => array_map( 'basename', array_column( $preloads, 'href' ) );

		// System fonts have no file to fetch.
		$this->assertSame( array(), Themes::look_font_preloads( 'margin', 'margin' ) );
		// Both mononoki weights, not its italic.
		$this->assertSame( array( 'mononoki-latin-400-normal.woff2', 'mononoki-latin-700-normal.woff2' ), $files( Themes::look_font_preloads( 'console', 'console' ) ) );
		// An interface in system fonts whose titles are handwritten.
		$this->assertSame( array( 'inter-tight-latin-wght-normal.woff2', 'newsreader-latin-wght-normal.woff2', 'virgil-latin-400-normal.woff2' ), $files( Themes::look_font_preloads( 'editorial', 'doodle' ) ) );
	}

	public function test_visitor_css_shows_the_dark_palette_behind_the_readers_preference(): void {
		$css = Themes::visitor_css( 'editorial', 'solarized-light', 'solarized-dark' );

		$this->assertStringStartsWith( ':root{color-scheme:light;--cortext-accent:#268bd2;', $css );
		$this->assertStringContainsString( '--cortext-font-display:Newsreader', $css );
		$this->assertMatchesRegularExpression( '/@media \(prefers-color-scheme: dark\)\{:root\{color-scheme:dark;[^}]*--cortext-canvas-surface:#002b36;/', $css );
		// Published views read the palette on either side, not WordPress's white.
		$this->assertMatchesRegularExpression( '/^:root\{color-scheme:light;[^}]*--wpds-color-background-surface-neutral-strong:var\(--cortext-canvas-surface\);/', $css );
	}

	public function test_client_data_lists_palettes_with_scheme_pair_and_swatches(): void {
		$data     = Themes::client_data( 0 );
		$palettes = array_column( $data['palettes'], null, 'id' );

		$this->assertSame( 'dark', $palettes['dracula-dark']['scheme'] );
		$this->assertSame( 'dracula-light', $palettes['dracula-dark']['pair'] );
		// Short hex is written out, since swatches seed new palettes.
		$this->assertSame( '#ffffff', $palettes['cortext-light']['swatches'][0] );
		$this->assertSame( array( 'cortext', 'wordpress', 'editorial', 'margin', 'doodle', 'console', 'gazette', 'doodle--titles', 'gazette--classic' ), array_column( $data['styles'], 'id' ) );
	}

	public function test_user_appearance_defaults_when_nothing_is_stored(): void {
		// What the site picks for readers doesn't reach people who write.
		update_option( \Cortext\Theming\SiteAppearance::STYLE_OPTION, 'editorial' );
		update_option(
			\Cortext\Theming\SiteAppearance::PUBLIC_OPTION,
			array(
				'mode'  => 'cortext',
				'light' => 'solarized-light',
				'dark'  => 'solarized-dark',
			)
		);
		$appearance = Themes::user_appearance( $this->create_user() );
		delete_option( \Cortext\Theming\SiteAppearance::STYLE_OPTION );
		delete_option( \Cortext\Theming\SiteAppearance::PUBLIC_OPTION );

		$this->assertSame(
			array(
				'lightPalette' => 'cortext-light',
				'darkPalette'  => 'cortext-dark',
				'interface'    => 'cortext',
				'style'        => 'cortext',
				'colorScheme'  => 'auto',
				'stored'       => false,
			),
			$appearance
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
