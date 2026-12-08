import { useEffect } from '@wordpress/element';

// When the focused control goes away (a deleted comment, a thread that moved
// to the resolved list), focus falls to the page and the popover around it
// no longer closes on a click outside. This takes focus back into `ref`
// whenever `change` changes and nothing has focus.
export function useKeepFocusInside( ref, change ) {
	useEffect( () => {
		const element = ref.current;
		const activeElement = element?.ownerDocument.activeElement;
		if (
			element &&
			( ! activeElement || activeElement === element.ownerDocument.body )
		) {
			element.focus();
		}
	}, [ ref, change ] );
}
