import { useSyncExternalStore } from '@wordpress/element';

import { COLLECTION_COLORS } from '../documents/collectionColor';

const NO_HUES = [];
let cache = { key: null, hues: NO_HUES };

// The palette's six hues for collections as colors, read from `<html>`, or
// none for a palette without them.
function readHues() {
	const style = window.getComputedStyle( document.documentElement );
	const hues = Array.from( { length: COLLECTION_COLORS }, ( _, index ) =>
		style.getPropertyValue( `--cortext-collection-${ index }` ).trim()
	);
	const key = hues.join( ',' );
	if ( key !== cache.key ) {
		cache = { key, hues: hues.every( Boolean ) ? hues : NO_HUES };
	}
	return cache.hues;
}

// The palette is stamped on `<html>` once its CSS is in.
function subscribe( onChange ) {
	const observer = new window.MutationObserver( onChange );
	observer.observe( document.documentElement, {
		attributes: true,
		attributeFilter: [ 'data-cortext-palette' ],
	} );
	return () => observer.disconnect();
}

export default function useCollectionHues() {
	return useSyncExternalStore( subscribe, readHues, () => NO_HUES );
}
