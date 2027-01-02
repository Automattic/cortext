import {
	Button,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHStack as HStack,
} from '@wordpress/components';
import { __, isRTL } from '@wordpress/i18n';
import { chevronLeft, chevronRight } from '@wordpress/icons';

// A view's title with the way back beside it, as in Global Styles. Folded,
// the sidebar keeps only the way back.
export default function SidebarScreenHeader( {
	title,
	titleId,
	onBack,
	isCollapsed = false,
} ) {
	return (
		<HStack
			className="cortext-sidebar__screen-header"
			spacing={ 2 }
			justify="flex-start"
		>
			<Button
				className="cortext-sidebar__screen-back"
				size="small"
				icon={ isRTL() ? chevronRight : chevronLeft }
				label={ __( 'Back', 'cortext' ) }
				onClick={ onBack }
			/>
			{ isCollapsed ? null : (
				<h2 id={ titleId } className="cortext-sidebar__screen-title">
					{ title }
				</h2>
			) }
		</HStack>
	);
}
