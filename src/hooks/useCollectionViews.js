import apiFetch from '@wordpress/api-fetch';
import { useCallback, useEffect, useRef, useState } from '@wordpress/element';

import {
	createDefaultViewConfig,
	normalizeViewConfig,
	prepareViewConfigForStorage,
	viewConfigsEqual,
} from '../components/collectionViewConfig';
import { mergeViewConfigs } from '../components/mergeViewConfigs';

const CONFLICT_CODE = 'cortext_collection_views_changed';
// Each try starts from the views as just saved, so a second conflict in a row
// already takes someone saving at the very same moment.
export const MAX_SAVE_TRIES = 5;

function newSaveQueue() {
	return {
		isSaving: false,
		// The views on screen, and whether some change is still to be saved.
		local: null,
		isDirty: false,
		// The views and version last read from the server.
		base: null,
		version: undefined,
		// Slugs of the views someone changed here since then.
		touched: new Set(),
		// The views of a save that failed, which may still have landed.
		unanswered: null,
	};
}

// Remembers which views differ between two configs, by slug.
function markTouched( touched, previous, next ) {
	const before = new Map(
		previous.view_list.map( ( entry ) => [
			entry.slug,
			JSON.stringify( entry ),
		] )
	);
	next.view_list.forEach( ( entry ) => {
		if ( before.get( entry.slug ) !== JSON.stringify( entry ) ) {
			touched.add( entry.slug );
		}
	} );
}

// The views of a collection's own page. Another session can save the same
// views: a save names the version it started from, and when that is no longer
// the saved one, the changes made here are redone on top of it. `merge` tells
// what that did to them (see `mergeViewConfigs`).
export default function useCollectionViews( collectionId ) {
	const [ state, setState ] = useState( {
		viewConfig: createDefaultViewConfig(),
		isLoading: Boolean( collectionId ),
		error: null,
		saveError: null,
		merge: null,
	} );
	const requestIdRef = useRef( 0 );
	const saveQueueRef = useRef( newSaveQueue() );

	useEffect( () => {
		saveQueueRef.current = newSaveQueue();

		if ( ! collectionId ) {
			setState( {
				viewConfig: createDefaultViewConfig(),
				isLoading: false,
				error: null,
				saveError: null,
				merge: null,
			} );
			return undefined;
		}

		const requestId = ++requestIdRef.current;
		setState( ( current ) => ( {
			...current,
			isLoading: true,
			error: null,
		} ) );

		apiFetch( {
			path: `/cortext/v1/collections/${ collectionId }/views`,
		} )
			.then( ( body ) => {
				if ( requestId !== requestIdRef.current ) {
					return;
				}
				const loaded = normalizeViewConfig( body );
				Object.assign( saveQueueRef.current, {
					local: loaded,
					base: loaded,
					version: body?.version,
				} );
				setState( {
					viewConfig: loaded,
					isLoading: false,
					error: null,
					saveError: null,
					merge: null,
				} );
			} )
			.catch( ( error ) => {
				if ( requestId !== requestIdRef.current ) {
					return;
				}
				setState( {
					viewConfig: createDefaultViewConfig(),
					isLoading: false,
					error,
					saveError: null,
					merge: null,
				} );
			} );

		return undefined;
	}, [ collectionId ] );

	const flushSaveQueue = useCallback( async () => {
		const queue = saveQueueRef.current;
		if ( queue.isSaving || ! collectionId ) {
			return;
		}

		// A queue belongs to one collection: once another opens, this one
		// still finishes saving but no longer shows.
		const update = ( changes ) => {
			if ( saveQueueRef.current === queue ) {
				setState( ( current ) => ( { ...current, ...changes } ) );
			}
		};

		queue.isSaving = true;
		let tries = 0;
		while ( queue.isDirty ) {
			const sent = queue.local;
			const touchedBefore = queue.touched;
			queue.isDirty = false;
			queue.touched = new Set();
			tries += 1;

			try {
				const saved = await apiFetch( {
					path: `/cortext/v1/collections/${ collectionId }/views`,
					method: 'PUT',
					data: {
						...prepareViewConfigForStorage( sent ),
						version: queue.version,
					},
				} );
				tries = 0;
				queue.unanswered = null;
				queue.base = normalizeViewConfig( saved );
				queue.version = saved?.version;
				if ( ! queue.isDirty ) {
					queue.local = queue.base;
					update( { viewConfig: queue.base, saveError: null } );
				}
			} catch ( error ) {
				touchedBefore.forEach( ( slug ) => queue.touched.add( slug ) );
				const theirs = error?.data?.views;
				if (
					error?.code !== CONFLICT_CODE ||
					! theirs ||
					tries >= MAX_SAVE_TRIES
				) {
					queue.unanswered = sent;
					if ( ! queue.isDirty ) {
						update( { saveError: error } );
					}
					continue;
				}

				// A save whose answer got lost comes back as someone else's.
				const start =
					queue.unanswered &&
					viewConfigsEqual( queue.unanswered, theirs )
						? queue.unanswered
						: queue.base;
				const merge = mergeViewConfigs(
					start,
					queue.local,
					theirs,
					queue.touched
				);
				queue.base = normalizeViewConfig( theirs );
				queue.version = theirs.version;
				queue.local = normalizeViewConfig( merge.viewConfig );
				queue.isDirty = ! viewConfigsEqual( queue.local, queue.base );
				update( {
					viewConfig: queue.local,
					saveError: null,
					merge,
				} );
			}
		}
		queue.isSaving = false;
	}, [ collectionId ] );

	// `automatic` marks a change nobody asked for, such as dropping a deleted
	// property from the views: it never replaces someone's change.
	const saveViewConfig = useCallback(
		async ( nextViewConfig, { automatic = false } = {} ) => {
			const normalized = normalizeViewConfig( nextViewConfig );
			setState( ( current ) => ( {
				...current,
				viewConfig: normalized,
				saveError: null,
			} ) );

			if ( ! collectionId ) {
				return normalized;
			}

			const queue = saveQueueRef.current;
			if ( ! automatic && queue.local ) {
				markTouched( queue.touched, queue.local, normalized );
			}
			queue.local = normalized;
			queue.isDirty = true;
			void flushSaveQueue();

			return normalized;
		},
		[ collectionId, flushSaveQueue ]
	);

	return { ...state, saveViewConfig };
}
