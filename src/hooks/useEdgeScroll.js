import { useEffect } from '@wordpress/element';

// How close to the top or bottom edge the pointer starts scrolling, and the
// speed right at the edge, in pixels per second.
const EDGE_SIZE = 64;
const MAX_SPEED = 1100;
// How far the pointer has to head for an edge first, so picking up a row that
// sits next to one doesn't scroll.
const INTENT_DISTANCE = 10;
// A frame that took longer than this counts as this long.
const MAX_FRAME_TIME = 50;

// How fast to scroll for a pointer at `y`: negative is up, 0 is away from the
// edges.
export function edgeScrollSpeed( y, { top, bottom } ) {
	const size = Math.min( EDGE_SIZE, ( bottom - top ) / 4 );
	const speedAt = ( distance ) =>
		MAX_SPEED * Math.min( 1, Math.max( 0, 1 - distance / size ) ) ** 2;
	return speedAt( bottom - y ) - speedAt( y - top );
}

// The part of the window a scroller shows. The page shows in all of it.
function visibleBox( scroller ) {
	const { scrollingElement, defaultView } = scroller.ownerDocument;
	const page = {
		top: 0,
		left: 0,
		bottom: defaultView.innerHeight,
		right: defaultView.innerWidth,
	};
	if ( scroller === scrollingElement ) {
		return page;
	}
	const rect = scroller.getBoundingClientRect();
	return {
		top: Math.max( page.top, rect.top ),
		left: Math.max( page.left, rect.left ),
		bottom: Math.min( page.bottom, rect.bottom ),
		right: Math.min( page.right, rect.right ),
	};
}

/**
 * Scrolls up or down while something is dragged near the top or bottom edge,
 * faster the closer it gets. Never sideways.
 *
 * dnd-kit has its own, but it can't scroll the canvas: it doesn't count an
 * iframe's page as something that scrolls.
 *
 * @param {Object}   options
 * @param {boolean}  options.isDragging   Whether a drag is on.
 * @param {Object}   options.pointerRef   Ref to where the pointer is in the scrollers' window, as
 *                                        `{ x, y }`, or to null to stop.
 * @param {Function} options.getScrollers Returns the elements that may scroll, innermost first.
 */
export default function useEdgeScroll( {
	isDragging,
	pointerRef,
	getScrollers,
} ) {
	useEffect( () => {
		if ( ! isDragging ) {
			return undefined;
		}
		// Only what scrolls before the rows make room, which can overflow the
		// table by a row.
		const scrollers = getScrollers().filter(
			( { scrollHeight, clientHeight } ) => scrollHeight > clientHeight
		);
		if ( scrollers.length === 0 ) {
			return undefined;
		}
		const { defaultView } = scrollers[ 0 ].ownerDocument;
		let frame;
		let lastTime = null;
		let highest = Infinity;
		let lowest = -Infinity;
		let rest = 0;

		const step = ( time ) => {
			frame = defaultView.requestAnimationFrame( step );
			const previousTime = lastTime;
			lastTime = time;
			const pointer = pointerRef.current;
			if ( ! pointer || previousTime === null ) {
				return;
			}
			const elapsed = Math.min( MAX_FRAME_TIME, time - previousTime );
			const { x, y } = pointer;
			highest = Math.min( highest, y );
			lowest = Math.max( lowest, y );

			for ( const scroller of scrollers ) {
				const box = visibleBox( scroller );
				const speed =
					x >= box.left && x <= box.right
						? edgeScrollSpeed( y, box )
						: 0;
				const isHeadedThere =
					speed > 0
						? y - highest > INTENT_DISTANCE
						: lowest - y > INTENT_DISTANCE;
				if ( ! speed || ! isHeadedThere ) {
					continue;
				}
				// Whole pixels, so slow scrolling isn't rounded away.
				const distance = rest + ( speed * elapsed ) / 1000;
				const whole = Math.trunc( distance );
				const before = scroller.scrollTop;
				scroller.scrollBy( { top: whole, behavior: 'instant' } );
				if ( ! whole || scroller.scrollTop !== before ) {
					rest = distance - whole;
					return;
				}
				// It's at its end: what's around it may go on.
			}
			rest = 0;
		};
		frame = defaultView.requestAnimationFrame( step );
		return () => defaultView.cancelAnimationFrame( frame );
	}, [ getScrollers, isDragging, pointerRef ] );
}
