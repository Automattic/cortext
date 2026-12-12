import apiFetch from '@wordpress/api-fetch';
import { store as coreStore } from '@wordpress/core-data';
import { useDispatch, useRegistry } from '@wordpress/data';
import { useCallback, useEffect, useState } from '@wordpress/element';

import { DOCUMENT_POST_TYPE } from '../collections';
import {
	afterDocumentTrash,
	applyInvalidationPack,
} from '../documents/invalidation';
import { notifySidebarTreeChanged } from '../hooks/sidebarTreeInvalidation';
import { isSyncedCollectionsEnabled } from './syncedSource';

const NO_SOURCES = [];

// Sources register on the server, so the list holds for the page.
let sourcesRequest = null;

function fetchSources() {
	if ( ! sourcesRequest ) {
		sourcesRequest = apiFetch( { path: '/cortext/v1/sources' } ).catch(
			() => {
				sourcesRequest = null;
				return NO_SOURCES;
			}
		);
	}
	return sourcesRequest;
}

/**
 * The sources a synced collection can sync from, as `{ type, name }`. Empty
 * while they load, and with the experiment off.
 *
 * @return {Array} The sources.
 */
export function useSyncedCollectionSources() {
	const enabled = isSyncedCollectionsEnabled();
	const [ sources, setSources ] = useState( NO_SOURCES );
	useEffect( () => {
		if ( ! enabled ) {
			return undefined;
		}
		let cancelled = false;
		fetchSources().then( ( list ) => {
			if ( ! cancelled && Array.isArray( list ) ) {
				setSources( list );
			}
		} );
		return () => {
			cancelled = true;
		};
	}, [ enabled ] );
	return enabled ? sources : NO_SOURCES;
}

/**
 * Creates a synced collection and resolves with its record, like creating any
 * other collection does. Its first sync starts when it opens.
 *
 * @return {Function} Takes `{ type, config }`.
 */
export function useCreateSyncedCollection() {
	const registry = useRegistry();
	const { invalidateResolution } = useDispatch( coreStore );
	return useCallback(
		async ( { type, config } ) => {
			const { id } = await apiFetch( {
				path: '/cortext/v1/sources/collections',
				method: 'POST',
				data: { type, config },
			} );
			const record = await registry
				.resolveSelect( coreStore )
				.getEntityRecord( 'postType', DOCUMENT_POST_TYPE, id );
			applyInvalidationPack( invalidateResolution, afterDocumentTrash );
			notifySidebarTreeChanged( { parentId: 0 } );
			return record;
		},
		[ invalidateResolution, registry ]
	);
}
