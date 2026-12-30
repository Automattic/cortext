/**
 * A view's sort: `{ field, direction, then: [ { field, direction }, … ] }`.
 * The first sort is where it always was, for DataViews and for views saved
 * before `then`, whose sorts order the documents the ones before leave tied.
 */
export const MAX_SORTS = 10;

/**
 * A view's sorts, first to last.
 *
 * @param {?Object} sort Saved `sort`.
 * @return {{field:string,direction:string}[]} Sorts.
 */
export function sortList( sort ) {
	if ( ! sort?.field ) {
		return [];
	}
	return [ sort, ...( Array.isArray( sort.then ) ? sort.then : [] ) ]
		.filter( ( entry ) => entry?.field )
		.map( ( { field, direction } ) => ( {
			field,
			direction: direction === 'desc' ? 'desc' : 'asc',
		} ) );
}

/**
 * Sorts in the shape a view saves, or null for none.
 *
 * @param {{field:string,direction:string}[]} sorts Sorts, first to last.
 * @return {?Object} `sort` to save.
 */
export function sortFromList( sorts ) {
	const [ first, ...then ] = sorts;
	if ( ! first ) {
		return null;
	}
	return then.length > 0 ? { ...first, then } : first;
}

/**
 * The saved sort after DataViews hands back a view: it only knows the first
 * one, so changing its direction keeps the rest.
 *
 * @param {?Object} previous Saved `sort`.
 * @param {?Object} next     `sort` from DataViews.
 * @return {?Object} `sort` to save.
 */
export function restoreSorts( previous, next ) {
	return previous?.then && ! next?.then && next?.field === previous.field
		? { ...next, then: previous.then }
		: next;
}
