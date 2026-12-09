import { useRef } from '@wordpress/element';

import { PEEK_SEARCH_PARAM } from './peekSearch';

export const ROW_SOURCE_COLLECTION_SEARCH_PARAM = 'collection';
export const ROW_SOURCE_DOCUMENT_SEARCH_PARAM = 'collectionRow';

function normalizeCollectionId( value ) {
	const id = Number( value );
	return Number.isInteger( id ) && id > 0 ? id : null;
}

// Use the URL hint only while it is one of the row's active memberships. The
// locator supplies those memberships; a stale/deleted query parameter falls
// back deterministically to the first active collection.
export function activeRowSourceCollectionId( activeIds, requestedId ) {
	const ids = Array.isArray( activeIds )
		? activeIds
				.map( normalizeCollectionId )
				.filter(
					( id, index, all ) => id && all.indexOf( id ) === index
				)
		: [];
	const requested = normalizeCollectionId( requestedId );
	return requested && ids.includes( requested )
		? requested
		: ids[ 0 ] ?? null;
}

// The collection whose fields head a row: the URL hint while it is active,
// and otherwise the one the row fell back to, for as long as that stays
// active, so a trait added ahead of it in the list doesn't take its place and
// reload the properties.
export function useRowSourceCollectionId( documentId, activeIds, requestedId ) {
	const fallbackRef = useRef( { documentId: null, collectionId: null } );
	const kept =
		fallbackRef.current.documentId === documentId
			? fallbackRef.current.collectionId
			: null;
	const collectionId = activeRowSourceCollectionId(
		activeIds,
		requestedId ?? kept
	);
	fallbackRef.current = { documentId, collectionId };
	return collectionId;
}

// Navigations that keep the current search (`search: true` or an updater that
// spreads it) carry the hint along. Scope it to the row that created it so a
// later row cannot accidentally inherit the same collection context.
export function rowSourceCollectionHint( search, documentId ) {
	const hintedDocumentId = normalizeCollectionId(
		search?.[ ROW_SOURCE_DOCUMENT_SEARCH_PARAM ]
	);
	return hintedDocumentId === normalizeCollectionId( documentId )
		? search?.[ ROW_SOURCE_COLLECTION_SEARCH_PARAM ]
		: null;
}

// TanStack's search updater keeps unrelated query state while setting (or
// explicitly clearing) the source context for a full-page row navigation.
// The row is a new page, so the peek doesn't come along unless it's pinned.
export function rowSourceCollectionSearch( documentId, collectionId ) {
	const normalizedDocumentId = normalizeCollectionId( documentId );
	const normalizedId = normalizeCollectionId( collectionId );
	return ( current = {} ) => {
		const next = { ...current };
		delete next[ PEEK_SEARCH_PARAM ];
		if ( normalizedDocumentId && normalizedId ) {
			next[ ROW_SOURCE_COLLECTION_SEARCH_PARAM ] = normalizedId;
			next[ ROW_SOURCE_DOCUMENT_SEARCH_PARAM ] = normalizedDocumentId;
		} else {
			delete next[ ROW_SOURCE_COLLECTION_SEARCH_PARAM ];
			delete next[ ROW_SOURCE_DOCUMENT_SEARCH_PARAM ];
		}
		return next;
	};
}
