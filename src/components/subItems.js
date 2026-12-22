import { hasQueryConstraints } from './dataViewCreation';

/**
 * Whether a view can show sub-items under their parent: a table without
 * groups. A search or a filter lists every match on one level, so a
 * sub-item that matches shows even when its parent doesn't.
 *
 * @param {Object} view Collection view.
 * @return {boolean} Whether the view asks for one level at a time.
 */
export function canNestView( view ) {
	return (
		view?.type === 'table' &&
		! view?.groupBy?.field &&
		! hasQueryConstraints( view )
	);
}

/**
 * Puts the sub-items of each open row right after it, level by level.
 *
 * @param {Object[]}              rows             Top-level rows.
 * @param {Map<number, Object[]>} childrenByParent Sub-items already read, by parent ID.
 * @param {Set<number>}           expandedIds      Rows that show their sub-items.
 * @param {Function}              [sortRows]       Orders the sub-items of one parent.
 * @return {{rows: Object[], depths: Map<number, number>}} The rows in the
 *         order they show, and how deep each one sits.
 */
export function flattenSubItems(
	rows,
	childrenByParent,
	expandedIds,
	sortRows = ( level ) => level
) {
	const flat = [];
	const depths = new Map();
	const place = ( level, depth ) => {
		for ( const row of level ) {
			// A row that just moved can sit in two lists until the next
			// read; it shows once, where it was met first.
			if ( depths.has( row.id ) ) {
				continue;
			}
			flat.push( row );
			depths.set( row.id, depth );
			const children = expandedIds.has( row.id )
				? childrenByParent.get( row.id )
				: null;
			if ( children?.length ) {
				place( sortRows( children ), depth + 1 );
			}
		}
	};
	place( rows, 0 );
	return { rows: flat, depths };
}

/**
 * The rows request that reads the sub-items of some rows: the view's own
 * request, for those parents, without the totals a table keeps for its top
 * level.
 *
 * @param {Object}   args      Query arguments of the view's rows request.
 * @param {number[]} parentIds Rows whose sub-items are read.
 * @return {Object} Query arguments for its first page.
 */
export function subItemsQueryArgs( args, parentIds ) {
	return {
		...Object.fromEntries(
			Object.entries( args ).filter(
				( [ key ] ) => ! key.startsWith( 'calculations[' )
			)
		),
		parent: parentIds.join( ',' ),
		page: 1,
		per_page: 100,
	};
}

/**
 * Leaves out the rows that sit under another row of the list. Moving a row
 * to Trash or to Archive usually takes its sub-items along, so asking for
 * one of them at the same time would race that.
 *
 * @param {Object[]} rows    Rows an action was asked for.
 * @param {Function} findRow Gives a row the table shows by its ID, to walk
 *                           up through parents that are not in the list.
 * @return {Object[]} The rows to ask for.
 */
export function withoutSubItemsOf( rows, findRow ) {
	const listed = new Map( rows.map( ( row ) => [ row.id, row ] ) );
	return rows.filter( ( row ) => {
		const seen = new Set( [ row.id ] );
		let parentId = row.parent;
		while ( parentId > 0 && ! seen.has( parentId ) ) {
			if ( listed.has( parentId ) ) {
				return false;
			}
			seen.add( parentId );
			parentId = findRow( parentId )?.parent;
		}
		return true;
	} );
}

/**
 * Moves rows to Trash or to Archive from the top down: first the ones that
 * don't sit under another, then any their parent left behind, like pages in
 * the tree.
 *
 * @param {Object[]} rows       Rows the action was asked for.
 * @param {Function} findRow    Gives a row the table shows by its ID.
 * @param {string}   cascadeKey Response key with the IDs a request took along.
 * @param {Function} settle     Requests a list of rows and gives their settled results, in order.
 * @return {Promise<{requested: Object[], results: Object[]}>} The rows a request was sent for, and each one's result.
 */
export async function settleFromTheTop( rows, findRow, cascadeKey, settle ) {
	const requested = [];
	const results = [];
	let left = rows;
	while ( left.length > 0 ) {
		const top = withoutSubItemsOf( left, findRow );
		// Rows read at different times can name each other as parent.
		const batch = top.length > 0 ? top : left;
		const settled = await settle( batch );
		requested.push( ...batch );
		results.push( ...settled );
		const done = new Set( batch.map( ( row ) => row.id ) );
		settled.forEach( ( result ) =>
			result.value?.[ cascadeKey ]?.forEach( ( id ) => done.add( id ) )
		);
		left = left.filter( ( row ) => ! done.has( row.id ) );
	}
	return { requested, results };
}
