import { getClientRect } from '@dnd-kit/core';

// A dragged card leaves its place while its copy follows the pointer. The
// copy is placed and sized from the card's box, so the box from the start of
// the drag stands in for it until the drop lands.
const boxes = new WeakMap();

export default boxes;

export const DRAGGED_CARD_MEASURING = {
	draggable: {
		measure: ( node ) => boxes.get( node ) ?? getClientRect( node ),
	},
};
