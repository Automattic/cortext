import { speak } from '@wordpress/a11y';
import { useCallback, useMemo, useRef, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';

import { flattenSubItems } from '../components/subItems';
import { fetchRemainingRows } from './fetchRemainingRows';
import { fetchRowsPage } from './usePublicRows';

export const SUB_ITEMS_ERROR = __( "Couldn't load sub-items.", 'cortext' );

const SUB_ITEMS_PER_REQUEST = 100;
const NO_ROWS = new Set();

// One parent per request, so every visitor asks for the same URL and caches
// can share the answer.
async function fetchSubItems( { url, query }, parentId ) {
	const args = {
		...query,
		parent: String( parentId ),
		per_page: SUB_ITEMS_PER_REQUEST,
	};
	const firstPage = await fetchRowsPage( url, { ...args, page: 1 } );
	const rest = await fetchRemainingRows(
		( page ) => fetchRowsPage( url, { ...args, page } ),
		Number( firstPage.totalPages ) || 1
	);
	return [ ...( firstPage.rows ?? [] ), ...rest ];
}

function withId( ids, id, isIn ) {
	const next = new Set( ids );
	if ( isIn ) {
		next.add( id );
	} else {
		next.delete( id );
	}
	return next;
}

/**
 * The sub-items a published table shows under its rows. The page brings the
 * top level; a row's sub-items are read the first time a visitor opens it.
 *
 * @param {?Object}  rowsInit How the view loads its rows, see DataView::rows_init().
 * @param {Object[]} rows     The page's top-level rows.
 * @return {{rows: Object[], subItems: ?Object}} The rows to show, and what
 *         their titles need to nest, or null in a flat view.
 */
export default function usePublicSubItems( rowsInit, rows ) {
	const isNested = rowsInit?.nested === true;
	const [ expandedIds, setExpandedIds ] = useState( NO_ROWS );
	const [ loadingIds, setLoadingIds ] = useState( NO_ROWS );
	const [ failedIds, setFailedIds ] = useState( NO_ROWS );
	const [ childrenByParent, setChildrenByParent ] = useState(
		() => new Map()
	);
	// Rows whose sub-items are here or on their way.
	const requestedRef = useRef( new Set() );

	const loadSubItems = useCallback(
		async ( id ) => {
			requestedRef.current.add( id );
			setFailedIds( ( ids ) => withId( ids, id, false ) );
			setLoadingIds( ( ids ) => withId( ids, id, true ) );
			try {
				const children = await fetchSubItems( rowsInit, id );
				setChildrenByParent( ( current ) =>
					new Map( current ).set( id, children )
				);
			} catch {
				// Closed again, so the arrow tries once more.
				requestedRef.current.delete( id );
				setExpandedIds( ( ids ) => withId( ids, id, false ) );
				setFailedIds( ( ids ) => withId( ids, id, true ) );
				speak( SUB_ITEMS_ERROR, 'assertive' );
			}
			setLoadingIds( ( ids ) => withId( ids, id, false ) );
		},
		[ rowsInit ]
	);

	const toggleRow = useCallback(
		( id ) => {
			const opens = ! expandedIds.has( id );
			setExpandedIds( ( ids ) => withId( ids, id, opens ) );
			if ( opens && ! requestedRef.current.has( id ) ) {
				loadSubItems( id );
			}
		},
		[ expandedIds, loadSubItems ]
	);

	return useMemo( () => {
		if ( ! isNested ) {
			return { rows, subItems: null };
		}
		const shown = flattenSubItems( rows, childrenByParent, expandedIds );
		return {
			rows: shown.rows,
			subItems: {
				depths: shown.depths,
				expandedIds,
				loadingIds,
				failedIds,
				toggleRow,
			},
		};
	}, [
		isNested,
		rows,
		childrenByParent,
		expandedIds,
		loadingIds,
		failedIds,
		toggleRow,
	] );
}
