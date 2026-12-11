/**
 * WordPress dependencies
 */
import { useRefEffect } from '@wordpress/compose';

// A locked row's values and a value being edited have no role or are
// disabled, so they aren't stops.
const VALUE_SELECTOR =
	'.cortext-editable-cell__shell[role="button"], .cortext-cell-checkbox input:not([disabled])';
const CARDS_SELECTOR = '.cortext-board, .cortext-calendar, .cortext-timeline';
const STOP_SELECTOR = `${ VALUE_SELECTOR }, .cortext-title-cell__open`;

/**
 * Moves focus to the editable value before or after an element, in the
 * order they show on screen. The value takes focus without opening.
 *
 * Board, calendar and timeline cards leave empty values out and have buttons
 * between the rest, so Tab doesn't jump from value to value there.
 *
 * @param {Element} from      Where to start: a value, or the cell around it.
 * @param {number}  direction 1 for the next value, -1 for the previous one.
 * @param {string}  selector  Elements to stop at.
 * @return {boolean} Whether there was a value to move to.
 */
export function focusAdjacentValue(
	from,
	direction,
	selector = VALUE_SELECTOR
) {
	const root = from.closest( '.cortext-data-view' );
	if ( ! root || from.closest( CARDS_SELECTOR ) ) {
		return false;
	}
	const side =
		direction > 0
			? from.DOCUMENT_POSITION_FOLLOWING
			: from.DOCUMENT_POSITION_PRECEDING;
	const stops = Array.from( root.querySelectorAll( selector ) ).filter(
		( stop ) =>
			! from.contains( stop ) &&
			// The position is a bit mask.
			// eslint-disable-next-line no-bitwise
			from.compareDocumentPosition( stop ) & side
	);
	const next = direction > 0 ? stops[ 0 ] : stops[ stops.length - 1 ];
	next?.focus();
	return Boolean( next );
}

/**
 * Lets Tab and Shift+Tab move between the values of a collection, and the
 * title's Open button, when none is being edited. Past the first or last
 * one, Tab leaves as usual.
 *
 * The listener sits on the container so it runs before the block editor's
 * writing flow, which would otherwise step out of the canvas.
 *
 * @return {Function} Ref callback for the collection's container.
 */
export default function useTabBetweenValues() {
	return useRefEffect( ( node ) => {
		const onKeyDown = ( event ) => {
			if (
				event.key !== 'Tab' ||
				event.defaultPrevented ||
				event.altKey ||
				event.ctrlKey ||
				event.metaKey
			) {
				return;
			}
			const stop = event.target.closest?.( STOP_SELECTOR );
			if (
				stop &&
				focusAdjacentValue(
					stop,
					event.shiftKey ? -1 : 1,
					STOP_SELECTOR
				)
			) {
				event.preventDefault();
			}
		};
		node.addEventListener( 'keydown', onKeyDown );
		return () => node.removeEventListener( 'keydown', onKeyDown );
	}, [] );
}
