import { Button } from '@wordpress/components';
import { __ } from '@wordpress/i18n';
import { chevronDown, chevronUp } from '@wordpress/icons';

/**
 * The buttons that go from one change of a version to the next.
 *
 * @param {Object}   props
 * @param {number}   props.index  The change the reader is at.
 * @param {number}   props.count  How many there are.
 * @param {Function} props.goTo   Goes to another.
 * @param {string}   [props.size] Button size.
 */
export default function RevisionArrows( { index, count, goTo, size } ) {
	return (
		<>
			<Button
				icon={ chevronUp }
				label={ __( 'Previous change', 'cortext' ) }
				accessibleWhenDisabled
				disabled={ index === 0 }
				onClick={ () => goTo( index - 1 ) }
				size={ size }
			/>
			<Button
				icon={ chevronDown }
				label={ __( 'Next change', 'cortext' ) }
				accessibleWhenDisabled
				disabled={ index >= count - 1 }
				onClick={ () => goTo( index + 1 ) }
				size={ size }
			/>
		</>
	);
}
