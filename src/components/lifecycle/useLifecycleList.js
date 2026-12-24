import { useCallback, useEffect, useMemo, useState } from '@wordpress/element';

import computeCascadeRoots from '../computeCascadeRoots';
import useDelayedFlag, {
	SKELETON_MIN_VISIBLE_MS,
} from '../../hooks/useDelayedFlag';

export const EMPTY_COUNTS = Object.freeze( { total: 0 } );

export function optionalTitleText( title ) {
	if ( typeof title === 'string' && title.trim() ) {
		return title.trim();
	}
	return title?.rendered?.trim() || title?.raw?.trim() || '';
}

export function buildBreadcrumb( record, ancestorById ) {
	const ancestors = [];
	let current = record.parent ? ancestorById.get( record.parent ) : null;
	const seen = new Set( [ record.id ] );
	while ( current && ! seen.has( current.id ) ) {
		seen.add( current.id );
		const title = optionalTitleText( current.title );
		if ( title ) {
			ancestors.unshift( {
				id: current.id,
				title,
				icon: current.meta?.cortext_document_icon ?? '',
			} );
		}
		current = current.parent ? ancestorById.get( current.parent ) : null;
	}
	return ancestors;
}

/**
 * The documents a listed one can have hung from: the ones retired with it, in
 * the list themselves, and the pages still in the tree, which each document
 * brings as `ancestors`.
 *
 * @param {Object[]} documents Documents in the lifecycle list.
 * @return {Map<number, Object>} Records by id.
 */
export function ancestorsById( documents ) {
	const map = new Map();
	documents.forEach( ( document ) => {
		map.set( document.id, document );
		document.ancestors?.forEach( ( page ) => map.set( page.id, page ) );
	} );
	return map;
}

/**
 * List state of a lifecycle view: the last good result, the cascade roots, and
 * the busy and error state of the item being acted on.
 *
 * @param {Object}   documentsState Lifecycle document query state.
 * @param {string[]} markerKeys     Cascade marker meta keys. Pass a stable
 *                                  reference.
 */
export default function useLifecycleList( documentsState, markerKeys ) {
	const {
		documents,
		isLoading: isResolving,
		error,
		hasResolved,
	} = documentsState;
	const [ rowError, setRowError ] = useState( null );
	const [ busyId, setBusyId ] = useState( null );
	const [ cachedDocuments, setCachedDocuments ] = useState( [] );
	const [ hasCache, setHasCache ] = useState( false );

	useEffect( () => {
		if ( ! error && hasResolved && Array.isArray( documents ) ) {
			setCachedDocuments( documents );
			setHasCache( true );
		}
	}, [ documents, error, hasResolved ] );

	const visibleDocuments =
		hasResolved && Array.isArray( documents ) ? documents : cachedDocuments;

	const ancestorById = useMemo(
		() => ancestorsById( visibleDocuments ),
		[ visibleDocuments ]
	);

	// Roots are documents with no marker, plus documents whose marker points
	// at a parent that's no longer in this list.
	const { roots, descendantCountById, descendantsById } = useMemo(
		() => computeCascadeRoots( visibleDocuments, markerKeys ),
		[ markerKeys, visibleDocuments ]
	);

	const runRowAction = useCallback(
		async ( record, action, fallbackMessage ) => {
			setRowError( null );
			setBusyId( record.id );
			try {
				await action();
			} catch ( nextError ) {
				// Without a message, the action reported its own failure.
				if ( fallbackMessage ) {
					setRowError( {
						id: record.id,
						message: nextError?.message ?? fallbackMessage,
					} );
				}
			} finally {
				setBusyId( null );
			}
		},
		[]
	);

	const isLoading = isResolving && ! hasCache;
	const showSkeleton = useDelayedFlag(
		isLoading,
		120,
		SKELETON_MIN_VISIBLE_MS
	);

	return {
		ancestorById,
		busyId,
		descendantCountById,
		descendantsById,
		hasError: Boolean( error && ! hasCache ),
		isLoading,
		roots,
		rowError,
		runRowAction,
		showSkeleton,
	};
}
