// Placing titles on a small map. Kept apart from the canvas so it can be
// tested without drawing anything.

// Room between a title and its document, and between it and the map's edges.
const GAP = 2;
const EDGE = 4;
// Covering the open document is as bad as covering this many others.
const OPEN_WEIGHT = 3;

function covers( box, { x, y, radius } ) {
	const dx = x - Math.max( box.left, Math.min( x, box.right ) );
	const dy = y - Math.max( box.top, Math.min( y, box.bottom ) );
	return Math.hypot( dx, dy ) < radius;
}

/**
 * Where a document's title goes: right under it or right over it, whichever
 * covers fewer documents, above all not the open one. It's centered together
 * with its icon, and only moves sideways to stay inside the map.
 *
 * @param {Object}   options
 * @param {Object}   options.node     Document, with `x`, `y` and `radius` on screen.
 * @param {number}   options.width    Width of the title.
 * @param {number}   options.iconRoom Width of the icon before it, with its gap.
 * @param {number}   options.height   Height of the title.
 * @param {Object}   options.size     Size of the map.
 * @param {Object[]} options.others   The other documents, like `node`, with `isOpen`.
 * @param {?string}  options.previous The `side` it was on, kept on a tie.
 * @return {?Object} The box of both, its `side` and the `textLeft` of the
 *                   title, or null when there's no room for it.
 */
export function placeTitle( {
	node,
	width,
	iconRoom = 0,
	height,
	size,
	others,
	previous = null,
} ) {
	// A document panned out of the map takes its title along.
	if ( node.x < 0 || node.x > size.width ) {
		return null;
	}
	const fullWidth = iconRoom + width;
	const left = Math.max(
		EDGE,
		Math.min( node.x - fullWidth / 2, size.width - fullWidth - EDGE )
	);
	const places = [
		{ side: 'under', top: node.y + node.radius + GAP },
		{ side: 'over', top: node.y - node.radius - GAP - height },
	]
		.filter(
			( { top } ) => top >= EDGE && top + height <= size.height - EDGE
		)
		.map( ( { side, top } ) => {
			const box = {
				left,
				top,
				right: left + fullWidth,
				bottom: top + height,
			};
			const covered = others.filter( ( other ) => covers( box, other ) );
			return {
				...box,
				textLeft: left + iconRoom,
				side,
				covered: covered.reduce(
					( sum, { isOpen } ) => sum + ( isOpen ? OPEN_WEIGHT : 1 ),
					0
				),
			};
		} );
	places.sort(
		( a, b ) =>
			a.covered - b.covered ||
			( b.side === previous ) - ( a.side === previous )
	);
	return places[ 0 ] ?? null;
}

/**
 * Cuts `text` with an ellipsis to fit in `width`.
 *
 * @param {string}   text    Text to fit.
 * @param {number}   width   Room for it.
 * @param {Function} measure Width of a text.
 * @return {string} The text, cut if it's too long.
 */
export function fitText( text, width, measure ) {
	if ( measure( text ) <= width ) {
		return text;
	}
	const letters = Array.from( text );
	while (
		letters.length > 1 &&
		measure( `${ letters.join( '' ).trimEnd() }…` ) > width
	) {
		letters.pop();
	}
	return `${ letters.join( '' ).trimEnd() }…`;
}
