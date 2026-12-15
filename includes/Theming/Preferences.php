<?php
/**
 * Shell preferences bootstrap.
 *
 * Emits a pre-mount script that stamps the user's shell preferences
 * before the React hooks mount, so the first paint matches them without a
 * flash. The palettes and color scheme come from user meta, so they
 * follow the user across browsers, and land on `<html>` with the site's
 * document style (see Themes). Sidebar
 * collapse and width are per device and come from localStorage.
 *
 * Values are also exposed as `window.cortextBootstrap` so the hooks
 * (`useAppearance`, `useSidebarLayout`) can seed without re-reading
 * storage.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Theming;

defined( 'ABSPATH' ) || exit;

final class Preferences {

	public const META_KEY = 'cortext_appearance';

	public const PALETTES_META_KEY = 'cortext_palettes';

	/**
	 * How many palettes of their own someone can keep.
	 */
	public const MAX_PALETTES = 24;

	public function register(): void {
		add_action( 'init', array( $this, 'register_meta' ) );
	}

	public function register_meta(): void {
		$palette_id = array(
			'type'    => 'string',
			'pattern' => '^[a-z0-9-]{1,40}$',
		);
		register_meta(
			'user',
			self::META_KEY,
			array(
				'type'         => 'object',
				'single'       => true,
				'show_in_rest' => array(
					'schema' => array(
						'type'                 => 'object',
						'context'              => array( 'edit' ),
						'additionalProperties' => false,
						// Palettes that are gone or for the other scheme fall
						// back when read (Themes::user_appearance()).
						'properties'           => array(
							'lightPalette' => $palette_id,
							'darkPalette'  => $palette_id,
							'interface'    => array(
								'type' => 'string',
								'enum' => array_keys( Themes::interfaces() ),
							),
							'style'        => array(
								'type' => 'string',
								'enum' => array_keys( Themes::styles() ),
							),
							'colorScheme'  => array(
								'type' => 'string',
								'enum' => Themes::COLOR_SCHEMES,
							),
						),
					),
				),
			)
		);
		register_meta(
			'user',
			self::PALETTES_META_KEY,
			array(
				'type'         => 'array',
				'single'       => true,
				'show_in_rest' => array(
					'schema' => array(
						'type'     => 'array',
						'context'  => array( 'edit' ),
						'maxItems' => self::MAX_PALETTES,
						'items'    => self::palette_schema(),
					),
				),
			)
		);
	}

	/**
	 * A palette of someone's own: an id, a name and four colors.
	 *
	 * @return array<string, mixed>
	 */
	public static function palette_schema(): array {
		$properties = array(
			'id'     => array(
				'type'    => 'string',
				'pattern' => Themes::CUSTOM_ID_PATTERN,
			),
			'name'   => array(
				'type'      => 'string',
				'maxLength' => 60,
			),
			// The mode it's for. Without it, the background decides.
			'scheme' => array(
				'type' => 'string',
				'enum' => array( 'light', 'dark' ),
			),
		);
		foreach ( Themes::PALETTE_COLORS as $color ) {
			$properties[ $color ] = array(
				'type'    => 'string',
				'pattern' => '^#[0-9a-fA-F]{6}$',
			);
		}
		return array(
			'type'                 => 'object',
			'additionalProperties' => false,
			'required'             => array_merge( array( 'id', 'name' ), Themes::PALETTE_COLORS ),
			'properties'           => $properties,
		);
	}

	/**
	 * JS that runs before the React bundle mounts.
	 */
	public function get_bootstrap_js(): string {
		$appearance = Themes::user_appearance( get_current_user_id() );
		$bootstrap  = array( 'appearance' => $appearance )
			+ Themes::client_data( get_current_user_id() )
			+ array(
				// What readers see: the site's document style and its look
				// for published documents.
				'public' => array( 'style' => SiteAppearance::style() ) + SiteAppearance::public_appearance(),
			);
		return 'window.cortextBootstrap = ' . wp_json_encode( $bootstrap ) . ';' . <<<'JS'
(function () {
	var appearance = window.cortextBootstrap.appearance;
	var pref = appearance.colorScheme;
	// Before the scheme moved to the account it lived in this browser.
	// Until the account has one, keep showing it; useAppearance saves it.
	if ( ! appearance.stored ) {
		try {
			var legacy = window.localStorage.getItem( 'cortext.colorScheme' );
			if ( legacy === 'light' || legacy === 'dark' || legacy === 'auto' ) {
				pref = legacy;
				appearance.colorScheme = legacy;
				appearance.legacy = true;
			}
		} catch ( e ) {}
	}
	var resolved = pref;
	if ( pref === 'auto' ) {
		resolved = window.matchMedia && window.matchMedia( '(prefers-color-scheme: dark)' ).matches ? 'dark' : 'light';
	}

	// Clamp to the same range as useSidebarLayout so a saved width never
	// paints out of range.
	var sidebarCollapsed = false;
	var sidebarWidth = 280;
	try {
		sidebarCollapsed = window.localStorage.getItem( 'cortext.sidebarCollapsed' ) === 'true';
		var storedWidth = window.localStorage.getItem( 'cortext.sidebarWidth' );
		var rawWidth = storedWidth === null ? NaN : Number( storedWidth );
		if ( isFinite( rawWidth ) ) {
			if ( rawWidth < 220 ) {
				sidebarWidth = 220;
			} else if ( rawWidth > 480 ) {
				sidebarWidth = 480;
			} else {
				sidebarWidth = Math.round( rawWidth );
			}
		}
	} catch ( e ) {}

	var html = document.documentElement;
	html.setAttribute( 'data-cortext-palette', resolved === 'dark' ? appearance.darkPalette : appearance.lightPalette );
	html.setAttribute( 'data-cortext-scheme', resolved );
	html.setAttribute( 'data-cortext-style', appearance.style );
	html.setAttribute( 'data-cortext-interface', appearance.interface );

	var root = document.getElementById( 'cortext-root' );
	if ( root ) {
		root.setAttribute( 'data-sidebar-collapsed', sidebarCollapsed ? 'true' : 'false' );
		root.style.setProperty( '--cortext-sidebar-width', sidebarWidth + 'px' );
	}

	window.cortextBootstrap.sidebar = { collapsed: sidebarCollapsed, width: sidebarWidth };
})();
JS;
	}
}
