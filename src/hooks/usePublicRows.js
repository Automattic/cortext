import { useEffect, useRef, useState } from '@wordpress/element';
import { addQueryArgs } from '@wordpress/url';
import apiFetch from '@wordpress/api-fetch';

const MANUAL_SORT_ID = 'manual';
const PUBLIC_PER_PAGE = 100;
const SYSTEM_SORT_FIELDS = new Set( [ 'title', 'created_at', 'modified_at' ] );
const SORTABLE_FIELD_TYPES = new Set( [
	'text',
	'email',
	'phone',
	'url',
	'place',
	'number',
	'date',
	'datetime',
	'checkbox',
	'select',
] );

export function isPublicSortSupported( sort, fields = [] ) {
	if ( ! sort?.field ) {
		return true;
	}
	if ( sort.field === MANUAL_SORT_ID ) {
		return true;
	}
	if ( SYSTEM_SORT_FIELDS.has( sort.field ) ) {
		return true;
	}

	const match = /^field-(\d+)$/.exec( sort.field );
	if ( ! match ) {
		return false;
	}

	const fieldId = Number( match[ 1 ] );
	const field = fields.find( ( candidate ) => candidate?.id === fieldId );
	return SORTABLE_FIELD_TYPES.has( field?.type );
}

// Shapes a saved sort or groupBy for the rows endpoint, or null when the
// server can't order by that field.
function orderForServer( order, fields = [] ) {
	if (
		! order?.field ||
		order.field === MANUAL_SORT_ID ||
		! isPublicSortSupported( order, fields )
	) {
		return null;
	}

	return {
		field: order.field,
		direction: order.direction === 'desc' ? 'desc' : 'asc',
	};
}

export function buildQueryArgs( collectionId, view, fields = [], page = 1 ) {
	const args = {
		trait: collectionId,
		context: 'view',
		page,
		per_page: PUBLIC_PER_PAGE,
	};

	const sort = orderForServer( view?.sort, fields );
	if ( sort ) {
		args[ 'sort[field]' ] = sort.field;
		args[ 'sort[direction]' ] = sort.direction;
	}

	// Public fields don't sort in the browser, so the rows have to come
	// grouped from the server for each group to show up in one run.
	const group = orderForServer( view?.groupBy, fields );
	if ( group ) {
		args[ 'group[field]' ] = group.field;
		args[ 'group[direction]' ] = group.direction;
	}

	return args;
}

function totalPagesNumber( value ) {
	const number = Number( value );
	return Number.isFinite( number ) && number >= 1 ? Math.floor( number ) : 1;
}

function fetchRowsPage( args ) {
	return apiFetch( {
		path: addQueryArgs( '/cortext/v1/rows', args ),
	} );
}

export default function usePublicRows( collectionId, view ) {
	const [ state, setState ] = useState( {
		data: [],
		fields: [],
		paginationInfo: { totalItems: 0, totalPages: 0 },
		isLoading: true,
	} );

	const requestIdRef = useRef( 0 );
	const queryKey = collectionId
		? JSON.stringify( buildQueryArgs( collectionId, view, state.fields ) )
		: null;

	useEffect( () => {
		if ( ! collectionId ) {
			setState( {
				data: [],
				fields: [],
				paginationInfo: { totalItems: 0, totalPages: 0 },
				isLoading: false,
			} );
			return;
		}

		const requestId = ++requestIdRef.current;
		const baseArgs = buildQueryArgs( collectionId, view, state.fields );

		setState( ( prev ) => ( { ...prev, isLoading: true } ) );

		async function loadRows() {
			try {
				const firstPage = await fetchRowsPage( baseArgs );
				if ( requestId !== requestIdRef.current ) {
					return;
				}

				const rows = Array.isArray( firstPage.rows )
					? [ ...firstPage.rows ]
					: [];
				const totalPages = totalPagesNumber( firstPage.totalPages );
				const remainingPages = Array.from(
					{ length: totalPages - 1 },
					( _, index ) => index + 2
				);
				const remainingPageBodies = await Promise.all(
					remainingPages.map( ( page ) =>
						fetchRowsPage( { ...baseArgs, page } )
					)
				);
				if ( requestId !== requestIdRef.current ) {
					return;
				}

				remainingPageBodies.forEach( ( body ) => {
					if ( Array.isArray( body?.rows ) ) {
						rows.push( ...body.rows );
					}
				} );

				setState( {
					data: rows,
					fields: Array.isArray( firstPage.fields )
						? firstPage.fields
						: [],
					paginationInfo: {
						totalItems: firstPage.total ?? rows.length,
						totalPages,
					},
					isLoading: false,
				} );
			} catch {
				if ( requestId !== requestIdRef.current ) {
					return;
				}
				setState( {
					data: [],
					fields: [],
					paginationInfo: { totalItems: 0, totalPages: 0 },
					isLoading: false,
				} );
			}
		}

		loadRows();

		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ collectionId, queryKey ] );

	return state;
}
