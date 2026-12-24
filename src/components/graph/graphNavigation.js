// Moving around the graph with the arrow keys. Kept apart from the canvas so
// it can be tested without drawing anything.

// An arrow reaches documents within 60° of its direction.
const ARROW_REACH = Math.cos( Math.PI / 3 );
// A linked document counts as this much closer than an unlinked one.
const LINKED_BONUS = 0.6;

/**
 * The document an arrow key moves to from `from`: the nearest one in that
 * direction, with linked documents a little closer than the rest.
 *
 * @param {Object}   from      Document the keyboard is on, with `x` and `y`.
 * @param {Object[]} nodes     Every document on the map.
 * @param {number[]} direction Unit vector of the arrow, like `[ 1, 0 ]`.
 * @param {Set}      linked    Ids of the documents `from` links to.
 * @return {?Object} The document to move to, or null when none lies that way.
 */
export function closestToward( from, nodes, [ dx, dy ], linked ) {
	let best = null;
	let bestScore = Infinity;
	nodes.forEach( ( node ) => {
		const vx = node.x - from.x;
		const vy = node.y - from.y;
		const distance = Math.hypot( vx, vy );
		if ( ! distance ) {
			return;
		}
		const alignment = ( vx * dx + vy * dy ) / distance;
		if ( alignment < ARROW_REACH ) {
			return;
		}
		const score =
			distance *
			( 2 - alignment ) *
			( linked.has( node.id ) ? LINKED_BONUS : 1 );
		if ( score < bestScore ) {
			best = node;
			bestScore = score;
		}
	} );
	return best;
}

// Whether a document shows on a map of this size, `margin` away from its edges.
export function isInView( node, { x, y, k }, { width, height }, margin = 0 ) {
	const sx = x + node.x * k;
	const sy = y + node.y * k;
	return (
		sx >= margin &&
		sy >= margin &&
		sx <= width - margin &&
		sy <= height - margin
	);
}
