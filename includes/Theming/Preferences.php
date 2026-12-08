<?php
/**
 * Shell preferences bootstrap.
 *
 * Emits a pre-mount script that stamps the user's shell preferences
 * before the React hooks mount, so the first paint matches them without a
 * flash. The theme and color scheme come from user meta, so they follow
 * the user across browsers, and land on `<html>` (see Themes). Sidebar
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

	public function register(): void {
		add_action( 'init', array( $this, 'register_meta' ) );
	}

	public function register_meta(): void {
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
						'properties'           => array(
							'theme'       => array(
								'type' => 'string',
								'enum' => array_keys( Themes::all() ),
							),
							'colorScheme' => array(
								'type' => 'string',
								'enum' => Themes::COLOR_SCHEMES,
							),
						),
					),
				),
			)
		);
	}

	/**
	 * JS that runs before the React bundle mounts.
	 */
	public function get_bootstrap_js(): string {
		$appearance = Themes::user_appearance( get_current_user_id() );
		return 'window.cortextBootstrap = { appearance: ' . wp_json_encode( $appearance ) . ' };' . <<<'JS'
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

	document.documentElement.setAttribute( 'data-cortext-theme', appearance.theme );
	document.documentElement.setAttribute( 'data-cortext-scheme', resolved );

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
