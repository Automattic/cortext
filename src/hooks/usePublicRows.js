import { useEffect, useRef, useState } from '@wordpress/element';
import { addQueryArgs } from '@wordpress/url';

import { fetchRemainingRows } from './fetchRemainingRows';
import useSiteDay from './useSiteDay';
import { sortList } from '../utils/viewSorts';

const MANUAL_SORT_ID = 'manual';
const SYSTEM_SORT_FIELDS = new Set( [
	'title',
	'created_at',
	'modified_at',
	'created_by',
	'modified_by',
] );

export function isPublicSortSupported( sort, fields = [] ) {
	return sortList( sort ).every( ( { field: id } ) => {
		if ( id === MANUAL_SORT_ID || SYSTEM_SORT_FIELDS.has( id ) ) {
			return true;
		}

		const match = /^field-(\d+)$/.exec( id );
		if ( ! match ) {
			return false;
		}

		const fieldId = Number( match[ 1 ] );
		const field = fields.find( ( candidate ) => candidate?.id === fieldId );
		return field?.sortable === true;
	} );
}

const EMPTY_STATE = {
	data: [],
	fields: [],
	paginationInfo: { totalItems: 0, totalPages: 0 },
	isLoading: false,
};

function totalPagesNumber( value ) {
	const number = Number( value );
	return Number.isFinite( number ) && number >= 1 ? Math.floor( number ) : 1;
}

export function stateFromBody( body, rows = body.rows ) {
	return {
		data: Array.isArray( rows ) ? rows : [],
		fields: Array.isArray( body.fields ) ? body.fields : [],
		paginationInfo: {
			totalItems: Number( body.total ) || 0,
			totalPages: Number( body.totalPages ) || 0,
		},
		isLoading: false,
	};
}

// No nonce and no cookies. The rows are public, a cached page keeps an
// expired nonce, and core answers an expired nonce with a 403 even when
// there's no session. Without them the URL is the same for every visitor,
// so caches can share the response.
export async function fetchRowsPage( url, args ) {
	const response = await window.fetch( addQueryArgs( url, args ), {
		credentials: 'omit',
	} );
	if ( ! response.ok ) {
		throw new Error( `Rows request failed with ${ response.status }` );
	}
	return response.json();
}

// Loads the rows of a published view as the server planned them in
// `rowsInit` (see DataView::rows_init()). In `pages` mode the hook fetches
// the page asked for, starting from the page that came with the HTML. In
// `all` mode it loads every row of the view once and the browser pages them.
export default function usePublicRows( rowsInit, page = 1 ) {
	const mode = rowsInit?.mode;
	// A cached page can bring the rows of a day that's over.
	const embeddedPage =
		mode === 'pages' &&
		rowsInit.firstPage &&
		! ( rowsInit.firstPage.until * 1000 <= Date.now() )
			? rowsInit.firstPage
			: null;
	const day = useSiteDay( rowsInit?.daily === true );
	const [ state, setState ] = useState( () =>
		embeddedPage?.page === page
			? stateFromBody( embeddedPage )
			: { ...EMPTY_STATE, isLoading: Boolean( rowsInit ) }
	);
	const [ error, setError ] = useState( null );
	const [ attempt, setAttempt ] = useState( 0 );
	const skipFetchRef = useRef( embeddedPage?.page === page );
	const requestIdRef = useRef( 0 );
	const requestKey = mode === 'pages' ? page : mode;

	useEffect( () => {
		if ( skipFetchRef.current ) {
			skipFetchRef.current = false;
			return;
		}
		if ( ! rowsInit ) {
			setState( EMPTY_STATE );
			return;
		}

		const requestId = ++requestIdRef.current;
		const isCurrent = () => requestId === requestIdRef.current;
		const { url, query } = rowsInit;

		setState( ( prev ) => ( { ...prev, isLoading: true } ) );
		setError( null );

		async function loadRows() {
			try {
				if ( mode === 'pages' ) {
					const body = await fetchRowsPage( url, { ...query, page } );
					if ( isCurrent() ) {
						setState( stateFromBody( body ) );
					}
					return;
				}

				const firstPage = await fetchRowsPage( url, {
					...query,
					page: 1,
				} );
				if ( ! isCurrent() ) {
					return;
				}
				const remainingRows = await fetchRemainingRows(
					( nextPage ) =>
						fetchRowsPage( url, { ...query, page: nextPage } ),
					totalPagesNumber( firstPage.totalPages ),
					isCurrent
				);
				if ( isCurrent() ) {
					setState(
						stateFromBody( firstPage, [
							...( Array.isArray( firstPage.rows )
								? firstPage.rows
								: [] ),
							...remainingRows,
						] )
					);
				}
			} catch ( caught ) {
				// Keep what the visitor already had, so a failed page
				// doesn't empty the view.
				if ( isCurrent() ) {
					setState( ( prev ) => ( { ...prev, isLoading: false } ) );
					setError( caught );
				}
			}
		}

		loadRows();

		// A view that's gone, such as a tab the visitor left, stops loading.
		return () => {
			requestIdRef.current++;
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ rowsInit, requestKey, attempt, day ] );

	return {
		...state,
		error,
		retry: () => setAttempt( ( count ) => count + 1 ),
	};
}
