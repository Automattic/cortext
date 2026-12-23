// Keeps a synced collection up to date with its source. A sync runs on the
// server a tick at a time; this asks for ticks until it's done, one loop per
// collection however many panes show it, then refreshes what the sync
// changed.

import apiFetch from '@wordpress/api-fetch';
import { store as coreStore } from '@wordpress/core-data';
import { dispatch, select } from '@wordpress/data';
import {
	useCallback,
	useEffect,
	useSyncExternalStore,
} from '@wordpress/element';

import {
	DOCUMENT_POST_TYPE,
	buildFieldListQuery,
	collectionFieldIds,
} from '../collections';
import { notifyCollectionRowsChanged } from '../hooks/rowInvalidation';
import { tickUntilDone } from '../utils/tickLoop';
import { getSyncedSource } from './syncedSource';

// How long after a sync opening the collection again leaves it be, at the
// least, when the source goes stale sooner. Keeps a failing source from
// being asked again on every render.
const MIN_AUTO_SYNC_GAP_MS = 60 * 1000;

const IDLE = Object.freeze( {
	isSyncing: false,
	isWaiting: false,
	error: null,
	syncedAt: '',
} );

// Waits shorter than this don't show: they're over before they're read.
const SHOWN_WAIT_SECONDS = 10;

// What each collection's sync is doing, by collection ID.
const states = new Map();
// The loop running for each collection, by collection ID.
const runs = new Map();
// When this tab last started a sync of each collection, by collection ID.
const attempts = new Map();
const listeners = new Set();

function setState( collectionId, patch ) {
	states.set( collectionId, {
		...( states.get( collectionId ) ?? IDLE ),
		...patch,
	} );
	listeners.forEach( ( listener ) => listener() );
}

function subscribe( listener ) {
	listeners.add( listener );
	return () => listeners.delete( listener );
}

/**
 * Whether opening a synced collection should sync it: it never synced, or its
 * last sync is older than the source says rows stay current for. Not when
 * the connection it syncs with is gone.
 *
 * @param {?Object} source `cortext_source` of the collection.
 * @param {number}  now    Current time in milliseconds.
 * @return {boolean} True when it should sync.
 */
export function shouldSyncOnOpen( source, now = Date.now() ) {
	if ( ! source?.can_sync ) {
		return false;
	}
	const syncedAt = Date.parse( source.synced_at ?? '' );
	if ( Number.isNaN( syncedAt ) ) {
		return true;
	}
	const staleAfter = Number( source.stale_after ) || 0;
	return staleAfter > 0 && now - syncedAt >= staleAfter * 1000;
}

// Whether this tab synced the collection too recently to do it again on
// its own.
function attemptedRecently( collectionId, source, now ) {
	const last = attempts.get( collectionId );
	if ( last === undefined ) {
		return false;
	}
	const gap = Math.max(
		MIN_AUTO_SYNC_GAP_MS,
		( Number( source?.stale_after ) || 0 ) * 1000
	);
	return now - last < gap;
}

// Reads the collection again, with its fields, and the rows of every view
// of it when the sync changed any.
function refreshAfterSync( collectionId, result ) {
	const { invalidateResolution } = dispatch( coreStore );
	invalidateResolution( 'getEntityRecord', [
		'postType',
		DOCUMENT_POST_TYPE,
		collectionId,
	] );
	if ( ! result ) {
		return;
	}
	// A sync can add properties and select options. New properties change
	// the collection's field list, so its new query reads them; options
	// change fields already listed. The record read here is the one from
	// before the sync until it reads again, so this is the query in use.
	const fieldIds = collectionFieldIds(
		select( coreStore ).getEntityRecord(
			'postType',
			DOCUMENT_POST_TYPE,
			collectionId
		)
	);
	if ( fieldIds.length > 0 ) {
		invalidateResolution( 'getEntityRecords', [
			'postType',
			'crtxt_field',
			buildFieldListQuery( fieldIds ),
		] );
	}
	const counts = result.counts ?? {};
	if ( counts.created || counts.updated || counts.trashed || counts.left ) {
		notifyCollectionRowsChanged( collectionId );
	}
}

/**
 * Syncs a synced collection, or joins the sync already running for it. A full
 * sync asked for while another runs starts once that one ends.
 *
 * @param {number}  collectionId   Collection ID.
 * @param {Object}  [options]
 * @param {boolean} [options.full] Whether to go through everything the
 *                                 source has, taking out rows it deleted.
 * @return {Promise<Object>} The last tick's `{ done, synced_at, counts }`.
 */
export function syncCollection( collectionId, { full = false } = {} ) {
	const id = Number( collectionId );
	const running = runs.get( id );
	if ( running && ( ! full || running.full ) ) {
		return running.promise;
	}

	const start = running
		? running.promise.catch( () => {} )
		: Promise.resolve();
	attempts.set( id, Date.now() );
	setState( id, { isSyncing: true, error: null } );
	// A first sync of a big source runs many ticks, so what each one brings
	// in shows as it comes instead of all at the end.
	let shown = '';
	const showProgress = ( state ) => {
		const counts = JSON.stringify( state.counts ?? {} );
		if ( ! state.done && counts !== shown ) {
			shown = counts;
			refreshAfterSync( id, state );
		}
	};
	const promise = start
		.then( () =>
			tickUntilDone(
				{ done: false },
				{
					tick: () =>
						apiFetch( {
							path: `/cortext/v1/collections/${ id }/sync`,
							method: 'POST',
							data: { full },
						} ),
					isDone: ( state ) => state.done === true,
					onTick: showProgress,
					onWait: ( seconds ) =>
						setState( id, {
							isWaiting: seconds >= SHOWN_WAIT_SECONDS,
						} ),
				}
			)
		)
		.then(
			( result ) => {
				setState( id, {
					isSyncing: false,
					isWaiting: false,
					error: null,
					syncedAt: result.synced_at ?? '',
				} );
				refreshAfterSync( id, result );
				return result;
			},
			( error ) => {
				setState( id, {
					isSyncing: false,
					isWaiting: false,
					error,
				} );
				refreshAfterSync( id, null );
				throw error;
			}
		)
		.finally( () => {
			if ( runs.get( id )?.promise === promise ) {
				runs.delete( id );
			}
		} );
	runs.set( id, { promise, full } );
	return promise;
}

/**
 * A synced collection's sync: syncs it when it opens stale, and refreshes on
 * demand. Does nothing for other collections or with the experiment off.
 *
 * @param {?Object} collection Collection record with `cortext_source`.
 * @return {{isSyncing: boolean, isWaiting: boolean, error: ?string, syncedAt: string, refresh: Function}}
 *         Where the sync is at.
 */
export function useSourceSync( collection ) {
	const source = getSyncedSource( collection );
	const id = source ? Number( collection.id ) : null;
	const state = useSyncExternalStore(
		subscribe,
		() => ( id ? states.get( id ) : null ) ?? IDLE
	);

	useEffect( () => {
		const now = Date.now();
		if (
			id &&
			shouldSyncOnOpen( source, now ) &&
			! attemptedRecently( id, source, now )
		) {
			// The hook's state shows the error.
			syncCollection( id ).catch( () => {} );
		}
	}, [ id, source ] );

	const refresh = useCallback(
		( { full = false } = {} ) => {
			if ( id ) {
				syncCollection( id, { full } ).catch( () => {} );
			}
		},
		[ id ]
	);

	let error = null;
	if ( state.error ) {
		error = state.error.message || String( state.error );
	} else if ( ! state.syncedAt && ! state.isSyncing ) {
		error = source?.error || null;
	}

	return {
		isSyncing: state.isSyncing,
		isWaiting: state.isWaiting,
		error,
		syncedAt: state.syncedAt || source?.synced_at || '',
		refresh,
	};
}
