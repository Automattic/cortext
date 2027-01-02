import { useSyncExternalStore } from '@wordpress/element';

import { resolvePalette } from './variants';

// What the Appearance view shares with the rest of the app, outside React
// state so documents it doesn't render (the canvas iframes) can follow it:
//
// - `isOpen`: Appearance is showing, beside the app.
// - `isFromSettings`: it was opened from Settings, so that's where it goes back.
// - `isPreviewing`: the app is a small preview of itself beside the choices
//   that change it (see AppPreview).
// - `hasNothingToPreview`: there's no document yet, so a preview only has the
//   sample to show. Null until that's known.
// - `previewTarget`: the main area shows 'page' (what you were on) or
//   'sample' (the sample page) while it's open.
// - `previewScheme`: 'light' or 'dark' while someone works on that section,
//   so a dark palette shows even when Cortext is light. Null otherwise.
// - `pickedScheme`: the side the preview bar's light and dark switch shows,
//   whatever the mode. Null follows the mode. A side someone works on wins.
// - `previewPalettes`: palettes shown in place of the saved ones, by
//   scheme, while someone edits a palette of their own.
// - `published`: how readers see published documents: `mode` (`site` or
//   `cortext`), and with the Cortext look its `style`, `light` and `dark`.
// - `asPublished`: the document shows as readers see it, in the published
//   style and palettes, while the tool around it stays as it is. Appearance's
//   Readers tab turns it on.
// - `palettes`: every palette someone can pick, their own included.
// - `paletteCss`: CSS for palettes the page didn't print, by id: fetched
//   when they show, or made or edited since the page loaded.
const listeners = new Set();
let state = {
	isOpen: false,
	isFromSettings: false,
	isPreviewing: false,
	hasNothingToPreview: null,
	previewTarget: 'page',
	previewScheme: null,
	pickedScheme: null,
	previewPalettes: {},
	published: window.cortextBootstrap?.public ?? { mode: 'cortext' },
	asPublished: false,
	palettes: window.cortextBootstrap?.palettes ?? [],
	paletteCss: {},
};

export function getAppearanceState() {
	return state;
}

export function updateAppearanceState( patch ) {
	state = { ...state, ...patch };
	listeners.forEach( ( listener ) => listener() );
}

export function subscribeToAppearanceState( listener ) {
	listeners.add( listener );
	return () => listeners.delete( listener );
}

export function useAppearanceState() {
	return useSyncExternalStore(
		subscribeToAppearanceState,
		getAppearanceState
	);
}

// The preview shows the sample document in place of the one that's open.
export function isSampleShown( {
	isPreviewing,
	hasNothingToPreview,
	previewTarget,
} ) {
	return (
		isPreviewing && ( hasNothingToPreview || previewTarget === 'sample' )
	);
}

export function findPalette( id ) {
	return resolvePalette( state.palettes, id );
}
