import { DragOverlay } from '@dnd-kit/core';
import { createPortal, useState } from '@wordpress/element';

// Above the popovers (`.components-popover` sits at 1000000).
const POPOVER_DRAG_OVERLAY_Z_INDEX = 1000001;

/**
 * The drag overlay of a list in a popover or menu. A popover is placed with a
 * transform, which would carry a fixed overlay inside it along, so the copy
 * is drawn in the body of the popover's document, above the popover.
 *
 * @param {Object} props Props for the drag overlay, with its content.
 */
export default function PopoverDragOverlay( props ) {
	const [ anchor, setAnchor ] = useState( null );
	const body = anchor?.ownerDocument?.body;
	return (
		<>
			<span ref={ setAnchor } hidden />
			{ body
				? createPortal(
						<DragOverlay
							zIndex={ POPOVER_DRAG_OVERLAY_Z_INDEX }
							{ ...props }
						/>,
						body
				  )
				: null }
		</>
	);
}

/**
 * The listeners of a handle that can be dragged with the keyboard inside a
 * popover. A popover closes on an Escape nothing else took; while the item is
 * dragged, Escape only cancels the drag.
 *
 * @param {Object}  listeners  The handle's drag listeners.
 * @param {boolean} isDragging Whether the handle's item is being dragged.
 * @return {Object} The listeners to spread on the handle.
 */
export function popoverDragListeners( listeners, isDragging ) {
	if ( ! isDragging ) {
		return listeners;
	}
	return {
		...listeners,
		onKeyDown: ( event ) => {
			if ( event.key === 'Escape' ) {
				event.preventDefault();
			}
			listeners?.onKeyDown?.( event );
		},
	};
}
