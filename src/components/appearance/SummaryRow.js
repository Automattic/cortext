import { Button, Icon } from '@wordpress/components';
import { __ } from '@wordpress/i18n';
import { chevronRight } from '@wordpress/icons';

// One choice on an Appearance screen: what it is, what's picked below it,
// and a way in. A dot marks a layer changed from the look. Without `onClick` it
// only reports the choice. `opens` names the screen it opens, so focus
// returns to it from there.
export default function SummaryRow( {
	visual,
	label,
	value,
	isChanged,
	opens,
	onClick,
} ) {
	const content = (
		<>
			{ visual ? (
				<span
					className="cortext-appearance__summary-visual"
					aria-hidden="true"
				>
					{ visual }
				</span>
			) : null }
			<span className="cortext-appearance__summary-text">
				<span className="cortext-appearance__summary-label">
					{ label }
				</span>
				<span className="cortext-appearance__summary-value">
					{ isChanged ? (
						<span className="cortext-appearance__changed">
							<span className="screen-reader-text">
								{ __( 'Changed from the look', 'cortext' ) }
							</span>
						</span>
					) : null }
					{ value }
				</span>
			</span>
			{ onClick ? <Icon icon={ chevronRight } size={ 20 } /> : null }
		</>
	);
	if ( ! onClick ) {
		return <div className="cortext-appearance__summary">{ content }</div>;
	}
	return (
		<Button
			className="cortext-appearance__summary"
			data-opens={ opens }
			onClick={ onClick }
			__next40pxDefaultSize
		>
			{ content }
		</Button>
	);
}
