import { Button } from '@wordpress/components';
import { closeSmall } from '@wordpress/icons';

import './InspectorRow.scss';

/**
 * A label and its value side by side in the document sidebar, as in
 * WordPress's own post sidebar, whose row the editor package keeps to itself.
 * A tertiary button in it reads as a value that can be changed.
 *
 * @param {Object}  props
 * @param {string}  props.label     Name of the value.
 * @param {string}  props.labelFor  ID of the field the label is for, if any.
 * @param {boolean} props.isText    Whether the value is plain text, which wraps
 *                                  from the label's first line.
 * @param {string}  props.className Class for the row.
 * @param {Element} props.children  The value, or the controls to change it.
 */
export default function InspectorRow( {
	label,
	labelFor,
	isText = false,
	className,
	children,
} ) {
	const Label = labelFor ? 'label' : 'div';
	return (
		<div
			className={ [ 'cortext-inspector-row', className ]
				.filter( Boolean )
				.join( ' ' ) }
		>
			<Label
				className="cortext-inspector-row__label"
				htmlFor={ labelFor }
			>
				{ label }
			</Label>
			<div
				className={
					'cortext-inspector-row__value' +
					( isText ? ' is-text' : '' )
				}
			>
				{ children }
			</div>
		</div>
	);
}

// The × that takes a row's value away.
export function RemoveValueButton( { label, isBusy, onClick } ) {
	return (
		<Button
			className="cortext-inspector-row__remove"
			icon={ closeSmall }
			size="small"
			label={ label }
			onClick={ onClick }
			isBusy={ isBusy }
			disabled={ isBusy }
		/>
	);
}
