<?php
/**
 * Shell preferences bootstrap.
 *
 * The color scheme is saved per user and site. The pre-mount script
 * applies it to the shell along with the browser's sidebar preferences.
 *
 * Values are also exposed as `window.cortextBootstrap` so the hooks
 * (`useColorScheme`, `useSidebarLayout`) can seed without re-reading
 * storage.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Theming;

defined( 'ABSPATH' ) || exit;

use WP_Error;
use WP_REST_Request;
use WP_REST_Response;

final class Preferences {

	private const COLOR_SCHEME_OPTION = 'cortext_color_scheme';
	private const COLOR_SCHEMES       = array( 'auto', 'light', 'dark' );

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		register_rest_route(
			'cortext/v1',
			'/color-scheme',
			array(
				'methods'             => 'PUT',
				'callback'            => array( $this, 'update_color_scheme' ),
				'permission_callback' => static fn (): bool => current_user_can( 'edit_posts' ),
				'args'                => array(
					'colorScheme' => array(
						'type'     => 'string',
						'enum'     => self::COLOR_SCHEMES,
						'required' => true,
					),
				),
			)
		);
	}

	public function update_color_scheme( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$user_id = get_current_user_id();
		$scheme  = $request->get_param( 'colorScheme' );
		if (
			! update_user_option( $user_id, self::COLOR_SCHEME_OPTION, $scheme ) &&
			$scheme !== $this->get_color_scheme( $user_id )
		) {
			return new WP_Error(
				'cortext_color_scheme_save_failed',
				__( 'Couldn\'t save the color scheme.', 'cortext' ),
				array( 'status' => 500 )
			);
		}

		return new WP_REST_Response( array( 'colorScheme' => $scheme ) );
	}

	private function get_color_scheme( int $user_id ): ?string {
		$scheme = get_user_option( self::COLOR_SCHEME_OPTION, $user_id );
		return in_array( $scheme, self::COLOR_SCHEMES, true ) ? $scheme : null;
	}

	/**
	 * JS that runs before the React bundle mounts.
	 */
	public function get_bootstrap_js(): string {
		$script = <<<'JS'
(function ( accountPreference ) {
	var pref = accountPreference;
	if ( pref === null ) {
		// Keep a browser's existing choice until the account has a saved choice.
		try {
			pref = window.localStorage.getItem( 'cortext.colorScheme' );
		} catch ( e ) {}
	}
	if ( pref !== 'light' && pref !== 'dark' ) {
		pref = 'auto';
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

	var root = document.getElementById( 'cortext-root' );
	if ( root ) {
		root.setAttribute( 'data-theme', resolved );
		root.setAttribute( 'data-sidebar-collapsed', sidebarCollapsed ? 'true' : 'false' );
		root.style.setProperty( '--cortext-sidebar-width', sidebarWidth + 'px' );
	}
	if ( document.body ) {
		document.body.setAttribute( 'data-cortext-theme', resolved );
	}
	// Keep the fallback color on html too. View-transition pseudos cannot
	// read vars scoped to #cortext-root, and the JS hook writes the same var.
	if ( document.documentElement ) {
		document.documentElement.style.setProperty(
			'--cortext-canvas-frame-surface-root',
			resolved === 'dark' ? '#2a2a2a' : '#ffffff'
		);
	}

	window.cortextBootstrap = {
		colorScheme: pref,
		sidebar: { collapsed: sidebarCollapsed, width: sidebarWidth },
	};
})( %s );
JS;
		return sprintf( $script, wp_json_encode( $this->get_color_scheme( get_current_user_id() ) ) );
	}
}
