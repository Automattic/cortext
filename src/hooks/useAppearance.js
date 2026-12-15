import apiFetch from '@wordpress/api-fetch';
import { useCallback, useEffect, useState } from '@wordpress/element';

import {
	findPalette,
	getAppearanceState,
	updateAppearanceState,
	useAppearanceState,
} from '../theming/appearanceStore';
import { hasPaletteCss, loadPaletteCss } from '../theming/paletteStyle';

const LEGACY_STORAGE_KEY = 'cortext.colorScheme';
const VALUES = [ 'auto', 'light', 'dark' ];
const CHANGED_EVENT = 'cortext:appearance-changed';

function resolveScheme( preference ) {
	if ( preference === 'light' || preference === 'dark' ) {
		return preference;
	}
	const mq =
		typeof window !== 'undefined' && window.matchMedia
			? window.matchMedia( '(prefers-color-scheme: dark)' )
			: null;
	return mq && mq.matches ? 'dark' : 'light';
}

// What a document shows: the scheme (a preview wins over the saved one),
// that scheme's palette (a palette being edited wins), and the person's
// document style and interface style.
export function shownAppearance( appearance, resolved ) {
	const { previewScheme, pickedScheme, previewPalettes } =
		getAppearanceState();
	const scheme = previewScheme ?? pickedScheme ?? resolved;
	return {
		scheme,
		palette:
			previewPalettes[ scheme ] ??
			( scheme === 'dark'
				? appearance.darkPalette
				: appearance.lightPalette ),
		style: appearance.style,
		interface: appearance.interface,
	};
}

// What the document itself shows. "As published" swaps in the style and
// palettes published documents use, when the site gives them the Cortext
// look; the tool around it stays as it is.
export function canvasAppearance( shown ) {
	const { asPublished, published } = getAppearanceState();
	if ( ! asPublished || published?.mode !== 'cortext' ) {
		return shown;
	}
	return {
		...shown,
		style: published.style,
		palette: published[ shown.scheme ],
	};
}

// Stamps what a document shows on its `<html>`, which the theme CSS keys
// off. The editor canvas iframe gets the same stamp.
export function applyAppearance( doc, shown ) {
	const html = doc.documentElement;
	html.setAttribute( 'data-cortext-palette', shown.palette );
	html.setAttribute( 'data-cortext-scheme', shown.scheme );
	html.setAttribute( 'data-cortext-style', shown.style );
	if ( shown.interface ) {
		html.setAttribute( 'data-cortext-interface', shown.interface );
	}
}

function save( appearance ) {
	const {
		lightPalette,
		darkPalette,
		interface: shell,
		style,
		colorScheme,
	} = appearance;
	return apiFetch( {
		path: '/wp/v2/users/me',
		method: 'POST',
		data: {
			meta: {
				cortext_appearance: {
					lightPalette,
					darkPalette,
					interface: shell,
					style,
					colorScheme,
				},
			},
		},
	} );
}

// The scheme used to live in this browser's localStorage. The bootstrap
// keeps showing it until the account has one; the first mount saves it to
// the account and forgets the local copy.
function migrateLegacyScheme( appearance ) {
	if ( ! appearance?.legacy ) {
		return;
	}
	appearance.legacy = false;
	save( appearance ).then( () => {
		try {
			window.localStorage.removeItem( LEGACY_STORAGE_KEY );
		} catch {
			// Storage denied; the account copy wins from now on anyway.
		}
	}, noop );
}

function noop() {}

function seed() {
	const appearance = window.cortextBootstrap?.appearance ?? {};
	return {
		lightPalette: appearance.lightPalette ?? 'cortext-light',
		darkPalette: appearance.darkPalette ?? 'cortext-dark',
		interface: appearance.interface ?? 'cortext',
		style: appearance.style ?? 'cortext',
		colorScheme: VALUES.includes( appearance.colorScheme )
			? appearance.colorScheme
			: 'auto',
	};
}

// What's shown, once its palette's CSS is in the page: until a palette the
// page didn't print arrives, documents keep showing the one before, so they
// never flash the default colors in between.
function useReadyAppearance( wanted ) {
	const [ ready, setReady ] = useState( wanted );
	const { palette, scheme, style, interface: shell } = wanted;
	useEffect( () => {
		const next = { palette, scheme, style, interface: shell };
		if ( hasPaletteCss( palette ) ) {
			setReady( next );
			return undefined;
		}
		let current = true;
		loadPaletteCss( [ palette ] ).then( () => {
			if ( current ) {
				setReady( next );
			}
		} );
		return () => {
			current = false;
		};
	}, [ palette, scheme, style, shell ] );
	return ready;
}

// Single source of truth for the palettes and color scheme. The PHP
// bootstrap (see Cortext\Theming\Preferences) stamps them on `<html>` before
// React mounts to avoid a flash; this hook takes over after mount, follows
// the system while in 'auto', applies previews and saves picks to the
// user's account.
export default function useAppearance() {
	const [ appearance, setAppearance ] = useState( seed );
	const [ resolved, setResolved ] = useState( () =>
		resolveScheme( appearance.colorScheme )
	);
	const store = useAppearanceState();
	const wanted = shownAppearance( appearance, resolved );
	const shown = useReadyAppearance( wanted );
	const canvas = useReadyAppearance( canvasAppearance( wanted ) );

	useEffect( () => {
		migrateLegacyScheme( window.cortextBootstrap?.appearance );
	}, [] );

	useEffect( () => {
		setResolved( resolveScheme( appearance.colorScheme ) );
		if ( appearance.colorScheme !== 'auto' || ! window.matchMedia ) {
			return undefined;
		}
		const mq = window.matchMedia( '(prefers-color-scheme: dark)' );
		const onChange = () => setResolved( resolveScheme( 'auto' ) );
		mq.addEventListener( 'change', onChange );
		return () => mq.removeEventListener( 'change', onChange );
	}, [ appearance.colorScheme ] );

	const { palette, scheme, style, interface: shell } = shown;
	useEffect( () => {
		applyAppearance( document, {
			palette,
			scheme,
			style,
			interface: shell,
		} );
	}, [ palette, scheme, style, shell ] );

	// Several pickers use this hook (the sidebar menu, the tour's welcome,
	// the Appearance view); a pick in one moves them all.
	useEffect( () => {
		const onChanged = ( event ) => setAppearance( event.detail );
		window.addEventListener( CHANGED_EVENT, onChanged );
		return () => window.removeEventListener( CHANGED_EVENT, onChanged );
	}, [] );

	const update = useCallback( ( next ) => {
		setAppearance( next );
		window.dispatchEvent(
			new CustomEvent( CHANGED_EVENT, { detail: next } )
		);
		// Pickers that mount later seed from the bootstrap.
		if ( window.cortextBootstrap?.appearance ) {
			Object.assign( window.cortextBootstrap.appearance, next );
		}
		// A failed save keeps the pick for this session; the next load
		// shows whatever the account last stored.
		save( next ).catch( noop );
	}, [] );

	// A new mode shows at once, over the side the preview bar picked.
	const setPreference = useCallback(
		( value ) => {
			if ( VALUES.includes( value ) ) {
				updateAppearanceState( { pickedScheme: null } );
				update( { ...appearance, colorScheme: value } );
			}
		},
		[ appearance, update ]
	);

	// Picks the palette for the scheme it's made for.
	const setPalette = useCallback(
		( id ) => {
			const picked = findPalette( id );
			if ( ! picked ) {
				return;
			}
			const key =
				picked.scheme === 'dark' ? 'darkPalette' : 'lightPalette';
			loadPaletteCss( [ id ] );
			update( { ...appearance, [ key ]: id } );
		},
		[ appearance, update ]
	);

	// Picks a light and a dark palette at once, as a family's pair.
	const setPalettes = useCallback(
		( light, dark ) => {
			if (
				findPalette( light )?.scheme === 'light' &&
				findPalette( dark )?.scheme === 'dark'
			) {
				// Both sides, so the preview's other scheme is ready too.
				loadPaletteCss( [ light, dark ] );
				update( {
					...appearance,
					lightPalette: light,
					darkPalette: dark,
				} );
			}
		},
		[ appearance, update ]
	);

	// Picks a look's layers in one save: both palettes, the interface and
	// the document style.
	const setLook = useCallback(
		( look ) => {
			loadPaletteCss( [ look.palettes.light, look.palettes.dark ] );
			update( {
				...appearance,
				lightPalette: look.palettes.light,
				darkPalette: look.palettes.dark,
				interface: look.interface,
				style: look.style,
			} );
		},
		[ appearance, update ]
	);

	const setStyle = useCallback(
		( id ) => {
			const known = ( window.cortextBootstrap?.styles ?? [] ).some(
				( entry ) => entry.id === id
			);
			if ( known ) {
				update( { ...appearance, style: id } );
			}
		},
		[ appearance, update ]
	);

	const setInterface = useCallback(
		( id ) => {
			const known = ( window.cortextBootstrap?.interfaces ?? [] ).some(
				( entry ) => entry.id === id
			);
			if ( known ) {
				update( { ...appearance, interface: id } );
			}
		},
		[ appearance, update ]
	);

	return {
		lightPalette: appearance.lightPalette,
		interface: appearance.interface,
		style: appearance.style,
		darkPalette: appearance.darkPalette,
		preference: appearance.colorScheme,
		resolved,
		shown,
		canvas,
		store,
		setPreference,
		setPalette,
		setPalettes,
		setInterface,
		setStyle,
		setLook,
	};
}
