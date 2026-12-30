import { getDate } from '@wordpress/date';
import { filterSortAndPaginate } from '@wordpress/dataviews/wp';

import { dateRangeStart, parseDateRange } from '../utils/dateRange';
import { usableFilters } from '../utils/filterTree';
import { isRelativeDate, relativeDays } from '../utils/relativeDates';
import { sortList } from '../utils/viewSorts';
import { expandStatusGroupValues } from '../hooks/statusGroups';

const MANUAL_SORT_ID = 'manual';
const DATE_FIELD_TYPES = new Set( [ 'date', 'datetime' ] );
const OVERLAP_OPERATORS = new Set( [ 'between', 'on', 'notOn' ] );

function isGroupFilter( filter ) {
	return Boolean( filter?.relation || filter?.filters );
}

function hasGroupFilters( filters ) {
	return Array.isArray( filters ) && filters.some( isGroupFilter );
}

function valuesIntersect( fieldValue, filterValues ) {
	if ( Array.isArray( fieldValue ) ) {
		return filterValues.some( ( value ) => fieldValue.includes( value ) );
	}
	return filterValues.includes( fieldValue );
}

function normalizeText( value ) {
	return String( value ).toLowerCase();
}

function isEmptyValue( value ) {
	return (
		value === undefined ||
		value === null ||
		value === '' ||
		( Array.isArray( value ) && value.length === 0 )
	);
}

// `getDate` reads an empty value as now, so an empty date would match
// "after" any past day.
function dateOrNull( value ) {
	if ( isEmptyValue( value ) ) {
		return null;
	}
	const date = getDate( value );
	return Number.isNaN( date.getTime() ) ? null : date;
}

// Date and datetime values can be a `start/end` range, which DataViews'
// own operators can't read, so every date filter is matched here.
// `between`, `on` and `notOn` look for any overlap with the requested days,
// like the server does; the other operators compare the start.
function isDateFilter( filter, fieldMap ) {
	return (
		! isGroupFilter( filter ) &&
		DATE_FIELD_TYPES.has( fieldMap.get( filter?.field )?.type )
	);
}

const DAY_PREFIX_PATTERN = /^\d{4}-\d{2}-\d{2}/;

// The first and last moment of a filter value's day, on the site's clock.
function dayBounds( value ) {
	const day = DAY_PREFIX_PATTERN.exec( String( value ) )?.[ 0 ];
	if ( ! day ) {
		const date = dateOrNull( value );
		return [ date, date ];
	}
	return [
		dateOrNull( `${ day }T00:00:00` ),
		dateOrNull( `${ day }T23:59:59` ),
	];
}

function matchesDateOverlap( fieldValue, operator, filterValue ) {
	const bounds =
		operator === 'between' ? filterValue : [ filterValue, filterValue ];
	if (
		! Array.isArray( bounds ) ||
		bounds.length !== 2 ||
		bounds.some( ( bound ) => bound === undefined || bound === '' )
	) {
		return true;
	}
	const range = parseDateRange( fieldValue );
	const start = range && dateOrNull( range.start );
	const end = range && dateOrNull( range.end ?? range.start );
	const [ firstDay, lastDay ] = bounds.map( dayBounds );
	const [ low, high ] =
		firstDay[ 0 ] <= lastDay[ 0 ]
			? [ firstDay[ 0 ], lastDay[ 1 ] ]
			: [ lastDay[ 0 ], firstDay[ 1 ] ];
	if ( ! start || ! end || ! low || ! high ) {
		return operator === 'notOn';
	}
	const overlaps = start <= high && end >= low;
	return operator === 'notOn' ? ! overlaps : overlaps;
}

function relativeDate( value, unit ) {
	const date = new Date();
	const amount = Number( value );
	if ( ! Number.isFinite( amount ) ) {
		return date;
	}

	switch ( unit ) {
		case 'days':
			date.setDate( date.getDate() - amount );
			return date;
		case 'weeks':
			date.setDate( date.getDate() - amount * 7 );
			return date;
		case 'months':
			date.setMonth( date.getMonth() - amount );
			return date;
		case 'years':
			date.setFullYear( date.getFullYear() - amount );
			return date;
		default:
			return date;
	}
}

function matchesLeaf( item, filter, fieldMap ) {
	const field = filter?.field ? fieldMap.get( filter.field ) : null;
	if ( ! field ) {
		return true;
	}

	let fieldValue = field.getValue( { item } );
	const filterValue = filter.value;
	const filterValues = Array.isArray( filterValue ) ? filterValue : [];

	if ( isDateFilter( filter, fieldMap ) ) {
		if ( OVERLAP_OPERATORS.has( filter.operator ) ) {
			return filterValue === undefined
				? true
				: matchesDateOverlap(
						fieldValue,
						filter.operator,
						filterValue
				  );
		}
		fieldValue = dateRangeStart( fieldValue );
	}

	switch ( filter.operator ) {
		case 'isAny':
			return filterValues.length > 0
				? valuesIntersect( fieldValue, filterValues )
				: true;
		case 'isNone':
			return filterValues.length > 0
				? ! valuesIntersect( fieldValue, filterValues )
				: true;
		case 'isAll':
			return filterValues.length > 0 && Array.isArray( fieldValue )
				? filterValues.every( ( value ) =>
						fieldValue.includes( value )
				  )
				: true;
		case 'isNotAll':
			return filterValues.length > 0 && Array.isArray( fieldValue )
				? filterValues.every(
						( value ) => ! fieldValue.includes( value )
				  )
				: true;
		case 'is':
			return filterValue === undefined || filterValue === fieldValue;
		case 'isNot':
			return filterValue !== fieldValue;
		case 'contains': {
			if ( filterValue === undefined || ! filterValue ) {
				return true;
			}
			if ( Array.isArray( fieldValue ) ) {
				return fieldValue.includes( filterValue );
			}
			return (
				typeof fieldValue === 'string' &&
				normalizeText( fieldValue ).includes(
					normalizeText( filterValue )
				)
			);
		}
		case 'notContains': {
			if ( filterValue === undefined || ! filterValue ) {
				return true;
			}
			if ( Array.isArray( fieldValue ) ) {
				return ! fieldValue.includes( filterValue );
			}
			return (
				typeof fieldValue === 'string' &&
				! normalizeText( fieldValue ).includes(
					normalizeText( filterValue )
				)
			);
		}
		case 'startsWith':
			return filterValue === undefined || ! filterValue
				? true
				: typeof fieldValue === 'string' &&
						normalizeText( fieldValue ).startsWith(
							normalizeText( filterValue )
						);
		case 'endsWith':
			return filterValue === undefined || ! filterValue
				? true
				: typeof fieldValue === 'string' &&
						normalizeText( fieldValue ).endsWith(
							normalizeText( filterValue )
						);
		case 'lessThan':
			return filterValue === undefined ? true : fieldValue < filterValue;
		case 'greaterThan':
			return filterValue === undefined ? true : fieldValue > filterValue;
		case 'lessThanOrEqual':
			return filterValue === undefined ? true : fieldValue <= filterValue;
		case 'greaterThanOrEqual':
			return filterValue === undefined ? true : fieldValue >= filterValue;
		case 'between':
			return (
				Array.isArray( filterValue ) &&
				filterValue.length === 2 &&
				filterValue[ 0 ] !== undefined &&
				filterValue[ 1 ] !== undefined &&
				fieldValue >= filterValue[ 0 ] &&
				fieldValue <= filterValue[ 1 ]
			);
		case 'on': {
			if ( filterValue === undefined ) {
				return true;
			}
			const fieldDate = dateOrNull( fieldValue );
			const filterDate = dateOrNull( filterValue );
			return Boolean(
				fieldDate &&
					filterDate &&
					fieldDate.getTime() === filterDate.getTime()
			);
		}
		case 'notOn': {
			if ( filterValue === undefined ) {
				return true;
			}
			const fieldDate = dateOrNull( fieldValue );
			const filterDate = dateOrNull( filterValue );
			return Boolean(
				fieldDate &&
					filterDate &&
					fieldDate.getTime() !== filterDate.getTime()
			);
		}
		case 'before':
		case 'after':
		case 'beforeInc':
		case 'afterInc': {
			if ( filterValue === undefined ) {
				return true;
			}
			const fieldDate = dateOrNull( fieldValue );
			const filterDate = dateOrNull( filterValue );
			if ( ! fieldDate || ! filterDate ) {
				return false;
			}
			if ( filter.operator === 'before' ) {
				return fieldDate < filterDate;
			}
			if ( filter.operator === 'after' ) {
				return fieldDate > filterDate;
			}
			if ( filter.operator === 'beforeInc' ) {
				return fieldDate <= filterDate;
			}
			return fieldDate >= filterDate;
		}
		case 'inThePast':
		case 'over': {
			if (
				filterValue?.value === undefined ||
				filterValue?.unit === undefined
			) {
				return true;
			}
			const fieldDate = dateOrNull( fieldValue );
			if ( ! fieldDate ) {
				return false;
			}
			const targetDate = relativeDate(
				filterValue.value,
				filterValue.unit
			);
			return filter.operator === 'inThePast'
				? fieldDate >= targetDate && fieldDate <= new Date()
				: fieldDate < targetDate;
		}
		case 'isEmpty':
			return isEmptyValue( fieldValue );
		case 'isNotEmpty':
			return ! isEmptyValue( fieldValue );
		case 'isChecked':
			return (
				fieldValue === true || fieldValue === 1 || fieldValue === '1'
			);
		case 'isUnchecked':
			return (
				fieldValue === false ||
				fieldValue === 0 ||
				fieldValue === '0' ||
				isEmptyValue( fieldValue )
			);
		default:
			return true;
	}
}

function matchesFilterNode( item, filter, fieldMap ) {
	if ( ! filter || typeof filter !== 'object' ) {
		return true;
	}

	if ( ! isGroupFilter( filter ) ) {
		return matchesLeaf( item, filter, fieldMap );
	}

	const children = Array.isArray( filter.filters ) ? filter.filters : [];
	if ( children.length === 0 ) {
		return true;
	}

	const relation = String( filter.relation ?? 'AND' ).toUpperCase();
	return relation === 'OR'
		? children.some( ( child ) =>
				matchesFilterNode( item, child, fieldMap )
		  )
		: children.every( ( child ) =>
				matchesFilterNode( item, child, fieldMap )
		  );
}

function matchesFilters( item, filters, fieldMap ) {
	if ( ! Array.isArray( filters ) || filters.length === 0 ) {
		return true;
	}
	return filters.every( ( filter ) =>
		matchesFilterNode( item, filter, fieldMap )
	);
}

// A date filter with the days its relative date means today.
function withDays( filter ) {
	const days = relativeDays( filter.value );
	if ( ! days ) {
		return filter;
	}
	switch ( filter.operator ) {
		case 'is':
		case 'on':
			return { ...filter, operator: 'between', value: days };
		case 'before':
			return { ...filter, value: days[ 0 ] };
		case 'after':
			return { ...filter, value: `${ days[ 1 ] }T23:59:59` };
		default:
			return filter;
	}
}

// Swaps the group values of a Status filter (`group:done`) for the options
// in that group, and relative dates for days, the way the server does.
function resolveFilter( filter, fieldMap ) {
	if ( isGroupFilter( filter ) ) {
		return {
			...filter,
			filters: ( filter.filters ?? [] ).map( ( child ) =>
				resolveFilter( child, fieldMap )
			),
		};
	}
	if ( isRelativeDate( filter?.value ) && isDateFilter( filter, fieldMap ) ) {
		return withDays( filter );
	}
	// Only Status options carry a group; plain selects lose it on save.
	const options = fieldMap.get( filter?.field )?.cortextElements;
	if (
		! options?.some( ( option ) => option.group ) ||
		! [ 'isAny', 'isNone' ].includes( filter.operator ) ||
		! Array.isArray( filter.value )
	) {
		return filter;
	}
	return {
		...filter,
		value: expandStatusGroupValues( filter.value, options ),
	};
}

// Whether a row holding `value` in `field` would pass the view's filters on
// that field. Filters on other fields count as passing, so an OR group that
// mixes in another field always passes.
export function valueMatchesFilters( field, value, filters ) {
	const fieldMap = new Map( [ [ field.id, field ] ] );
	return matchesFilters(
		{ meta: { [ field.id ]: value } },
		usableFilters( filters ).map( ( filter ) =>
			resolveFilter( filter, fieldMap )
		),
		fieldMap
	);
}

// Sorts by every sort after the first, last to first. Sorting is stable, so
// DataViews' own sort by the first one leaves its ties in this order.
function presorted( data, sort, fields ) {
	return sortList( sort )
		.slice( 1 )
		.reduceRight(
			( rows, entry ) =>
				filterSortAndPaginate( rows, { sort: entry }, fields ).data,
			data
		);
}

export function filterSortAndPaginateWithGroups( rows, view, fields ) {
	const data = presorted( rows, view?.sort, fields );
	const queryView =
		view?.sort?.field === MANUAL_SORT_ID
			? { ...( view ?? {} ), sort: null }
			: view;

	const fieldMap = new Map( fields.map( ( field ) => [ field.id, field ] ) );
	const filters = usableFilters( view?.filters ).map( ( filter ) =>
		resolveFilter( filter, fieldMap )
	);
	// Group filters take every filter; otherwise only date filters are
	// matched here and the rest stay with DataViews.
	const ownFilters = hasGroupFilters( filters )
		? filters
		: filters.filter( ( filter ) => isDateFilter( filter, fieldMap ) );

	if ( ownFilters.length === 0 ) {
		return filterSortAndPaginate(
			data,
			{ ...( queryView ?? {} ), filters },
			fields
		);
	}

	const filteredData = ( Array.isArray( data ) ? data : [] ).filter(
		( item ) => matchesFilters( item, ownFilters, fieldMap )
	);

	return filterSortAndPaginate(
		filteredData,
		{
			...( queryView ?? {} ),
			filters: filters.filter(
				( filter ) => ! ownFilters.includes( filter )
			),
		},
		fields
	);
}
