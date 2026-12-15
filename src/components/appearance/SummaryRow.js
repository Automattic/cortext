import {
	FlexBlock,
	Icon,
	Navigator,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHStack as HStack,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalItem as Item,
} from '@wordpress/components';
import { __, isRTL } from '@wordpress/i18n';
import { chevronLeft, chevronRight } from '@wordpress/icons';

// One choice on an Appearance screen, as a row of an `ItemGroup` like the
// ones in Global Styles: what it is, what's picked, and the screen at
// `path` that changes it. A dot marks a layer changed from the look;
// `badge` sits before the chevron. Without a `path`, it only says what's
// picked.
export default function SummaryRow( {
	visual,
	label,
	value,
	isChanged,
	badge,
	path,
} ) {
	const content = (
		<HStack justify="flex-start" spacing={ 2 }>
			{ visual ? (
				<span
					className="cortext-appearance__summary-visual"
					aria-hidden="true"
				>
					{ visual }
				</span>
			) : null }
			<FlexBlock className="cortext-appearance__summary-label">
				{ label }
			</FlexBlock>
			{ value || isChanged ? (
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
			) : null }
			{ badge }
			{ path ? (
				<Icon
					icon={ isRTL() ? chevronLeft : chevronRight }
					size={ 24 }
				/>
			) : null }
		</HStack>
	);
	if ( ! path ) {
		return <Item className="cortext-appearance__summary">{ content }</Item>;
	}
	return (
		<Navigator.Button
			path={ path }
			as={ Item }
			className="cortext-appearance__summary"
		>
			{ content }
		</Navigator.Button>
	);
}
