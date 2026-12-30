import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import { addQueryArgs } from '@wordpress/url';
import apiFetch from '@wordpress/api-fetch';

import { sanitizeCalculations } from '../components/tableCalculations';
import { filesFieldIdFromPreview } from '../components/fields/filesPreviewIds';
import { useCollectionRowsInvalidation } from './rowInvalidation';
import { fetchRemainingRows } from './fetchRemainingRows';
import useSiteDay from './useSiteDay';
import { isGroupableField } from '../utils/groupBuckets';
import { hasUsableFilterValue } from '../utils/filterConditions';
import { hasRelativeDates } from '../utils/relativeDates';
import { sortFromList, sortList } from '../utils/viewSorts';

// tech-debt.md#td-rows-not-in-core-data: collection views read rows from
// `/cortext/v1/rows`, outside core-data, so this hook manages its own fetch
// state, exposes a manual refresh() handle, and patches rows from saves.

const CLIENT_PER_PAGE = 100;
const MANUAL_SORT_ID = 'manual';

function serverFieldInfo( field ) {
	return {
		filterable: field.filterable === true,
		sortable: field.sortable === true,
		type:
			field.cortextFilterType ??
			field.cortextQueryType ??
			field.cortextFieldType ??
			field.cortextType ??
			field.type,
		operators: Array.isArray( field.operators )
			? field.operators
			: undefined,
	};
}

function fieldInfoMap( fields = [] ) {
	return new Map( fields.map( ( f ) => [ f.id, serverFieldInfo( f ) ] ) );
}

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
	return Math.min( 100, Math.floor( number ) );
}

function isServerSupportedSort( sort, fieldInfo ) {
	return sortList( sort ).every(
		( { field } ) =>
			field === MANUAL_SORT_ID ||
			fieldInfo.get( field )?.sortable === true
	);
}

// A grouped view needs its rows group by group, or DataViews opens a group
// each time a new value shows up in the page.
function isServerSupportedGroup( groupBy, fields ) {
	return (
		! groupBy?.field ||
		isGroupableField( fields.find( ( { id } ) => id === groupBy.field ) )
	);
}

function addGroupArgs( args, groupBy ) {
	if ( ! groupBy?.field ) {
		return;
	}
	args[ 'group[field]' ] = groupBy.field;
	args[ 'group[direction]' ] = groupBy.direction === 'desc' ? 'desc' : 'asc';
	if ( groupBy.granularity ) {
		args[ 'group[granularity]' ] = groupBy.granularity;
	}
	Object.entries( groupBy.range ?? {} ).forEach( ( [ key, number ] ) => {
		args[ `group[range][${ key }]` ] = number;
	} );
}

function viewForServer( view ) {
	if ( view?.sort?.field !== MANUAL_SORT_ID ) {
		return view;
	}
	return { ...( view ?? {} ), sort: null };
}

function filterInfo( filter, fieldInfo ) {
	return filter?.field ? fieldInfo.get( filter.field ) : undefined;
}

function booleanFilterValue( value ) {
	if ( value === true || value === 1 ) {
		return true;
	}
	if ( value === false || value === 0 || value === '' ) {
		return false;
	}
	if ( typeof value !== 'string' ) {
		return undefined;
	}

	const normalized = value.trim().toLowerCase();
	if ( [ '1', 'true', 'yes', 'on' ].includes( normalized ) ) {
		return true;
	}
	if ( [ '0', 'false', 'no', 'off' ].includes( normalized ) ) {
		return false;
	}
	return undefined;
}

function normalizeFilterForServer( filter, fieldInfo ) {
	const info = filterInfo( filter, fieldInfo );
	if (
		( info?.type === 'select' ||
			info?.type === 'multiselect' ||
			info?.type === 'person' ) &&
		( filter?.operator === 'isAny' || filter?.operator === 'isNone' ) &&
		filter.value !== undefined &&
		! Array.isArray( filter.value )
	) {
		return { ...filter, value: [ filter.value ] };
	}

	if (
		info?.type === 'select' &&
		( filter?.operator === 'is' || filter?.operator === 'isNot' ) &&
		Array.isArray( filter.value ) &&
		filter.value.length === 1
	) {
		return { ...filter, value: filter.value[ 0 ] };
	}

	if (
		info?.type !== 'checkbox' ||
		( filter?.operator !== 'is' && filter?.operator !== 'isNot' )
	) {
		return filter;
	}

	const value = booleanFilterValue( filter.value );
	if ( value === undefined ) {
		return filter;
	}

	const checked = filter.operator === 'is' ? value : ! value;
	const { value: _value, ...normalized } = filter;
	return {
		...normalized,
		operator: checked ? 'isChecked' : 'isUnchecked',
	};
}

function leafFilterResult( filter, fieldInfo ) {
	const info = filterInfo( filter, fieldInfo );
	if (
		! info?.filterable ||
		! filter?.operator ||
		! Array.isArray( info.operators ) ||
		! info.operators.includes( filter.operator )
	) {
		return { node: null, hasUnsupported: true };
	}

	if ( ! hasUsableFilterValue( filter ) ) {
		return { node: null, hasUnsupported: false };
	}

	return { node: filter, hasUnsupported: false };
}

function serverFilterNode( filter, fieldInfo ) {
	if ( ! filter || typeof filter !== 'object' ) {
		return { node: null, hasUnsupported: true };
	}

	const isGroup = Boolean( filter.relation || filter.filters );
	if ( ! isGroup ) {
		const normalized = normalizeFilterForServer( filter, fieldInfo );
		return leafFilterResult( normalized, fieldInfo );
	}

	const relation = String( filter.relation ?? 'AND' ).toUpperCase();
	if ( relation !== 'AND' && relation !== 'OR' ) {
		return { node: null, hasUnsupported: true };
	}
	if ( ! Array.isArray( filter.filters ) || filter.filters.length === 0 ) {
		return { node: null, hasUnsupported: true };
	}

	const children = [];
	let hasUnsupported = false;
	for ( const child of filter.filters ) {
		const result = serverFilterNode( child, fieldInfo );
		if ( result.node ) {
			children.push( result.node );
		}
		if ( result.hasUnsupported ) {
			hasUnsupported = true;
		}
	}

	// DataViews' final client pass only understands flat leaf filters.
	// Forward grouped filters only when the whole tree can run server-side.
	if ( hasUnsupported ) {
		return { node: null, hasUnsupported: true };
	}
	// Conditions without a value yet don't count, in either kind of group.
	if ( children.length === 0 ) {
		return { node: null, hasUnsupported: false };
	}
	return {
		node: { relation, filters: children },
		hasUnsupported: false,
	};
}

function serverFilterResult( filters, fieldInfo ) {
	if ( ! Array.isArray( filters ) ) {
		return { filters: [], hasUnsupported: false };
	}

	const supported = [];
	let hasUnsupported = false;
	for ( const filter of filters ) {
		const result = serverFilterNode( filter, fieldInfo );
		if ( result.node ) {
			supported.push( result.node );
		}
		if ( result.hasUnsupported ) {
			hasUnsupported = true;
		}
	}
	return { filters: supported, hasUnsupported };
}

function addValueArgs( args, prefix, value ) {
	if ( value === undefined ) {
		return;
	}
	if ( Array.isArray( value ) ) {
		value.forEach( ( item, i ) => {
			args[ `${ prefix }[value][${ i }]` ] = item;
		} );
		return;
	}
	args[ `${ prefix }[value]` ] = value;
}

function addFilterArgs( args, prefix, filter ) {
	if ( filter.relation && Array.isArray( filter.filters ) ) {
		args[ `${ prefix }[relation]` ] = filter.relation;
		filter.filters.forEach( ( child, i ) => {
			addFilterArgs( args, `${ prefix }[filters][${ i }]`, child );
		} );
		return;
	}

	args[ `${ prefix }[field]` ] = filter.field;
	args[ `${ prefix }[operator]` ] = filter.operator;
	addValueArgs( args, prefix, filter.value );
}

function buildClientQueryArgs( collectionId, filters, groupBy ) {
	const args = {
		trait: collectionId,
		context: 'edit',
		page: 1,
		per_page: CLIENT_PER_PAGE,
	};
	filters.forEach( ( filter, i ) => {
		addFilterArgs( args, `filters[${ i }]`, filter );
	} );
	addGroupArgs( args, groupBy );
	return args;
}

export function buildQueryArgs( collectionId, view, fields = [] ) {
	const fieldInfo = fieldInfoMap( fields );
	const serverView = { ...( view ?? {} ) };
	if ( ! isServerSupportedSort( view?.sort, fieldInfo ) ) {
		serverView.sort = sortFromList(
			sortList( view.sort ).filter( ( entry ) =>
				isServerSupportedSort( entry, fieldInfo )
			)
		);
	}
	if ( ! isServerSupportedGroup( view?.groupBy, fields ) ) {
		serverView.groupBy = null;
	}
	return buildServerQueryArgs(
		collectionId,
		viewForServer( serverView ),
		serverFilterResult( view?.filters, fieldInfo ).filters,
		fields
	);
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

function buildServerQueryArgs( collectionId, view, filters = [], fields = [] ) {
	const args = {
		trait: collectionId,
		context: 'edit',
		page: pageNumber( view?.page ),
		per_page: perPageNumber( view?.perPage ),
	};

	if ( view?.search ) {
		args.search = view.search;
	}

	if ( view?.sort?.field ) {
		args[ 'sort[field]' ] = view.sort.field;
		args[ 'sort[direction]' ] =
			view.sort.direction === 'desc' ? 'desc' : 'asc';
		sortList( view.sort )
			.slice( 1 )
			.forEach( ( { field, direction }, i ) => {
				args[ `sort[then][${ i }][field]` ] = field;
				args[ `sort[then][${ i }][direction]` ] = direction;
			} );
	}

	addGroupArgs( args, view?.groupBy );

	filters.forEach( ( filter, i ) => {
		addFilterArgs( args, `filters[${ i }]`, filter );
	} );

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
		previous.mode !== next.mode ||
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

export function buildQueryPlan(
	collectionId,
	view,
	fields = [],
	options = {}
) {
	const fieldInfo = fieldInfoMap( fields );
	const filterResult = serverFilterResult( view?.filters, fieldInfo );
	const hasServerGroups = isServerSupportedGroup( view?.groupBy, fields );
	const canUseServer =
		! options.forceClient &&
		isServerSupportedSort( view?.sort, fieldInfo ) &&
		hasServerGroups &&
		! filterResult.hasUnsupported;

	// A view that nests sub-items reads its top level here, and each open
	// row's sub-items apart. A collection without sub-items ignores it.
	const level = options.topLevel ? { parent: 0 } : {};

	if ( ! canUseServer ) {
		return {
			mode: 'client',
			isFilteredByServer: ! filterResult.hasUnsupported,
			args: {
				...buildClientQueryArgs(
					collectionId,
					filterResult.hasUnsupported ? [] : filterResult.filters,
					// A board and a calendar make groups of their own.
					hasServerGroups && ! options.forceClient
						? view?.groupBy
						: null
				),
				...level,
			},
		};
	}

	return {
		mode: 'server',
		isFilteredByServer: true,
		args: {
			...buildServerQueryArgs(
				collectionId,
				viewForServer( view ),
				filterResult.filters,
				fields
			),
			...level,
		},
	};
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
	const queryPlan = collectionId
		? buildQueryPlan( collectionId, view, fields, options )
		: null;
	const queryKey = collectionId
		? JSON.stringify( {
				args: queryPlan.args,
				mode: queryPlan.mode,
		  } )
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

		const activeQueryPlan = queryPlan;
		const nextSnapshot = {
			collectionId,
			mode: activeQueryPlan.mode,
			args: activeQueryPlan.args,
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
				const firstPage = await fetchRowsPage( activeQueryPlan.args );
				if ( requestId !== requestIdRef.current ) {
					return;
				}

				let body = firstPage;
				if ( activeQueryPlan.mode === 'client' ) {
					const totalPages = totalPagesNumber( firstPage.totalPages );
					const rows = Array.isArray( firstPage.rows )
						? [ ...firstPage.rows ]
						: [];
					const remainingRows = await fetchRemainingRows(
						( page ) =>
							fetchRowsPage( { ...activeQueryPlan.args, page } ),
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
				const requestedPage = pageNumber( activeQueryPlan.args.page );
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
						activeQueryPlan.mode === 'server' &&
						rows.length === 0 &&
						requestedPage > 1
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
		queryMode: queryPlan?.mode ?? 'client',
		isFilteredByServer: queryPlan?.isFilteredByServer ?? false,
		queryArgs: queryPlan?.args ?? null,
	};
}
