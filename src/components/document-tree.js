/**
 * Pure helpers for turning the flat list of documents (pages and collections)
 * returned by the REST API into a nested tree, and for computing the minimal
 * set of parent/menu_order updates needed when a document is dragged to a new
 * spot.
 */

/**
 * Build a tree from a flat array of page records.
 *
 * @param {Array} pages Flat array of page records (with id, parent, menu_order).
 * @return {Array} Root nodes: { page, children }. Orphans (whose parent is
 *                 not in the set) are promoted to roots. Siblings are sorted
 *                 by menu_order, then id.
 */
export function buildTree( pages ) {
	const map = new Map();
	pages.forEach( ( page ) => {
		map.set( page.id, { page, children: [] } );
	} );

	const roots = [];
	pages.forEach( ( page ) => {
		const node = map.get( page.id );
		if ( page.parent && map.has( page.parent ) ) {
			map.get( page.parent ).children.push( node );
		} else {
			roots.push( node );
		}
	} );

	const sortSiblings = ( nodes ) => {
		nodes.sort( ( a, b ) => {
			const ao = a.page.menu_order || 0;
			const bo = b.page.menu_order || 0;
			if ( ao !== bo ) {
				return ao - bo;
			}
			return a.page.id - b.page.id;
		} );
		nodes.forEach( ( n ) => sortSiblings( n.children ) );
	};
	sortSiblings( roots );

	return roots;
}

/**
 * Returns the first document in the same ordering used by the sidebar tree.
 *
 * @param {Array} pages Flat page list.
 * @return {Object|null} First root page, or null when there are no pages.
 */
export function firstDocumentInTree( pages ) {
	return buildTree( pages )[ 0 ]?.page ?? null;
}

/**
 * Collect ancestor page IDs for a page, nearest parent first.
 * Used to expand the sidebar path for the active page after a reload.
 *
 * @param {number} pageId Active page ID.
 * @param {Array}  pages  Flat page list.
 * @return {number[]} Ancestor IDs, nearest parent first.
 */
export function collectAncestorIds( pageId, pages ) {
	const byId = new Map( pages.map( ( p ) => [ p.id, p ] ) );
	const out = [];
	const seen = new Set( [ pageId ] );
	let current = byId.get( pageId );

	while ( current?.parent && byId.has( current.parent ) ) {
		if ( seen.has( current.parent ) ) {
			break;
		}
		out.push( current.parent );
		seen.add( current.parent );
		current = byId.get( current.parent );
	}

	return out;
}

/**
 * True iff `descendantId` is anywhere in the ancestor chain of `ancestorId`.
 * Used to reject drops that would create a cycle.
 *
 * @param {number} descendantId Candidate descendant.
 * @param {number} ancestorId   Candidate ancestor.
 * @param {Array}  pages        Flat page list.
 * @return {boolean} True if descendantId is a descendant of ancestorId.
 */
export function isDescendantOf( descendantId, ancestorId, pages ) {
	const byId = new Map( pages.map( ( p ) => [ p.id, p ] ) );
	let current = byId.get( descendantId );
	while ( current && current.parent ) {
		if ( current.parent === ancestorId ) {
			return true;
		}
		current = byId.get( current.parent );
	}
	return false;
}

function childrenOf( parentId, pages, excludeId ) {
	return pages
		.filter( ( p ) => ( p.parent || 0 ) === parentId && p.id !== excludeId )
		.sort( ( a, b ) => ( a.menu_order || 0 ) - ( b.menu_order || 0 ) );
}

/**
 * Where a moved document would land: its new parent and its slot among that
 * parent's other children. Returns `null` when the place doesn't exist or
 * would create a cycle.
 *
 * @param {number}                    draggedId ID of the document being moved.
 * @param {number}                    overId    ID of the document it goes before, after or inside. `0` with `inside` is the top level.
 * @param {'before'|'after'|'inside'} zone
 * @param {Array}                     pages     Flat page list.
 * @return {null | {parent: number, index: number, siblings: Array}} The
 *         new parent, the slot, and the parent's other children in order.
 */
export function dropDestination( draggedId, overId, zone, pages ) {
	if ( draggedId === overId ) {
		return null;
	}
	if ( isDescendantOf( overId, draggedId, pages ) ) {
		return null;
	}
	if ( ! pages.some( ( p ) => p.id === draggedId ) ) {
		return null;
	}

	if ( zone === 'inside' ) {
		if ( overId && ! pages.some( ( p ) => p.id === overId ) ) {
			return null;
		}
		const siblings = childrenOf( overId, pages, draggedId );
		return { parent: overId, index: siblings.length, siblings };
	}

	const over = pages.find( ( p ) => p.id === overId );
	if ( ! over ) {
		return null;
	}
	const parent = over.parent || 0;
	const siblings = childrenOf( parent, pages, draggedId );
	const overIdx = siblings.findIndex( ( s ) => s.id === overId );
	return {
		parent,
		index: zone === 'before' ? overIdx : overIdx + 1,
		siblings,
	};
}

/**
 * Given a drag source, a hover target, and a drop zone, return the minimal
 * set of record updates needed to persist the move. Returns `null` if the
 * drop would be a no-op or would create a cycle.
 *
 * @param {number}                    draggedId ID of the page being dragged.
 * @param {number}                    overId    ID of the page the cursor is hovering over. `0` with `inside` is the top level.
 * @param {'before'|'after'|'inside'} zone
 * @param {Array}                     pages     Flat page list.
 * @return {null | Array<{id: number, parent?: number, menu_order?: number}>}
 *         First entry is always the dragged page's update; remaining entries
 *         are sibling reshuffles whose menu_order actually needs to change.
 */
export function computeDropTarget( draggedId, overId, zone, pages ) {
	const destination = dropDestination( draggedId, overId, zone, pages );
	if ( ! destination ) {
		return null;
	}
	const { parent: newParent, index: insertIndex, siblings } = destination;
	const dragged = pages.find( ( p ) => p.id === draggedId );

	const updates = [
		{ id: draggedId, parent: newParent, menu_order: insertIndex },
	];

	siblings.forEach( ( sibling, i ) => {
		const nextOrder = i >= insertIndex ? i + 1 : i;
		if ( ( sibling.menu_order || 0 ) !== nextOrder ) {
			updates.push( { id: sibling.id, menu_order: nextOrder } );
		}
	} );

	// No-op guard: same parent + same slot.
	if (
		( dragged.parent || 0 ) === newParent &&
		( dragged.menu_order || 0 ) === insertIndex &&
		updates.length === 1
	) {
		return null;
	}

	return updates;
}

/**
 * The places a document can be moved into, in tree order: the top level,
 * then each document that can hold it, by the rules a drop inside follows.
 * Its current parent is left out, since it's already there.
 *
 * @param {number}   documentId      Document being moved.
 * @param {Array}    pages           Flat page list.
 * @param {Function} canHoldChildren Whether a document takes drops inside it.
 * @return {Array<{id: number, record: ?Object, ancestors: Array}>} `id` 0 is
 *         the top level; `ancestors` run from the top level down.
 */
export function moveDestinations( documentId, pages, canHoldChildren ) {
	const moving = pages.find( ( p ) => p.id === documentId );
	if ( ! moving ) {
		return [];
	}
	const currentParent = moving.parent || 0;
	const places = [];
	if ( currentParent !== 0 ) {
		places.push( { id: 0, record: null, ancestors: [] } );
	}
	const walk = ( nodes, ancestors ) =>
		nodes.forEach( ( { page, children } ) => {
			if (
				page.id !== currentParent &&
				canHoldChildren( page ) &&
				dropDestination( documentId, page.id, 'inside', pages )
			) {
				places.push( { id: page.id, record: page, ancestors } );
			}
			walk( children, [ ...ancestors, page ] );
		} );
	walk( buildTree( pages ), [] );
	return places;
}

/**
 * Compute the menu_order for a new child appended under `parentId`.
 * Used by the "Add child page" action.
 *
 * @param {number} parentId Parent page ID.
 * @param {Array}  pages    Flat page list.
 * @return {number} menu_order value to use for the new child.
 */
export function nextChildOrder( parentId, pages ) {
	const children = pages.filter( ( p ) => ( p.parent || 0 ) === parentId );
	if ( children.length === 0 ) {
		return 0;
	}
	return (
		children.reduce( ( m, c ) => Math.max( m, c.menu_order || 0 ), 0 ) + 1
	);
}
