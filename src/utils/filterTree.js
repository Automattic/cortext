import { hasUsableFilterValue } from './filterConditions';
import { isRelativeDate } from './relativeDates';

/**
 * A view's filters are a list where every entry has to match. An entry is a
 * condition, `{ field, operator, value }`, or a group, `{ relation, filters }`,
 * whose entries match all together (`AND`) or one at least (`OR`).
 */

/** The most conditions a view can have, as on the server. */
export const MAX_FILTER_CONDITIONS = 25;

/** How many groups can sit inside each other below the panel's top level. */
export const MAX_FILTER_GROUP_DEPTH = 2;

export function isFilterGroup( filter ) {
	return Boolean( filter?.relation || filter?.filters );
}

/**
 * The conditions that have all they need. One just added, or cleared, asks
 * nothing yet, wherever it is.
 *
 * @param {?Object[]} filters Saved `filters`.
 * @return {Object[]} The same tree without the rest.
 */
export function usableFilters( filters ) {
	return ( Array.isArray( filters ) ? filters : [] ).flatMap( ( filter ) => {
		if ( ! isFilterGroup( filter ) ) {
			return hasUsableFilterValue( filter ) ? [ filter ] : [];
		}
		const kept = usableFilters( filter.filters );
		return kept.length > 0 ? [ { ...filter, filters: kept } ] : [];
	} );
}

export function filterRelation( group ) {
	return String( group?.relation ?? 'AND' ).toUpperCase() === 'OR'
		? 'OR'
		: 'AND';
}

export function countConditions( filters ) {
	return ( filters ?? [] ).reduce(
		( count, filter ) =>
			count +
			( isFilterGroup( filter ) ? countConditions( filter.filters ) : 1 ),
		0
	);
}

/**
 * The whole filter as one group. A view that matches any of its conditions
 * saves them as its only entry, a group of its own.
 *
 * @param {?Object[]} filters Saved `filters`.
 * @return {{relation:string,filters:Object[]}} The top group.
 */
export function rootFromFilters( filters ) {
	const list = Array.isArray( filters ) ? filters : [];
	return list.length === 1 && isFilterGroup( list[ 0 ] )
		? {
				relation: filterRelation( list[ 0 ] ),
				filters: list[ 0 ].filters ?? [],
		  }
		: { relation: 'AND', filters: list };
}

export function filtersFromRoot( { relation, filters } ) {
	return relation === 'OR' && filters.length > 0
		? [ { relation, filters } ]
		: filters;
}

/**
 * Changes one entry of a group, found by its position at each level. Groups
 * left without conditions go too.
 *
 * @param {Object}   group  Group to look in.
 * @param {number[]} path   Positions, from the outside in. Empty for the group itself.
 * @param {Function} change Gets the entry; returns the new one, or null to remove it.
 * @return {?Object} The new group, or null when nothing is left in it.
 */
export function changeAtPath( group, path, change ) {
	if ( path.length === 0 ) {
		return change( group );
	}
	const [ index, ...rest ] = path;
	const filters = group.filters.flatMap( ( filter, at ) => {
		if ( at !== index ) {
			return [ filter ];
		}
		const next = changeAtPath( filter, rest, change );
		return next ? [ next ] : [];
	} );
	return filters.length > 0 ? { ...group, filters } : null;
}

// Whether DataViews' filter bar can show a condition: it knows a fixed set of
// operators for each property, and only days for a date.
function fitsFilterBar( filter, fields ) {
	return (
		! isFilterGroup( filter ) &&
		! isRelativeDate( filter?.value ) &&
		Boolean(
			fields
				.find( ( field ) => field.id === filter?.field )
				?.filterBy?.operators?.includes( filter.operator )
		)
	);
}

/**
 * The conditions DataViews' filter bar shows: one per property, and none
 * from groups.
 *
 * @param {?Object[]} filters Saved `filters`.
 * @param {Object[]}  fields  Fields as DataViews takes them.
 * @return {Object[]} Conditions for the bar.
 */
export function filterBarFilters( filters, fields ) {
	const seen = new Set();
	return ( filters ?? [] ).filter( ( filter ) => {
		if ( ! fitsFilterBar( filter, fields ) || seen.has( filter.field ) ) {
			return false;
		}
		seen.add( filter.field );
		return true;
	} );
}

/**
 * Puts the filter bar's conditions back among the ones it doesn't show.
 *
 * @param {?Object[]} previous Saved `filters`.
 * @param {?Object[]} bar      `filters` from DataViews.
 * @param {Object[]}  fields   Fields as DataViews takes them.
 * @return {Object[]} `filters` to save.
 */
export function mergeFilterBarFilters( previous, bar, fields ) {
	const shown = new Set( filterBarFilters( previous, fields ) );
	const added = new Map(
		( bar ?? [] ).map( ( filter ) => [ filter.field, filter ] )
	);
	const kept = ( previous ?? [] ).flatMap( ( filter ) => {
		if ( ! shown.has( filter ) ) {
			return [ filter ];
		}
		const next = added.get( filter.field );
		added.delete( filter.field );
		return next ? [ next ] : [];
	} );
	return [ ...kept, ...added.values() ];
}
