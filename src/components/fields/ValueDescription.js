/**
 * WordPress dependencies
 */
import { useInstanceId } from '@wordpress/compose';

// Keeps the wrapper out of the button's layout.
const STYLE = { display: 'contents' };

/**
 * Returns an id for the value shown on a property's button. The button
 * keeps the property name as its label and points `aria-describedby` at
 * the value, so a screen reader says "Status, button, Done".
 *
 * @return {string} Element id.
 */
export function useValueDescriptionId() {
	return useInstanceId( useValueDescriptionId, 'cortext-value' );
}

/**
 * Wraps the value shown on a property's button.
 *
 * @param {Object}  props
 * @param {string}  props.id       Id from `useValueDescriptionId`.
 * @param {Element} props.children The value.
 */
export default function ValueDescription( { id, children } ) {
	return (
		<span id={ id } style={ STYLE }>
			{ children }
		</span>
	);
}
