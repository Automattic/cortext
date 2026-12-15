import apiFetch from '@wordpress/api-fetch';
import { useCallback, useEffect, useState } from '@wordpress/element';

const LEGACY_STORAGE_KEY = 'cortext.colorScheme';
const VALUES = [ 'auto', 'light', 'dark' ];
const CHANGED_EVENT = 'cortext:color-scheme-changed';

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

// Stamps the theme and resolved scheme on a document's `<html>`, which the
// theme CSS keys off. The editor canvas iframe gets the same stamp.
export function applyAppearance( doc, theme, resolved ) {
	doc.documentElement.setAttribute( 'data-cortext-theme', theme );
	doc.documentElement.setAttribute( 'data-cortext-scheme', resolved );
}

function save( theme, colorScheme ) {
	return apiFetch( {
		path: '/wp/v2/users/me',
		method: 'POST',
		data: { meta: { cortext_appearance: { theme, colorScheme } } },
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
	save( appearance.theme, appearance.colorScheme ).then( () => {
		try {
			window.localStorage.removeItem( LEGACY_STORAGE_KEY );
		} catch {
			// Storage denied; the account copy wins from now on anyway.
		}
	}, noop );
}

function noop() {}

// Single source of truth for the theme and color scheme. The PHP bootstrap
// (see Cortext\Theming\Preferences) stamps both on `<html>` before React
// mounts to avoid a flash; this hook takes over after mount, listens for
// system-preference changes while in 'auto', and saves picks to the user's
// account.
export default function useAppearance() {
	const theme = window.cortextBootstrap?.appearance?.theme ?? 'cortext';
	const [ preference, setPreferenceState ] = useState( () => {
		const seeded = window.cortextBootstrap?.appearance?.colorScheme;
		return VALUES.includes( seeded ) ? seeded : 'auto';
	} );
	const [ resolved, setResolved ] = useState( () =>
		resolveScheme( preference )
	);

	useEffect( () => {
		migrateLegacyScheme( window.cortextBootstrap?.appearance );
	}, [] );

	useEffect( () => {
		const next = resolveScheme( preference );
		setResolved( next );
		applyAppearance( document, theme, next );

		if ( preference !== 'auto' || ! window.matchMedia ) {
			return undefined;
		}
		const mq = window.matchMedia( '(prefers-color-scheme: dark)' );
		const onChange = () => {
			const scheme = resolveScheme( 'auto' );
			setResolved( scheme );
			applyAppearance( document, theme, scheme );
		};
		mq.addEventListener( 'change', onChange );
		return () => mq.removeEventListener( 'change', onChange );
	}, [ theme, preference ] );

	// Several pickers use this hook (the sidebar menu, the tour's welcome);
	// a pick in one moves them all.
	useEffect( () => {
		const onChanged = ( event ) => setPreferenceState( event.detail );
		window.addEventListener( CHANGED_EVENT, onChanged );
		return () => window.removeEventListener( CHANGED_EVENT, onChanged );
	}, [] );

	const setPreference = useCallback(
		( value ) => {
			if ( ! VALUES.includes( value ) ) {
				return;
			}
			setPreferenceState( value );
			window.dispatchEvent(
				new CustomEvent( CHANGED_EVENT, { detail: value } )
			);
			// Pickers that mount later seed from the bootstrap.
			if ( window.cortextBootstrap?.appearance ) {
				window.cortextBootstrap.appearance.colorScheme = value;
			}
			// A failed save keeps the pick for this session; the next load
			// shows whatever the account last stored.
			save( theme, value ).catch( noop );
		},
		[ theme ]
	);

	return {
		theme,
		preference,
		resolved,
		setPreference,
	};
}
