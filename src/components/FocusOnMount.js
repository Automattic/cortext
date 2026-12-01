import { useFocusOnMount } from '@wordpress/compose';

// Moves focus into its children when they mount. A popover that swaps its
// content in place needs it: the control that had focus goes away with the old
// content, and with focus left on the page the popover no longer closes on
// Escape or on a click outside.
export default function FocusOnMount( { children } ) {
	const ref = useFocusOnMount( 'firstElement' );
	return <div ref={ ref }>{ children }</div>;
}
