import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import apiFetch from '@wordpress/api-fetch';
import { store as coreStore } from '@wordpress/core-data';
import { useSelect } from '@wordpress/data';

import { DOCUMENT_POST_TYPE } from '../collections';
import { notifyCollectionRowsChanged } from './rowInvalidation';

// Reads and writes what a collection is a kind of through
// `/cortext/v1/documents/<id>/kind-of`.
//
// Making a collection a kind of another one brings its documents into that
// other collection a batch per request, so a write repeats the PUT while the
// server reports documents left. A link whose documents never finished (the
// tab closed halfway) carries on as soon as someone who can edit the
// collection loads it; otherwise the server's heartbeat finishes it.
export default function useCollectionKindOf( collectionId ) {
	const [ state, setState ] = useState( {
		collections: [],
		remaining: 0,
		isResolving: true,
		isSaving: false,
		error: null,
	} );
	// Bumped on every load and write, so a response that arrives after a
	// newer one started (or after the collection changed) is dropped.
	const runRef = useRef( 0 );
	// Set when the load finds documents left behind, until they're picked up.
	const shouldResumeRef = useRef( false );
	const canEdit = useSelect(
		( select ) =>
			select( coreStore ).canUser( 'update', {
				kind: 'postType',
				name: DOCUMENT_POST_TYPE,
				id: collectionId,
			} ) === true,
		[ collectionId ]
	);
	const path = `/cortext/v1/documents/${ collectionId }/kind-of`;

	const setKindOf = useCallback(
		async ( collectionIds ) => {
			const run = ++runRef.current;
			shouldResumeRef.current = false;
			setState( ( current ) => ( {
				...current,
				isSaving: true,
				error: null,
			} ) );
			// Set once a batch lands, so the views refresh even when a later
			// batch fails.
			let hasWritten = false;
			try {
				let data;
				do {
					data = await apiFetch( {
						path,
						method: 'PUT',
						data: { collection_ids: collectionIds },
					} );
					hasWritten = true;
					if ( run !== runRef.current ) {
						return;
					}
					const { collections, remaining } = data;
					setState( ( current ) => ( {
						...current,
						collections,
						remaining,
					} ) );
				} while ( data.remaining > 0 );

				setState( ( current ) => ( { ...current, isSaving: false } ) );
			} catch ( error ) {
				if ( run !== runRef.current ) {
					return;
				}
				setState( ( current ) => ( {
					...current,
					isSaving: false,
					error,
				} ) );
			} finally {
				// The documents that joined now show in the other collection's
				// views too.
				if ( hasWritten ) {
					notifyCollectionRowsChanged();
				}
			}
		},
		[ path ]
	);

	useEffect( () => {
		const run = ++runRef.current;
		shouldResumeRef.current = false;
		setState( {
			collections: [],
			remaining: 0,
			isResolving: true,
			isSaving: false,
			error: null,
		} );
		apiFetch( { path } )
			.then( ( { collections, remaining } ) => {
				if ( run !== runRef.current ) {
					return;
				}
				shouldResumeRef.current = remaining > 0;
				setState( {
					collections,
					remaining,
					isResolving: false,
					isSaving: false,
					error: null,
				} );
			} )
			.catch( ( error ) => {
				if ( run !== runRef.current ) {
					return;
				}
				setState( ( current ) => ( {
					...current,
					isResolving: false,
					error,
				} ) );
			} );

		return () => {
			runRef.current += 1;
		};
	}, [ path ] );

	// Someone who can only read the collection would get a 403 here.
	const { collections, isResolving } = state;
	useEffect( () => {
		if ( ! canEdit || isResolving || ! shouldResumeRef.current ) {
			return;
		}
		shouldResumeRef.current = false;
		setKindOf( collections.map( ( { id } ) => id ) );
	}, [ canEdit, isResolving, collections, setKindOf ] );

	return { ...state, setKindOf };
}
