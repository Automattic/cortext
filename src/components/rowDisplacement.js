import { useEffect, useLayoutEffect, useRef } from '@wordpress/element';

import './DataViewRowReorder.scss';

export const ROW_DISPLACED_CLASS = 'cortext-row-reorder-target--displaced';
export const ROW_ACTIVE_CLASS = 'cortext-row-reorder-target--active';
// On the body during a drag, so the rows slide.
export const ROW_DRAGGING_CLASS = 'cortext-row-dragging';

// Take the gap's translate out of a row's box, so it stays tied to the layout:
// measuring a moved row, even halfway there, must not feed its own move back.
function translateOf( el ) {
	const { transform } =
		el.ownerDocument?.defaultView?.getComputedStyle?.( el ) ?? el.style;
	const match = transform?.match(
		/^(?:matrix\((?:[^,]+,){4}|translate3d\()\s*(-?[\d.]+)(?:px)?\s*,\s*(-?[\d.]+)/
	);
	return match
		? { x: parseFloat( match[ 1 ] ), y: parseFloat( match[ 2 ] ) }
		: { x: 0, y: 0 };
}

export function rowRect( el ) {
	const rect = el.getBoundingClientRect();
	const { x, y } = translateOf( el );
	return {
		top: Math.round( rect.top - y ),
		left: Math.round( rect.left - x ),
		width: Math.round( rect.width ),
		height: Math.round( rect.height ),
	};
}

function clearRowDisplacements( elements ) {
	for ( const el of elements ) {
		el.classList.remove( ROW_ACTIVE_CLASS, ROW_DISPLACED_CLASS );
		el.style.removeProperty( 'transform' );
	}
}

function rowTransform( offset ) {
	return `translate3d(${ offset.x ? `${ offset.x }px` : '0' }, ${
		offset.y ? `${ offset.y }px` : '0'
	}, 0)`;
}

/**
 * Moves the rows aside for the one being dragged, which goes out of sight, and
 * puts them back when the drag ends.
 *
 * @param {Object[]} renderedRows Rows on screen, as `{ rowId, el }`.
 * @param {?Object}  displacement `{ movingIds, offsets }`, or null at rest.
 */
export function useRowDisplacement( renderedRows, displacement ) {
	const changedRowsRef = useRef( [] );
	const frameRef = useRef( null );

	useLayoutEffect( () => {
		if ( frameRef.current ) {
			window.cancelAnimationFrame( frameRef.current );
			frameRef.current = null;
		}

		if ( ! displacement ) {
			clearRowDisplacements( changedRowsRef.current );
			changedRowsRef.current = [];
			return;
		}

		const { movingIds, offsets } = displacement;
		const changedRows = [];
		const changedElements = new Set();
		const pendingTransforms = [];
		const rowsNeedingFlush = [];

		for ( const row of renderedRows ) {
			if ( movingIds.has( row.rowId ) ) {
				row.el.classList.add( ROW_ACTIVE_CLASS );
				row.el.classList.remove( ROW_DISPLACED_CLASS );
				row.el.style.removeProperty( 'transform' );
				changedRows.push( row.el );
				changedElements.add( row.el );
			} else {
				row.el.classList.remove( ROW_ACTIVE_CLASS );
			}

			const offset = offsets.get( row.rowId );
			if ( offset ) {
				if ( ! row.el.style.transform ) {
					row.el.style.transform = 'translate3d(0, 0, 0)';
					rowsNeedingFlush.push( row.el );
				}
				pendingTransforms.push( [ row.el, rowTransform( offset ) ] );
				row.el.classList.add( ROW_DISPLACED_CLASS );
				changedRows.push( row.el );
				changedElements.add( row.el );
			}
		}

		for ( const el of changedRowsRef.current ) {
			if ( ! changedElements.has( el ) ) {
				clearRowDisplacements( [ el ] );
			}
		}

		for ( const el of rowsNeedingFlush ) {
			el.getBoundingClientRect();
		}

		if ( pendingTransforms.length ) {
			frameRef.current = window.requestAnimationFrame( () => {
				frameRef.current = null;
				for ( const [ el, transform ] of pendingTransforms ) {
					el.style.transform = transform;
				}
			} );
		}

		changedRowsRef.current = changedRows;
	}, [ displacement, renderedRows ] );

	useEffect( () => {
		return () => {
			if ( frameRef.current ) {
				window.cancelAnimationFrame( frameRef.current );
				frameRef.current = null;
			}
			clearRowDisplacements( changedRowsRef.current );
			changedRowsRef.current = [];
		};
	}, [] );
}
