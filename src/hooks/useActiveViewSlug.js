import { useCallback, useMemo, useState } from '@wordpress/element';

import { parseTarget } from '../router/entityRouteReducer';

export const ACTIVE_VIEWS_KEY = 'cortext.activeViews';
export const VIEW_URL_PARAM = 'view';

function readRememberedSlugs() {
	try {
		const parsed = JSON.parse(
			window.localStorage.getItem( ACTIVE_VIEWS_KEY )
		);
		return parsed && typeof parsed === 'object' && ! Array.isArray( parsed )
			? parsed
			: {};
	} catch {
		return {};
	}
}

function rememberSlug( collectionId, slug ) {
	try {
		window.localStorage.setItem(
			ACTIVE_VIEWS_KEY,
			JSON.stringify( {
				...readRememberedSlugs(),
				[ collectionId ]: slug,
			} )
		);
	} catch {
		// Storage can be denied; the view stays on screen for this session.
	}
}

// The view this browser last showed for a collection, if it remembers one.
export function rememberedViewSlug( collectionId ) {
	const remembered = readRememberedSlugs()[ collectionId ];
	return typeof remembered === 'string' ? remembered : null;
}

// The address of the current page, opened on the given view.
export function viewUrl( slug ) {
	const url = new URL( window.location.href );
	url.searchParams.set( VIEW_URL_PARAM, slug );
	return url.toString();
}

// Whether the address is the collection's own page. A collection can also
// open in a peek over another document, whose address isn't its to change.
// Read at the time it's needed: a new collection's address only takes its
// slug after the first save.
function isRoutedDocument( collectionId ) {
	const path = new URLSearchParams( window.location.search ).get( 'p' );
	const target = parseTarget( ( path ?? '' ).replace( /^\//, '' ) );
	return target.kind === 'document' && target.id === Number( collectionId );
}

function initialSlug( collectionId, followsUrl ) {
	if ( ! followsUrl ) {
		return null;
	}
	const fromUrl = new URLSearchParams( window.location.search ).get(
		VIEW_URL_PARAM
	);
	if ( fromUrl ) {
		return fromUrl;
	}
	return rememberedViewSlug( collectionId );
}

// Which view is on screen. It belongs to the person looking, so it is never
// saved with the views: everyone opens on the first one. A collection's own
// page, when it is the page in the address, also opens the view in its
// `?view=` address, or else the one this browser last showed for that
// collection. A slug that no longer names a view falls back to the first
// when the views are read. Returns whether the address follows the view.
export default function useActiveViewSlug( collectionId, ownPage ) {
	const [ choice, setChoice ] = useState( null );
	const followsUrl = Boolean( ownPage ) && isRoutedDocument( collectionId );
	const startSlug = useMemo(
		() => initialSlug( collectionId, followsUrl ),
		[ collectionId, followsUrl ]
	);
	const activeSlug =
		choice?.collectionId === collectionId ? choice.slug : startSlug;

	const selectSlug = useCallback(
		( slug ) => {
			setChoice( { collectionId, slug } );
			if ( ! followsUrl ) {
				return;
			}
			rememberSlug( collectionId, slug );
			window.history.replaceState(
				window.history.state,
				'',
				viewUrl( slug )
			);
		},
		[ collectionId, followsUrl ]
	);

	return [ activeSlug, selectSlug, followsUrl ];
}
