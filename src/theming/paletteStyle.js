import apiFetch from '@wordpress/api-fetch';
import { addQueryArgs } from '@wordpress/url';

import {
	getAppearanceState,
	subscribeToAppearanceState,
	updateAppearanceState,
} from './appearanceStore';

// The page prints the CSS for the palettes someone's documents show (see
// Themes::printed_palettes()). Any other palette's CSS is fetched when it's
// about to show, and palettes of their own made or edited since the page
// loaded get theirs from the editor. Either way it lands in `paletteCss`,
// which goes in a style element of its own in each document that shows
// Cortext: this one and every editor canvas.
const STYLE_ID = 'cortext-palette-css';

const pending = new Map();

function noop() {}

// Whether a palette's CSS is in the page already.
export function hasPaletteCss( id ) {
	return (
		( window.cortextBootstrap?.printedPalettes ?? [] ).includes( id ) ||
		id in getAppearanceState().paletteCss
	);
}

// Fetches the CSS of palettes the page doesn't have yet, in one request.
// Resolves once every one of them has arrived, or failed: a palette that
// couldn't load shows the default colors rather than holding things up.
export function loadPaletteCss( ids ) {
	const missing = [ ...new Set( ids ) ].filter(
		( id ) => id && ! hasPaletteCss( id ) && ! pending.has( id )
	);
	if ( missing.length ) {
		const request = apiFetch( {
			path: addQueryArgs( '/cortext/v1/palette-css', { ids: missing } ),
		} )
			.then( ( { css } ) => {
				updateAppearanceState( {
					paletteCss: { ...getAppearanceState().paletteCss, ...css },
				} );
			}, noop )
			.finally( () => missing.forEach( ( id ) => pending.delete( id ) ) );
		missing.forEach( ( id ) => pending.set( id, request ) );
	}
	return Promise.all( ids.map( ( id ) => pending.get( id ) ) ).then( noop );
}

function write( doc ) {
	let style = doc.getElementById( STYLE_ID );
	if ( ! style ) {
		style = doc.createElement( 'style' );
		style.id = STYLE_ID;
		doc.head.appendChild( style );
	}
	style.textContent = Object.values( getAppearanceState().paletteCss ).join(
		''
	);
}

// Keeps a document's palette CSS current. Returns a function that stops.
export function followPaletteCss( doc ) {
	let last = getAppearanceState().paletteCss;
	write( doc );
	return subscribeToAppearanceState( () => {
		const next = getAppearanceState().paletteCss;
		if ( next !== last ) {
			last = next;
			write( doc );
		}
	} );
}
