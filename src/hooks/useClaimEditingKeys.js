/**
 * WordPress dependencies
 */
import { useRefEffect } from '@wordpress/compose';

// Marks an element whose own handler moves focus on Tab, like a cell editor
// that saves and moves on to the next value.
export const HANDLES_TAB_ATTRIBUTE = 'data-cortext-handles-tab';

/**
 * Keeps editing keys away from the block editor's writing flow.
 *
 * Collections and properties render inside the editor canvas, whose
 * writing flow listens for keys on the canvas body. It moves focus to the
 * "Editor canvas" stop on any Escape nobody has claimed, and steps out of
 * the canvas on Tab unless the next stop is a form element. React's
 * handlers run after that listener, so a component can't claim those keys
 * itself. This listener sits on the container, which the key reaches
 * first, and marks the key as handled. React's handlers still run.
 *
 * @param {Object}  options
 * @param {?string} options.escapeWithin Selector Escape must come from to be
 *                                       claimed. Leave empty to claim every
 *                                       Escape in the container.
 * @return {Function} Ref callback for the container.
 */
export default function useClaimEditingKeys( { escapeWithin = null } = {} ) {
	return useRefEffect(
		( node ) => {
			const onKeyDown = ( event ) => {
				if (
					event.defaultPrevented ||
					event.altKey ||
					event.ctrlKey ||
					event.metaKey
				) {
					return;
				}
				const target = event.target;
				if ( event.key === 'Escape' && ! event.shiftKey ) {
					if ( ! escapeWithin || target.closest?.( escapeWithin ) ) {
						event.preventDefault();
					}
					return;
				}
				if (
					event.key === 'Tab' &&
					target.closest?.( `[${ HANDLES_TAB_ATTRIBUTE }]` )
				) {
					event.preventDefault();
				}
			};
			node.addEventListener( 'keydown', onKeyDown );
			return () => node.removeEventListener( 'keydown', onKeyDown );
		},
		[ escapeWithin ]
	);
}
