import { canEditRow } from '../documents/readOnly';
import { dropDestination, isDescendantOf } from './document-tree';
import { openGap } from './rowGap';
import { MAX_SUB_ITEM_DEPTH } from './subItems';

/** How far one level sits from the next, as in SubItemsToggle.scss. */
export const SUB_ITEM_INDENT = 24;

// A drag up or down drifts sideways, so changing level takes more than the
// level's own width, and counts from where the row reached the gap it's in.
const LEVEL_DRAG_DISTANCE = 40;
// A finger can't go past the edge of the screen, and the handle is close to
// it: taking a row out of its parent may take less, down to this.
const MIN_LEVEL_DRAG_DISTANCE = 16;
const SCREEN_EDGE = 8;
// How far past the first and last rows a drop still counts as next to them.
const EDGE_REACH = 40;
// The handle is at the table's edge, so taking a row out of its parent goes
// past it.
const SIDE_REACH = 240;

// Whether a sub-item can go under another parent, by the rules of its values.
function canChangeSubItemParent(
	parent,
	{ byId, depthOf, draggedId, height }
) {
	// A locked row keeps its values, and its parent is one of them.
	if ( byId.get( draggedId ).row.cortext_frozen ) {
		return false;
	}
	if ( parent && ! canEditRow( byId.get( parent )?.row ) ) {
		return false;
	}
	const depth = parent ? depthOf( parent ) + 1 : 0;
	return depth + height <= MAX_SUB_ITEM_DEPTH;
}

/**
 * What a drag needs to know about the rows a view shows.
 *
 * @param {Object[]}            rows              Rows in the order they show, sub-items after their parent.
 * @param {Map<number, number>} depths            How deep each row sits.
 * @param {number}              draggedId         Row being dragged.
 * @param {Function}            [canChangeParent] Whether the row can go under a parent, 0 for none.
 *                                                Defaults to the rules for sub-items.
 * @return {Object} The tree, for the functions below.
 */
export function dropTree(
	rows,
	depths,
	draggedId,
	canChangeParent = canChangeSubItemParent
) {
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
		canChangeParent,
		movingIds: new Set( branch.map( ( { id } ) => id ) ),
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
	const { canChangeParent, draggedId, origin, records } = tree;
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
	if ( parent !== origin.parent && ! canChangeParent( parent, tree ) ) {
		return null;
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

// The gaps between the rows, by number: gap 0 is above the first of `others`.
function gapNumber( beforeId, { others } ) {
	const index = others.findIndex( ( { id } ) => id === beforeId );
	return index === -1 ? others.length : index;
}

const isAtOrUnder = ( id, ancestorId, { records } ) =>
	id === ancestorId || isDescendantOf( id, ancestorId, records );

// The level a row gets by going to a gap: its own, or the closest the rows
// around the gap leave. In a row that opened during the drag, one of its
// sub-items.
function levelInGap( gap, tree, openedId ) {
	const { depthOf, draggedId, others } = tree;
	const level = depthOf( draggedId );
	if ( gap === gapNumber( gapBeforeId( null, tree ), tree ) ) {
		return level;
	}
	const previous = others[ gap - 1 ];
	const nextDepth = others[ gap ] ? depthOf( others[ gap ].id ) : 0;
	const previousDepth = previous ? depthOf( previous.id ) : 0;
	const closest = Math.max( nextDepth, Math.min( previousDepth, level ) );
	return openedId && previous && isAtOrUnder( previous.id, openedId, tree )
		? Math.max( closest, depthOf( openedId ) + 1 )
		: closest;
}

// The drop that puts the row in a gap at a level, or null when it can't go
// there. The deepest level is inside the row above. Levels the rows below
// don't leave free take it out of their parent, after all of them.
function dropAtLevel( gap, level, tree ) {
	const { depthOf, others } = tree;
	const previous = others[ gap - 1 ];
	const next = others[ gap ];
	let drop;
	if ( ! previous ) {
		drop = next && { zone: 'before', targetId: next.id };
	} else if ( level <= depthOf( previous.id ) ) {
		drop = {
			zone: 'after',
			targetId: ancestorAt( previous.id, level, tree ),
		};
	} else if ( next && depthOf( next.id ) >= level ) {
		drop = { zone: 'before', targetId: next.id };
	} else {
		drop = { zone: 'inside', targetId: previous.id };
	}
	return subItemDestination( drop, tree ) ? drop : null;
}

// The drop in a gap, `shift` levels away from the one the row gets there.
// Where it can't have that level, the closest it can on the way back.
function dropInGap( gap, shift, tree, openedId ) {
	const { depthOf, others } = tree;
	const level = levelInGap( gap, tree, openedId );
	const deepest = gap ? depthOf( others[ gap - 1 ].id ) + 1 : 0;
	const wanted = Math.min( deepest, Math.max( 0, level + shift ) );
	// Only the pointer takes a row out of the branch the gap is in.
	const lowest = Math.min(
		wanted,
		others[ gap ] ? depthOf( others[ gap ].id ) : 0
	);
	const step = shift < 0 ? 1 : -1;
	for (
		let current = wanted;
		current >= lowest && current <= Math.max( level, wanted );
		current += step
	) {
		const drop = dropAtLevel( gap, current, tree );
		if ( drop ) {
			return drop;
		}
	}
	return null;
}

/**
 * The row a drop opens the gap above.
 *
 * @param {?Object} drop `{ zone, targetId }`, or null for the row's own place.
 * @param {Object}  tree From `dropTree`.
 * @return {?number} Its ID, or null at the end.
 */
export function gapBeforeId( drop, tree ) {
	if ( drop?.zone === 'before' ) {
		return drop.targetId;
	}
	const { byId, draggedId, others } = tree;
	// Right under the row it goes inside of. One that opens during the drag
	// shows its sub-items below the gap.
	if ( drop?.zone === 'inside' ) {
		return others[ gapNumber( drop.targetId, tree ) + 1 ]?.id ?? null;
	}
	// Under everything it goes after, unless that's gone since.
	const last =
		( drop &&
			others.findLast( ( { id } ) =>
				isAtOrUnder( id, drop.targetId, tree )
			) ) ||
		byId.get( draggedId );
	return (
		others.find( ( { menu_order: order } ) => order > last.menu_order )
			?.id ?? null
	);
}

// How far a finger goes for each level out, so that all of them fit.
function outDistance( room, levels ) {
	return Math.min(
		LEVEL_DRAG_DISTANCE,
		Math.max(
			MIN_LEVEL_DRAG_DISTANCE,
			( room - SCREEN_EDGE ) / Math.max( 1, levels )
		)
	);
}

/**
 * Where a drag starts: the row's own place.
 *
 * @param {Object}  tree  From `dropTree`.
 * @param {?number} fromX Pointer position.
 * @return {Object} `drop`, `{ zone, targetId }` or null; `beforeId`, the row
 *                  under the gap the drag is in, or null at the end; `fromX`,
 *                  where the pointer reached that gap; and `openedId`, the row
 *                  that opened during the drag, while the gap is in it.
 */
export function ownPlace( tree, fromX = null ) {
	return {
		drop: null,
		beforeId: gapBeforeId( null, tree ),
		fromX,
		openedId: null,
	};
}

/**
 * The place under the pointer. Up and down pick the gap, which changes at the
 * middle of each row. Sideways picks the level, counting from where the
 * pointer reached the gap, so what it drifts on the way there doesn't count.
 *
 * Rows count where they show once the current gap is open, so a gap that
 * opens under the pointer stays the one it's over.
 *
 * @param {Object}   pointer
 * @param {number}   pointer.x           Pointer position.
 * @param {number}   pointer.y           Pointer position.
 * @param {boolean}  pointer.isRtl       Whether deeper levels are to the left.
 * @param {?number}  pointer.screenWidth For a finger, which stays in the screen.
 * @param {number}   pointer.endReach    How far below the last row a drop still goes after it.
 * @param {Object[]} rows                Rows on screen, as `{ rowId, rect }`, without the gap.
 * @param {Object}   tree                From `dropTree`.
 * @param {Object}   place               Where the drag is, like `ownPlace`.
 * @return {Object} The next place, with no drop away from the rows. Where the
 *                  row can't go it stays in the last place it could.
 */
export function placeAtPointer(
	{ x, y, isRtl, screenWidth, endReach = EDGE_REACH },
	rows,
	tree,
	place
) {
	const away = ownPlace( tree, x );
	const dragged = rows.find( ( { rowId } ) => rowId === tree.draggedId );
	if ( ! dragged ) {
		return away;
	}
	const { left, width, height } = dragged.rect;
	const { offsets, top: gapTop } = openGap(
		rows,
		tree.movingIds,
		place.beforeId,
		height
	);
	// A list may also have a "Show more" between its rows.
	const shown = rows
		.filter(
			( { rowId } ) =>
				tree.byId.has( rowId ) && ! tree.movingIds.has( rowId )
		)
		.map( ( { rowId, rect } ) => ( {
			rowId,
			top: rect.top + ( offsets.get( rowId ) ?? 0 ),
			height: rect.height,
		} ) );
	const last = shown[ shown.length - 1 ];
	if (
		x < left - SIDE_REACH ||
		x > left + width + SIDE_REACH ||
		y < Math.min( gapTop, shown[ 0 ]?.top ?? gapTop ) - EDGE_REACH ||
		y >
			Math.max( gapTop + height, last ? last.top + last.height : 0 ) +
				endReach
	) {
		return away;
	}

	let gap = gapNumber( place.beforeId, tree );
	const over = shown.find( ( row ) => y < row.top + row.height ) ?? last;
	if ( over && ( y < gapTop || y >= gapTop + height ) ) {
		gap =
			gapNumber( over.rowId, tree ) +
			( y < over.top + over.height / 2 ? 0 : 1 );
	}
	const beforeId = tree.others[ gap ]?.id ?? null;
	const fromX = beforeId === place.beforeId ? place.fromX ?? x : x;
	const previous = tree.others[ gap - 1 ];
	const openedId =
		place.openedId &&
		previous &&
		isAtOrUnder( previous.id, place.openedId, tree )
			? place.openedId
			: null;
	const distance = isRtl ? fromX - x : x - fromX;
	const shift = Math.trunc(
		distance /
			( distance < 0 && screenWidth
				? outDistance(
						isRtl ? screenWidth - fromX : fromX,
						levelInGap( gap, tree, openedId )
				  )
				: LEVEL_DRAG_DISTANCE )
	);
	const drop = dropInGap( gap, shift, tree, openedId );
	return drop ? { drop, beforeId, fromX, openedId } : place;
}

/**
 * Where an arrow key takes a row dragged with the keyboard. Like with the
 * pointer, up and down go from gap to gap, and `in` and `out` change the
 * level.
 *
 * @param {'up'|'down'|'in'|'out'} direction
 * @param {Object}                 from      Where the drag is, like `ownPlace`.
 * @param {Object}                 tree      From `dropTree`.
 * @return {?Object} The next place, or null when there is nowhere to go.
 */
export function nextKeyboardPlace( direction, from, tree ) {
	const { drop, openedId } = from;
	const { depthOf, draggedId, others } = tree;
	const goTo = ( next ) => ( {
		drop: next,
		beforeId: gapBeforeId( next, tree ),
		fromX: null,
		openedId,
	} );
	// Taken out of a parent, the row is in the gap under all its sub-items.
	const gap = gapNumber( gapBeforeId( drop, tree ), tree );
	if ( direction === 'up' || direction === 'down' ) {
		const step = direction === 'down' ? 1 : -1;
		for (
			let next = gap + step;
			next >= 0 && next <= others.length;
			next += step
		) {
			const found = dropInGap( next, 0, tree, openedId );
			if ( found ) {
				return goTo( found );
			}
		}
		return null;
	}
	const step = direction === 'in' ? 1 : -1;
	const deepest = gap ? depthOf( others[ gap - 1 ].id ) + 1 : 0;
	const current = drop
		? subItemDropDepth( drop, tree )
		: depthOf( draggedId );
	for (
		let level = current + step;
		level >= 0 && level <= deepest;
		level += step
	) {
		const found = dropAtLevel( gap, level, tree );
		if ( found ) {
			return goTo( found );
		}
	}
	return null;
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
