import { hasQueryConstraints } from './dataViewCreation';

/** How many levels a sub-item can sit below the top one, as on the server. */
export const MAX_SUB_ITEM_DEPTH = 10;

/**
 * Whether a view can show sub-items under their parent: a table or a list
 * without groups. A search or a filter lists every match on one level, so a
 * sub-item that matches shows even when its parent doesn't.
 *
 * @param {Object} view Collection view.
 * @return {boolean} Whether the view asks for one level at a time.
 */
export function canNestView( view ) {
	return (
		[ 'table', 'list' ].includes( view?.type ) &&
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
 * Moves a row, with the sub-items under it, to another place in the lists a
 * table is made of.
 *
 * @param {Object}                levels
 * @param {Object[]}              levels.rows             Top-level rows.
 * @param {Map<number, Object[]>} levels.childrenByParent Sub-items already read, by parent ID.
 * @param {Object}                move
 * @param {number}                move.rowId              Row to move.
 * @param {number}                move.parentId           Its parent, 0 for the top level.
 * @param {?number}               move.beforeId           Sibling that comes after it.
 * @param {?number}               move.afterId            Sibling that comes before it. Without either, it goes last.
 * @return {?Object} The new `rows` and `childrenByParent`, or null when the row isn't in them.
 */
export function moveInLevels(
	{ rows, childrenByParent },
	{ rowId, parentId, beforeId, afterId }
) {
	const lists = [ rows, ...childrenByParent.values() ];
	const row = lists.flat().find( ( { id } ) => id === rowId );
	if ( ! row ) {
		return null;
	}
	const fromId = row.parent || 0;
	const change = new Map(
		fromId === parentId
			? []
			: [
					[ fromId, -1 ],
					[ parentId, 1 ],
			  ]
	);
	const rebuild = ( list, listParentId ) => {
		if (
			listParentId !== parentId &&
			! list.some( ( { id } ) => id === rowId || change.has( id ) )
		) {
			return list;
		}
		const next = list
			.filter( ( { id } ) => id !== rowId )
			.map( ( item ) =>
				change.has( item.id )
					? {
							...item,
							child_count: Math.max(
								0,
								( item.child_count || 0 ) +
									change.get( item.id )
							),
					  }
					: item
			);
		if ( listParentId === parentId ) {
			const after = next.findIndex( ( { id } ) => id === afterId );
			const before = next.findIndex( ( { id } ) => id === beforeId );
			let index = next.length;
			if ( after !== -1 ) {
				index = after + 1;
			} else if ( before !== -1 ) {
				index = before;
			}
			next.splice( index, 0, { ...row, parent: parentId } );
		}
		return next;
	};
	const nextChildren = new Map( childrenByParent );
	if ( parentId > 0 && ! nextChildren.has( parentId ) ) {
		nextChildren.set( parentId, [] );
	}
	nextChildren.forEach( ( list, id ) =>
		nextChildren.set( id, rebuild( list, id ) )
	);
	return { rows: rebuild( rows, 0 ), childrenByParent: nextChildren };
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
