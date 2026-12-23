import { canEditRow } from '../documents/readOnly';
import { dropDestination, isDescendantOf } from './document-tree';
import { MAX_SUB_ITEM_DEPTH } from './subItems';

/** How far one level sits from the next, as in SubItemsToggle.scss. */
export const SUB_ITEM_INDENT = 24;

// A drag down the table drifts sideways, so changing level takes a bit more
// than the level's own width.
const LEVEL_DRAG_DISTANCE = 28;
// How far past the first and last rows a drop still counts as next to them.
const EDGE_REACH = 40;
// The handle is at the table's edge, so taking a row out of its parent goes
// past it.
const SIDE_REACH = 240;

/**
 * What a drag needs to know about the rows a table shows.
 *
 * @param {Object[]}            rows      Rows in the order they show, sub-items after their parent.
 * @param {Map<number, number>} depths    How deep each row sits.
 * @param {number}              draggedId Row being dragged.
 * @return {Object} The tree, for the functions below.
 */
export function dropTree( rows, depths, draggedId ) {
	const records = rows.map( ( row, index ) => ( {
		id: row.id,
		parent: depths.get( row.id ) > 0 ? row.parent : 0,
		menu_order: index,
		row,
	} ) );
	const byId = new Map( records.map( ( record ) => [ record.id, record ] ) );
	const depthOf = ( id ) => depths.get( id ) ?? 0;
	const isInBranch = ( id ) =>
		id === draggedId || isDescendantOf( id, draggedId, records );
	const branch = records.filter( ( { id } ) => isInBranch( id ) );
	const { parent: parentId } = byId.get( draggedId );
	return {
		draggedId,
		records,
		byId,
		depthOf,
		isInBranch,
		// Rows a drop can go next to: a row takes its sub-items along.
		others: records.filter( ( { id } ) => ! isInBranch( id ) ),
		// Closed sub-items count as one level; the server knows the rest.
		height: branch.reduce(
			( height, { id, row } ) =>
				Math.max(
					height,
					depthOf( id ) -
						depthOf( draggedId ) +
						( row.child_count > 0 ? 1 : 0 )
				),
			0
		),
		origin: {
			parent: parentId,
			index: records
				.filter( ( { parent } ) => parent === parentId )
				.findIndex( ( { id } ) => id === draggedId ),
		},
	};
}

/**
 * Where a drop puts the row, or null when it can't go there: under itself or
 * a sub-item of its own, too deep, or under a row the user can't edit.
 *
 * @param {?Object} drop `{ zone, targetId }`.
 * @param {Object}  tree From `dropTree`.
 * @return {?Object} `parent`, `index` among its siblings, `siblings`, and
 *                   `isOrigin`, whether it's the place the row already has.
 */
export function subItemDestination( drop, tree ) {
	if ( ! drop ) {
		return null;
	}
	const { byId, depthOf, draggedId, height, origin, records } = tree;
	const destination = dropDestination(
		draggedId,
		drop.targetId,
		drop.zone,
		records
	);
	if ( ! destination ) {
		return null;
	}
	const { parent, index } = destination;
	if ( parent !== origin.parent ) {
		// A locked row keeps its values, and its parent is one of them.
		if ( byId.get( draggedId ).row.cortext_frozen ) {
			return null;
		}
		if ( parent && ! canEditRow( byId.get( parent )?.row ) ) {
			return null;
		}
		const depth = parent ? depthOf( parent ) + 1 : 0;
		if ( depth + height > MAX_SUB_ITEM_DEPTH ) {
			return null;
		}
	}
	return {
		...destination,
		isOrigin: parent === origin.parent && index === origin.index,
	};
}

/**
 * How deep a drop puts the row.
 *
 * @param {Object} drop `{ zone, targetId }`.
 * @param {Object} tree From `dropTree`.
 * @return {number} Depth, 0 at the top level.
 */
export function subItemDropDepth( drop, tree ) {
	return tree.depthOf( drop.targetId ) + ( drop.zone === 'inside' ? 1 : 0 );
}

function ancestorAt( id, depth, { byId, depthOf } ) {
	let current = id;
	while ( depthOf( current ) > depth ) {
		current = byId.get( current ).parent;
	}
	return current;
}

// The drop between two rows that show one after the other. Where a branch
// ends, the gap belongs to several levels: the row stays at its own when it
// can, and moves in or out with the pointer.
function dropInGap( previous, next, shift, tree ) {
	if ( ! previous ) {
		return next && { zone: 'before', targetId: next.id };
	}
	const { depthOf } = tree;
	const nextDepth = next ? depthOf( next.id ) : 0;
	const wanted = Math.max( 0, depthOf( tree.draggedId ) + shift );
	if ( wanted < nextDepth && shift < 0 ) {
		// Out of the branch the pointer is in the middle of.
		return {
			zone: 'after',
			targetId: ancestorAt( previous.id, wanted, tree ),
		};
	}
	const previousDepth = depthOf( previous.id );
	if ( nextDepth > previousDepth ) {
		return { zone: 'before', targetId: next.id };
	}
	if ( wanted > previousDepth && shift > 0 ) {
		return { zone: 'inside', targetId: previous.id };
	}
	const depth = Math.min( previousDepth, Math.max( nextDepth, wanted ) );
	return { zone: 'after', targetId: ancestorAt( previous.id, depth, tree ) };
}

/**
 * The drop under the pointer. A row's top and bottom quarters stand for the
 * gaps around it and its middle for a place inside, like in the sidebar.
 *
 * @param {Object}             pointer
 * @param {number}             pointer.x     Pointer position.
 * @param {number}             pointer.y     Pointer position.
 * @param {number}             pointer.shift How far it moved towards deeper levels, in pixels.
 * @param {Map<number,Object>} rects         Rows' boxes by ID.
 * @param {Object}             tree          From `dropTree`.
 * @return {?Object} `{ zone, targetId }`, or null where the row can't go.
 */
export function dropAtPointer( { x, y, shift: distance }, rects, tree ) {
	const shown = tree.records.filter( ( { id } ) => rects.has( id ) );
	if ( shown.length === 0 ) {
		return null;
	}
	const first = rects.get( shown[ 0 ].id );
	const last = rects.get( shown[ shown.length - 1 ].id );
	if (
		x < first.left - SIDE_REACH ||
		x > first.left + first.width + SIDE_REACH ||
		y < first.top - EDGE_REACH ||
		y > last.top + last.height + EDGE_REACH
	) {
		return null;
	}
	const over =
		shown.find( ( { id } ) => {
			const rect = rects.get( id );
			return y < rect.top + rect.height;
		} ) ?? shown[ shown.length - 1 ];
	const shift = Math.trunc( distance / LEVEL_DRAG_DISTANCE );
	const { others } = tree;

	if ( tree.isInBranch( over.id ) ) {
		// Over its own place: only a level change moves it.
		const draggedIndex = tree.byId.get( tree.draggedId ).menu_order;
		const next = others.find(
			( { menu_order: order } ) => order > draggedIndex
		);
		const previous = others.findLast(
			( { menu_order: order } ) => order < draggedIndex
		);
		if ( shift === 0 || ! previous ) {
			return null;
		}
		return allowed( dropInGap( previous, next, shift, tree ), tree );
	}

	const rect = rects.get( over.id );
	const position = ( y - rect.top ) / rect.height;
	const inside = { zone: 'inside', targetId: over.id };
	const fitsInside = Boolean( subItemDestination( inside, tree ) );
	if ( fitsInside && position > 0.25 && position < 0.75 ) {
		return allowed( inside, tree );
	}
	const index = others.indexOf( over );
	const gap = position < 0.5 ? index : index + 1;
	return allowed(
		dropInGap( others[ gap - 1 ], others[ gap ], shift, tree ),
		tree
	);
}

function allowed( drop, tree ) {
	const destination = subItemDestination( drop, tree );
	return destination && ! destination.isOrigin ? drop : null;
}

// Every place the row can go, top to bottom, and the one it has.
function placesInOrder( tree ) {
	const { byId, depthOf, others } = tree;
	const drops = others.length
		? [ { zone: 'before', targetId: others[ 0 ].id } ]
		: [];
	others.forEach( ( { id }, index ) => {
		const nextDepth = others[ index + 1 ]
			? depthOf( others[ index + 1 ].id )
			: 0;
		if ( nextDepth > depthOf( id ) ) {
			drops.push( { zone: 'before', targetId: others[ index + 1 ].id } );
			return;
		}
		drops.push( { zone: 'inside', targetId: id } );
		for (
			let current = id;
			current && depthOf( current ) >= nextDepth;
			current = byId.get( current ).parent
		) {
			drops.push( { zone: 'after', targetId: current } );
		}
	} );
	return drops
		.map( ( drop ) => ( {
			drop,
			destination: subItemDestination( drop, tree ),
		} ) )
		.filter( ( { destination } ) => destination );
}

const samePlace = ( a, b ) => a.parent === b.parent && a.index === b.index;

/**
 * Where an arrow key takes a row dragged with the keyboard. Up and down go
 * through every place; `out` takes it out of its parent, right after it, and
 * `in` puts it under the row before it.
 *
 * @param {'up'|'down'|'in'|'out'} direction
 * @param {?Object}                drop      Where it is now, or null for its own place.
 * @param {Object}                 tree      From `dropTree`.
 * @return {?Object} `{ zone, targetId }`, or null when there is nowhere to go.
 */
export function nextKeyboardDrop( direction, drop, tree ) {
	const current = subItemDestination( drop, tree ) ?? {
		...tree.origin,
		siblings: tree.records.filter(
			( { id, parent } ) =>
				parent === tree.origin.parent && id !== tree.draggedId
		),
	};
	if ( direction === 'out' ) {
		return allowed(
			current.parent && { zone: 'after', targetId: current.parent },
			tree
		);
	}
	if ( direction === 'in' ) {
		const previous = current.siblings[ current.index - 1 ];
		return allowed(
			previous && { zone: 'inside', targetId: previous.id },
			tree
		);
	}
	const places = placesInOrder( tree );
	const at = places.findIndex( ( { destination } ) =>
		samePlace( destination, current )
	);
	const isNext = ( { destination }, index ) =>
		( direction === 'down' ? index > at : index < at ) &&
		! destination.isOrigin &&
		! samePlace( destination, current );
	const next =
		direction === 'down'
			? places.find( isNext )
			: places.findLast( isNext );
	return next?.drop ?? null;
}

/**
 * The line that marks a drop between rows: under everything it goes after.
 *
 * @param {Object}             drop  `{ zone, targetId }`, not inside.
 * @param {Map<number,Object>} rects Rows' boxes by ID.
 * @param {Object}             tree  From `dropTree`.
 * @return {?number} Its vertical position.
 */
export function dropLineTop( drop, rects, tree ) {
	const { zone, targetId } = drop;
	if ( zone === 'before' ) {
		return rects.get( targetId )?.top ?? null;
	}
	const last = tree.records.findLast(
		( { id } ) =>
			id === targetId || isDescendantOf( id, targetId, tree.records )
	);
	const rect = rects.get( last?.id );
	return rect ? rect.top + rect.height : null;
}

/**
 * What to save for a drop: the parent and the siblings on each side.
 *
 * @param {number} rowId       Row to move.
 * @param {Object} drop        `{ zone, targetId }`.
 * @param {Object} destination From `subItemDestination`.
 * @return {Object} `rowId`, `parentId`, `beforeId` and `afterId`. Inside a
 *                  row there are no siblings to name: it goes last.
 */
export function moveForDrop( rowId, drop, destination ) {
	const { parent, index, siblings } = destination;
	const isInside = drop?.zone === 'inside';
	return {
		rowId,
		parentId: parent,
		beforeId: isInside ? null : siblings[ index ]?.id ?? null,
		afterId: isInside ? null : siblings[ index - 1 ]?.id ?? null,
	};
}

/**
 * The move that puts the dragged row back where it is now.
 *
 * @param {Object} tree From `dropTree`.
 * @return {Object} `rowId`, `parentId`, `beforeId` and `afterId`.
 */
export function moveBack( tree ) {
	const { draggedId, origin, records } = tree;
	const siblings = records.filter(
		( { id, parent } ) => parent === origin.parent && id !== draggedId
	);
	return moveForDrop( draggedId, null, { ...origin, siblings } );
}
