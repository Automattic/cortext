import { Button, Icon } from '@wordpress/components';
import { chevronRight } from '@wordpress/icons';

// One choice on the Appearance overview: what it is, what's picked, and a
// way in. Without `onClick` it only reports the choice.
export default function SummaryRow( { visual, label, value, onClick } ) {
	const content = (
		<>
			<span className="cortext-appearance__summary-visual">
				{ visual }
			</span>
			<span className="cortext-appearance__summary-label">{ label }</span>
			<span className="cortext-appearance__summary-value">{ value }</span>
			{ onClick ? <Icon icon={ chevronRight } size={ 20 } /> : null }
		</>
	);
	if ( ! onClick ) {
		return <div className="cortext-appearance__summary">{ content }</div>;
	}
	return (
		<Button
			className="cortext-appearance__summary"
			onClick={ onClick }
			__next40pxDefaultSize
		>
			{ content }
		</Button>
	);
}
