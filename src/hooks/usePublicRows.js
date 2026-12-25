import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import { addQueryArgs } from '@wordpress/url';

import {
	COLUMN_SIZE,
	nextPartArgs,
	placedFromBody,
	withPart,
} from './placedRows';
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
	columns: null,
	days: null,
	partsLoading: [],
	partsFailed: [],
};

export function stateFromBody( body, days ) {
	return {
		...EMPTY_STATE,
		...placedFromBody( body, days ),
		data: Array.isArray( body.rows ) ? body.rows : [],
		fields: Array.isArray( body.fields ) ? body.fields : [],
		paginationInfo: {
			totalItems: Number( body.total ) || 0,
			totalPages: Number( body.totalPages ) || 0,
		},
	};
}

function without( keys, key ) {
	return keys.filter( ( entry ) => entry !== key );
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

/**
 * Loads the rows of a published view as the server planned them in `rowsInit`
 * (see DataView::rows_init()): the page asked for, starting from the one that
 * came with the HTML, or a part of each column of a board, or the days a
 * calendar has on screen. The server takes the property that places them from
 * the view, never from here.
 *
 * @param {?Object} rowsInit       How the view loads its rows.
 * @param {number}  [page]         Page to show.
 * @param {Object}  [screen]       The days a calendar shows.
 * @param {string}  [screen.first] First day.
 * @param {string}  [screen.last]  Last day.
 * @return {Object} The rows and what is known of the rest.
 */
export default function usePublicRows( rowsInit, page = 1, screen = {} ) {
	const mode = rowsInit?.mode;
	const { first, last } = screen;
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
	const stateRef = useRef( state );
	stateRef.current = state;

	const args = {
		columns: { columns: { size: COLUMN_SIZE } },
		days: { days: { from: first, to: last } },
		pages: { page },
	}[ mode ];
	const requestKey = JSON.stringify( args );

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
		// The list of rows without a date stays while the days change.
		const undated = stateRef.current.days?.undatedLoaded;
		const days = args.days && {
			...args.days,
			...( undated ? { undated } : {} ),
		};

		setState( ( prev ) => ( {
			...prev,
			isLoading: true,
			partsLoading: [],
			partsFailed: [],
		} ) );
		setError( null );

		async function loadRows() {
			try {
				const body = await fetchRowsPage( url, {
					...query,
					...args,
					...( days ? { days } : {} ),
				} );
				if ( isCurrent() ) {
					setState( stateFromBody( body, days ) );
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

	// Loads the next part of a column, of a day's list or of the rows without a
	// date.
	const loadMore = useCallback(
		async ( key ) => {
			const { isLoading, partsLoading } = stateRef.current;
			const part = nextPartArgs( stateRef.current, key );
			if ( ! part || isLoading || partsLoading.includes( key ) ) {
				return;
			}
			const requestId = requestIdRef.current;
			const setPart = ( changes ) =>
				setState( ( prev ) => ( {
					...prev,
					partsLoading: without( prev.partsLoading, key ),
					partsFailed: without( prev.partsFailed, key ),
					...changes( prev ),
				} ) );
			setPart( ( prev ) => ( {
				partsLoading: [ ...prev.partsLoading, key ],
			} ) );
			try {
				const body = await fetchRowsPage( rowsInit.url, {
					...rowsInit.query,
					...part,
				} );
				if ( requestId === requestIdRef.current ) {
					setPart( ( prev ) => withPart( prev, body, part, key ) );
				}
			} catch {
				if ( requestId === requestIdRef.current ) {
					setPart( ( prev ) => ( {
						partsFailed: [ ...prev.partsFailed, key ],
					} ) );
				}
			}
		},
		[ rowsInit ]
	);

	return {
		...state,
		error,
		retry: () => setAttempt( ( count ) => count + 1 ),
		loadMore,
	};
}
