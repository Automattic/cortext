import { Button } from '@wordpress/components';

import './RowAction.scss';

/**
 * A small button at the end of a row's name, such as Open in a collection's
 * table or Use and Edit in a templates list. It shows with its row; see
 * RowAction.scss.
 *
 * @param {Object} props           Button props.
 * @param {string} props.className Classes for the place it sits in.
 * @return {Element} The button.
 */
export default function RowAction( { className, ...props } ) {
	return (
		<Button
			{ ...props }
			className={ [ 'cortext-row-action', className ]
				.filter( Boolean )
				.join( ' ' ) }
			size="small"
			variant="tertiary"
		/>
	);
}
