import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import { addQueryArgs } from '@wordpress/url';
import apiFetch from '@wordpress/api-fetch';

import { sanitizeCalculations } from '../components/tableCalculations';
import { filesFieldIdFromPreview } from '../components/fields/filesPreviewIds';
import { useCollectionRowsInvalidation } from './rowInvalidation';
import { fetchRemainingRows } from './fetchRemainingRows';
import useSiteDay from './useSiteDay';
import { usableFilters } from '../utils/filterTree';
import { hasRelativeDates } from '../utils/relativeDates';
import { sortFromList, sortList } from '../utils/viewSorts';

// tech-debt.md#td-rows-not-in-core-data: collection views read rows from
// `/cortext/v1/rows`, outside core-data, so this hook manages its own fetch
// state, exposes a manual refresh() handle, and patches rows from saves.

const MAX_PER_PAGE = 100;
// The most the server gives at once. Each request repeats the view's search,
// filters and sorts, so fewer of them load a big board sooner.
const LOAD_ALL_PER_PAGE = 200;
const MANUAL_SORT_ID = 'manual';

function pageNumber( value, fallback = 1 ) {
	const number = Number( value );
	return Number.isFinite( number ) && number >= 1
		? Math.floor( number )
		: fallback;
}

function perPageNumber( value, fallback = 25 ) {
	const number = Number( value );
	if ( ! Number.isFinite( number ) || number < 1 ) {
		return fallback;
	}
	return Math.min( MAX_PER_PAGE, Math.floor( number ) );
}

// What the server reads from the view: its sorts, filters and grouping. It
// leaves out what a property can't do anymore, and still runs a filter from
// before its property changed type.
function savedView( view, { grouped } ) {
	const sorts = sortList( view?.sort ).filter(
		( { field } ) => field !== MANUAL_SORT_ID
	);
	const filters = usableFilters( view?.filters );
	return {
		...( sorts.length > 0 ? { sort: sortFromList( sorts ) } : {} ),
		...( grouped && view?.groupBy?.field
			? {
					groupBy: {
						field: view.groupBy.field,
						direction:
							view.groupBy.direction === 'desc' ? 'desc' : 'asc',
						granularity: view.groupBy.granularity,
						range: view.groupBy.range,
					},
			  }
			: {} ),
		...( filters.length > 0 ? { filters } : {} ),
	};
}

// Builds the fields[] projection for the server. Return null when sending it
// would not trim the row payload: before the visibility seeder fills
// `view.fields`, or after it has selected every custom field. Grid/list can
// request layout-specific fields without adding them to the table columns.
// Sorting also keeps column reorders from changing the key.
function projectedFields( view, fields ) {
	if ( ! Array.isArray( view?.fields ) || view.fields.length === 0 ) {
		return null;
	}
	const requested = new Set( view.fields );
	const activeLayoutFields = view?.fieldsByType?.[ view?.type ];
	if ( Array.isArray( activeLayoutFields ) ) {
		activeLayoutFields.forEach( ( id ) => requested.add( id ) );
	}
	// Rows are grouped by their value even when that column is hidden.
	if ( view?.groupBy?.field ) {
		requested.add( view.groupBy.field );
	}
	// A card preview reads its files property even when that column is hidden.
	const previewFilesFieldId =
		view?.type !== 'table'
			? filesFieldIdFromPreview( view?.mediaField )
			: null;
	if ( previewFilesFieldId ) {
		requested.add( previewFilesFieldId );
	}
	const customFieldIds = fields
		.filter( ( f ) => typeof f?.id === 'string' && /^field-/.test( f.id ) )
		.map( ( f ) => f.id );
	const skipsCustomField = customFieldIds.some(
		( id ) => ! requested.has( id )
	);
	if ( ! skipsCustomField ) {
		return null;
	}
	return [ ...requested ].sort();
}

/**
 * The rows request of a view. The server searches, filters, sorts, groups
 * and pages, so the browser never needs a whole collection to show a part.
 *
 * @param {number}   collectionId       Collection.
 * @param {Object}   view               View, reconciled with `fields`.
 * @param {Object[]} [fields]           Fields as DataViews takes them.
 * @param {Object}   [options]
 * @param {boolean}  [options.loadAll]  Whether the layout shows every row at
 *                                      once and groups them itself, as boards
 *                                      and calendars do.
 * @param {boolean}  [options.topLevel] Whether sub-items are read apart. A
 *                                      collection without them ignores it.
 * @return {Object} Arguments of the rows endpoint.
 */
export function buildQueryArgs(
	collectionId,
	view,
	fields = [],
	{ loadAll = false, topLevel = false } = {}
) {
	const saved = savedView( view, { grouped: ! loadAll } );
	const args = {
		trait: collectionId,
		context: 'edit',
		page: loadAll ? 1 : pageNumber( view?.page ),
		per_page: loadAll ? LOAD_ALL_PER_PAGE : perPageNumber( view?.perPage ),
		...( topLevel ? { parent: 0 } : {} ),
		...( view?.search ? { search: view.search } : {} ),
		...( Object.keys( saved ).length > 0 ? { view: saved } : {} ),
	};
	if ( loadAll ) {
		return args;
	}

	const projection = projectedFields( view, fields );
	if ( projection ) {
		projection.forEach( ( key, i ) => {
			args[ `fields[${ i }]` ] = key;
		} );
	}

	const calculations = sanitizeCalculations( view?.calculations, fields );
	Object.entries( calculations )
		.sort( ( [ a ], [ b ] ) => a.localeCompare( b ) )
		.forEach( ( [ fieldId, calculation ] ) => {
			args[ `calculations[${ fieldId }]` ] = calculation;
		} );

	return args;
}

function customSchemaFieldIds( fields = [] ) {
	return fields
		.map( ( field ) => field?.id )
		.filter( ( id ) => typeof id === 'string' && /^field-/.test( id ) );
}

function projectionValues( args = {} ) {
	return Object.keys( args )
		.filter( ( key ) => /^fields\[\d+\]$/.test( key ) )
		.sort(
			( a, b ) =>
				Number( a.match( /\d+/ )?.[ 0 ] ?? 0 ) -
				Number( b.match( /\d+/ )?.[ 0 ] ?? 0 )
		)
		.map( ( key ) => args[ key ] );
}

function argsWithoutProjection( args = {} ) {
	return Object.fromEntries(
		Object.entries( args ).filter(
			( [ key ] ) => ! /^fields\[\d+\]$/.test( key )
		)
	);
}

function sameArgsExceptProjection( a, b ) {
	return (
		JSON.stringify( argsWithoutProjection( a ) ) ===
		JSON.stringify( argsWithoutProjection( b ) )
	);
}

function isNewFieldProjectionExpansion( previous, next ) {
	if (
		! previous ||
		previous.collectionId !== next.collectionId ||
		previous.refreshKey !== next.refreshKey ||
		! sameArgsExceptProjection( previous.args, next.args )
	) {
		return false;
	}

	const previousProjection = projectionValues( previous.args );
	const nextProjection = projectionValues( next.args );
	if (
		previousProjection.length === 0 ||
		nextProjection.length <= previousProjection.length
	) {
		return false;
	}

	const previousProjected = new Set( previousProjection );
	const nextProjected = new Set( nextProjection );
	if ( previousProjection.some( ( id ) => ! nextProjected.has( id ) ) ) {
		return false;
	}

	const previousFieldIds = new Set( previous.fieldIds );
	const addedProjectionIds = nextProjection.filter(
		( id ) => ! previousProjected.has( id )
	);
	return addedProjectionIds.every(
		( id ) => /^field-/.test( id ) && ! previousFieldIds.has( id )
	);
}

function totalPagesNumber( value ) {
	const number = Number( value );
	return Number.isFinite( number ) && number >= 1 ? Math.floor( number ) : 1;
}

// Shapes a `crtxt_document` REST record like a `/cortext/v1/rows` row, so a
// save response can stand in for the row until the next page read.
export function recordToRow( record ) {
	return {
		id: record.id,
		title: { raw: record.title?.raw, rendered: record.title?.raw },
		status: record.status,
		created_at: record.created_at,
		modified_at: record.modified_at,
		created_by: record.created_by,
		created_by_id: record.created_by_id,
		modified_by: record.modified_by,
		modified_by_id: record.modified_by_id,
		featured_media: record.featured_media,
		cover: record.cover,
		meta: {
			...( record.meta ?? {} ),
			...( record.cortext_hydrated_meta ?? {} ),
		},
	};
}

// Saved rows win over reads that started before the save returned: those
// reads may still hold the old value.
export function withRowsPatchedSince( rows, patches, since ) {
	if ( ! patches.some( ( patch ) => patch.seq > since ) ) {
		return rows;
	}
	return rows.map( ( row ) => {
		const patch = patches.find(
			( entry ) => entry.seq > since && entry.row.id === row.id
		);
		return patch ? { ...row, ...patch.row } : row;
	} );
}

export async function fetchRowsPage( args ) {
	return apiFetch( {
		path: addQueryArgs( '/cortext/v1/rows', args ),
	} );
}

export default function useCollectionRows(
	collectionId,
	view,
	fields = [],
	options = {}
) {
	const [ state, setState ] = useState( {
		data: [],
		collection: null,
		calculations: {},
		paginationInfo: { totalItems: 0, totalPages: 0 },
		lastValidPage: null,
		// How many reads have landed. Rows read apart from the page, like
		// sub-items, read again when it changes.
		loadSeq: 0,
		isLoading: false,
		hasResolved: false,
		error: null,
	} );
	const [ refreshKey, setRefreshKey ] = useState( 0 );

	const stateRef = useRef( state );
	stateRef.current = state;
	const requestIdRef = useRef( 0 );
	const querySnapshotRef = useRef( null );
	const loadedQueryKeyRef = useRef( null );
	const patchSeqRef = useRef( 0 );
	const patchesRef = useRef( [] );
	const day = useSiteDay(
		hasRelativeDates( view?.filters ) ||
			view?.groupBy?.granularity === 'relative'
	);
	const loadAll = options.loadAll === true;
	const queryArgs = collectionId
		? buildQueryArgs( collectionId, view, fields, options )
		: null;
	const queryKey = queryArgs
		? JSON.stringify( { args: queryArgs, loadAll } )
		: null;

	// tech-debt.md#td-rows-not-in-core-data: collection queries bypass core-data,
	// so callers bump this counter when other rows or computed values may have
	// changed.
	const refresh = useCallback( () => {
		setRefreshKey( ( key ) => key + 1 );
	}, [] );

	// Lets callers reorder/replace `data` locally for optimistic updates.
	// The next `refresh` (or any natural refetch) overwrites this with the
	// server's truth, so callers don't have to undo their own change on
	// success. They do have to revert on failure: `mutateRows(prevSnapshot)`.
	const mutateRows = useCallback( ( updater ) => {
		setState( ( prev ) => {
			const nextData =
				typeof updater === 'function' ? updater( prev.data ) : updater;
			if ( nextData === prev.data ) {
				return prev;
			}
			return { ...prev, data: nextData };
		} );
	}, [] );

	// Replaces a row with the record a save returned, so the view shows the
	// new value without waiting for a page read.
	const patchRow = useCallback( ( record ) => {
		const row = recordToRow( record );
		const seq = ++patchSeqRef.current;
		patchesRef.current = [
			...patchesRef.current.filter(
				( patch ) => patch.row.id !== row.id
			),
			{ seq, row },
		];
		setState( ( prev ) => {
			if ( ! prev.data.some( ( item ) => item.id === row.id ) ) {
				return prev;
			}
			return {
				...prev,
				data: prev.data.map( ( item ) =>
					item.id === row.id ? { ...item, ...row } : item
				),
			};
		} );
	}, [] );

	useCollectionRowsInvalidation( collectionId, refresh );

	useEffect( () => {
		if ( ! collectionId ) {
			querySnapshotRef.current = null;
			loadedQueryKeyRef.current = null;
			setState( ( prev ) => ( {
				data: [],
				collection: null,
				calculations: {},
				paginationInfo: { totalItems: 0, totalPages: 0 },
				lastValidPage: null,
				loadSeq: prev.loadSeq,
				isLoading: false,
				hasResolved: false,
				error: null,
			} ) );
			return undefined;
		}

		const nextSnapshot = {
			collectionId,
			args: queryArgs,
			fieldIds: customSchemaFieldIds( fields ),
			refreshKey: `${ refreshKey } ${ day }`,
		};
		const canReuseRows =
			stateRef.current.hasResolved &&
			isNewFieldProjectionExpansion(
				querySnapshotRef.current,
				nextSnapshot
			);
		querySnapshotRef.current = nextSnapshot;

		if ( canReuseRows ) {
			requestIdRef.current += 1;
			loadedQueryKeyRef.current = queryKey;
			setState( ( prev ) => ( {
				...prev,
				isLoading: false,
				hasResolved: true,
				error: null,
			} ) );
			return undefined;
		}

		const requestId = ++requestIdRef.current;
		const patchSeqAtStart = patchSeqRef.current;

		setState( ( prev ) => ( {
			...prev,
			lastValidPage: null,
			isLoading: true,
			hasResolved: false,
			error: null,
		} ) );

		async function loadRows() {
			try {
				const firstPage = await fetchRowsPage( queryArgs );
				if ( requestId !== requestIdRef.current ) {
					return;
				}

				let body = firstPage;
				if ( loadAll ) {
					const totalPages = totalPagesNumber( firstPage.totalPages );
					const rows = Array.isArray( firstPage.rows )
						? [ ...firstPage.rows ]
						: [];
					const remainingRows = await fetchRemainingRows(
						( page ) => fetchRowsPage( { ...queryArgs, page } ),
						totalPages,
						() => requestId === requestIdRef.current
					);
					if ( requestId !== requestIdRef.current ) {
						return;
					}
					rows.push( ...remainingRows );

					body = { ...firstPage, rows };
				}

				const patches = patchesRef.current;
				patchesRef.current = patches.filter(
					( patch ) => patch.seq > patchSeqAtStart
				);
				const rows = Array.isArray( body.rows ) ? body.rows : [];
				const requestedPage = pageNumber( queryArgs.page );
				loadedQueryKeyRef.current = queryKey;
				setState( ( prev ) => ( {
					data: withRowsPatchedSince(
						rows,
						patches,
						patchSeqAtStart
					),
					collection: body.collection ?? null,
					calculations:
						body.calculations &&
						typeof body.calculations === 'object' &&
						! Array.isArray( body.calculations )
							? body.calculations
							: {},
					paginationInfo: {
						totalItems: body.total ?? 0,
						totalPages: body.totalPages ?? 1,
					},
					// A page past the end comes back empty, for example after
					// its last row moved to Trash.
					lastValidPage:
						rows.length === 0 && requestedPage > 1
							? Math.min(
									requestedPage - 1,
									totalPagesNumber( body.totalPages )
							  )
							: null,
					loadSeq: prev.loadSeq + 1,
					isLoading: false,
					hasResolved: true,
					error: null,
				} ) );
			} catch ( error ) {
				if ( requestId !== requestIdRef.current ) {
					return;
				}
				// A failed refresh keeps the rows already on screen.
				if ( loadedQueryKeyRef.current === queryKey ) {
					setState( ( prev ) => ( {
						...prev,
						isLoading: false,
						hasResolved: true,
						error,
					} ) );
					return;
				}
				loadedQueryKeyRef.current = null;
				setState( ( prev ) => ( {
					data: [],
					collection: null,
					calculations: {},
					paginationInfo: { totalItems: 0, totalPages: 0 },
					lastValidPage: null,
					loadSeq: prev.loadSeq,
					isLoading: false,
					hasResolved: true,
					error,
				} ) );
			}
		}

		loadRows();

		return undefined;
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ collectionId, queryKey, refreshKey, day ] );

	return {
		...state,
		refresh,
		mutateRows,
		patchRow,
		queryArgs,
	};
}
