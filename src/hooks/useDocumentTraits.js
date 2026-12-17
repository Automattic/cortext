import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import apiFetch from '@wordpress/api-fetch';

import { useDocumentTraitsInvalidation } from './documentTraitsInvalidation';

// First loads in flight by document, so the properties block and the inspector
// opening the same document share one. A refresh always asks again.
const inFlight = new Map();

// The memberships each document last loaded with. A block mounting again for
// the same document, as the properties block does each time History opens
// another version, shows them while it asks again, so its trait headers don't
// blink out. They aren't actionable until that request answers.
const lastLoaded = new Map();

function fetchTraits( documentId, fresh ) {
	if ( fresh ) {
		return apiFetch( {
			path: `/cortext/v1/documents/${ documentId }/traits`,
		} );
	}
	if ( ! inFlight.has( documentId ) ) {
		const request = apiFetch( {
			path: `/cortext/v1/documents/${ documentId }/traits`,
		} );
		inFlight.set( documentId, request );
		const forget = () => inFlight.delete( documentId );
		request.then( forget, forget );
	}
	return inFlight.get( documentId );
}

// Loads the collections a document belongs to from
// `GET /cortext/v1/documents/<id>/traits`. Returns the formatted
// `{ id, title, path, icon, singular_name }` summaries the trait headers and
// their property groups render, plus `refresh` to re-pull on demand. Trait
// writes update it with the memberships they return.
//
// Reads go through this one endpoint rather than the row's `crtxt_trait` term
// ids so callers get collection ids and labels in a single round trip, and so a
// write to the same endpoint can refresh the exact shape it just wrote.
export default function useDocumentTraits( documentId ) {
	const [ state, setState ] = useState( () => ( {
		documentId: documentId ?? null,
		collections: lastLoaded.get( documentId ) ?? [],
		isResolving: Boolean( documentId ),
		isInitialLoad: Boolean( documentId ),
		hasResolved: ! documentId,
		error: null,
	} ) );
	const requestIdRef = useRef( 0 );
	// The document whose memberships have already loaded or failed once. Until
	// then a request is the first load, not a refresh.
	const settledDocumentIdRef = useRef( null );

	const load = useCallback(
		( fresh = false ) => {
			if ( ! documentId ) {
				requestIdRef.current += 1;
				setState( {
					documentId: null,
					collections: [],
					isResolving: false,
					isInitialLoad: false,
					hasResolved: true,
					error: null,
				} );
				return;
			}
			const requestId = ++requestIdRef.current;
			// Memberships are actionable: keeping the previous response visible
			// during a refresh lets a just-removed collection continue accepting
			// edits. Clear them until this request establishes the current set.
			const isInitialLoad = settledDocumentIdRef.current !== documentId;
			setState( {
				documentId,
				collections: isInitialLoad
					? lastLoaded.get( documentId ) ?? []
					: [],
				isResolving: true,
				isInitialLoad,
				hasResolved: false,
				error: null,
			} );
			fetchTraits( documentId, fresh )
				.then( ( data ) => {
					if ( requestId !== requestIdRef.current ) {
						return;
					}
					settledDocumentIdRef.current = documentId;
					const collections = Array.isArray( data?.collections )
						? data.collections
						: [];
					lastLoaded.set( documentId, collections );
					setState( {
						documentId,
						collections,
						isResolving: false,
						isInitialLoad: false,
						hasResolved: true,
						error: null,
					} );
				} )
				.catch( ( error ) => {
					if ( requestId !== requestIdRef.current ) {
						return;
					}
					settledDocumentIdRef.current = documentId;
					setState( {
						documentId,
						collections: [],
						isResolving: false,
						isInitialLoad: false,
						hasResolved: false,
						error,
					} );
				} );
		},
		[ documentId ]
	);

	useEffect( () => {
		load();
	}, [ load ] );
	const refreshTraits = useCallback( () => load( true ), [ load ] );

	// A trait write answers with the new memberships: take them as they are,
	// without clearing the current ones or asking the server again.
	const applyWrite = useCallback(
		( collections ) => {
			requestIdRef.current += 1;
			settledDocumentIdRef.current = documentId;
			lastLoaded.set( documentId, collections );
			setState( {
				documentId,
				collections,
				isResolving: false,
				isInitialLoad: false,
				hasResolved: true,
				error: null,
			} );
		},
		[ documentId ]
	);
	useDocumentTraitsInvalidation( documentId, applyWrite );

	const isCurrentDocument = state.documentId === ( documentId ?? null );
	const isResolving = Boolean( documentId )
		? ! isCurrentDocument || state.isResolving
		: false;
	const hasResolved = isCurrentDocument && state.hasResolved;
	return {
		collections: isCurrentDocument
			? state.collections
			: lastLoaded.get( documentId ) ?? [],
		isResolving,
		// A request for a document that has not answered yet. A refresh after a
		// membership change is not one.
		isInitialLoad: isCurrentDocument
			? state.isInitialLoad
			: Boolean( documentId ),
		hasResolved,
		isUnknown: Boolean( documentId ) && ! hasResolved,
		error: isCurrentDocument ? state.error : null,
		refresh: refreshTraits,
	};
}
