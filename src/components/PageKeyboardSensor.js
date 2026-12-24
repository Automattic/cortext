import { KeyboardSensor } from '@dnd-kit/core';

const DRAG_KEYS = [
	'ArrowDown',
	'ArrowLeft',
	'ArrowRight',
	'ArrowUp',
	'Enter',
	'Escape',
	'Space',
	'Tab',
];

/**
 * Moves things on the page by keyboard. While one is picked up, the keys that
 * move or drop it go to the drag alone: the editor would take the arrows to
 * move the focus to another block, which scrolls the page under the drag and
 * drops the item somewhere else.
 */
export default class PageKeyboardSensor extends KeyboardSensor {
	constructor( props ) {
		super( props );
		// The window hears a key before anything on the page.
		this.windowListeners?.add(
			'keydown',
			( event ) => {
				if (
					DRAG_KEYS.includes( event.code ) &&
					// Gone when the page changes in the middle of a drag.
					props.event.target.isConnected
				) {
					event.preventDefault();
					event.stopPropagation();
					this.handleKeyDown( event );
				}
			},
			{ capture: true }
		);
	}
}
