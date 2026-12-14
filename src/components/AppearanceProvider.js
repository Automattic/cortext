import { useEffect, useState } from '@wordpress/element';
import { ThemeProvider } from '@wordpress/theme';

import useAppearance from '../hooks/useAppearance';
import { followPaletteCss } from '../theming/paletteStyle';

// The theme's CSS is the source of truth: read the seed colors back from
// it so ThemeProvider derives the WordPress design tokens from the same
// values the shell paints with, on the surface named. The accent is the
// theme's when it sets one for components, and the admin color scheme's
// otherwise.
function readSeedColors( surface ) {
	const style = window.getComputedStyle( document.documentElement );
	const primary =
		style.getPropertyValue( '--cortext-components-accent' ).trim() ||
		window
			.getComputedStyle( document.body )
			.getPropertyValue( '--wp-admin-theme-color' )
			.trim();
	return {
		primary: primary || undefined,
		background: style.getPropertyValue( surface ).trim() || undefined,
	};
}

// The seed colors for a surface and the interface's corners, read again
// whenever what's shown changes. Runs after useAppearance's own effect has
// stamped what's shown. A palette being edited changes its CSS without
// changing its id.
function useThemeSettings( surface ) {
	const { shown, store, interface: shell } = useAppearance();
	const corners =
		( window.cortextBootstrap?.interfaces ?? [] ).find(
			( entry ) => entry.id === shell
		)?.corners ?? 'subtle';
	const [ color, setColor ] = useState( () => readSeedColors( surface ) );
	useEffect( () => {
		setColor( readSeedColors( surface ) );
	}, [ surface, shown.palette, shown.scheme, store.paletteCss ] );
	return { color, corners };
}

// Root ThemeProvider for the app. As a root provider it writes the design
// tokens, and the older `--wp-components-color-*` variables, onto `<html>`,
// so components WordPress portals to body (popovers, dropdowns, modals) pick
// them up too.
export default function AppearanceProvider( { children } ) {
	const { color, corners } = useThemeSettings( '--cortext-shell-surface' );

	useEffect( () => followPaletteCss( document ), [] );

	return (
		<ThemeProvider isRoot color={ color } cornerRadius={ corners }>
			{ children }
		</ThemeProvider>
	);
}

// What sits on the sidebar's color, the sidebar and the preview bar, gets
// WordPress's controls derived from that color, not the document's: a
// palette can pair a black sidebar with a blue document.
export function SidebarThemeProvider( { children } ) {
	const { color, corners } = useThemeSettings( '--cortext-sidebar-surface' );
	return (
		<ThemeProvider color={ color } cornerRadius={ corners }>
			{ children }
		</ThemeProvider>
	);
}

function copyDesignTokens( from, to ) {
	// The corner preset is an attribute the design tokens key off.
	const corners = from.documentElement.getAttribute(
		'data-wpds-corner-radius'
	);
	if ( corners ) {
		to.documentElement.setAttribute( 'data-wpds-corner-radius', corners );
	}
	const source = from.documentElement.style;
	const target = to.documentElement.style;
	for ( let index = 0; index < source.length; index++ ) {
		const name = source[ index ];
		if (
			name.startsWith( '--wpds-' ) ||
			name.startsWith( '--wp-components-color-' ) ||
			name.startsWith( '--wp-admin-theme-color' )
		) {
			target.setProperty( name, source.getPropertyValue( name ) );
		}
	}
}

// Keeps another document (the editor canvas iframe) on the variables the
// root ThemeProvider sets on this one, without a second provider wrapping
// the canvas blocks (one there broke column resizing and row hover).
// Returns a function that stops mirroring.
export function mirrorDesignTokens( from, to ) {
	copyDesignTokens( from, to );
	const observer = new from.defaultView.MutationObserver( () =>
		copyDesignTokens( from, to )
	);
	observer.observe( from.documentElement, {
		attributes: true,
		attributeFilter: [ 'style', 'data-wpds-corner-radius' ],
	} );
	return () => observer.disconnect();
}
