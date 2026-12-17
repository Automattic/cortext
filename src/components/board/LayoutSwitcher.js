import { DropdownMenu, MenuGroup } from '@wordpress/components';
import { __ } from '@wordpress/i18n';

import MenuItemsIconChoice from '../MenuItemsIconChoice';
import { BOARD_LAYOUT_TYPE, layoutChoices } from '../dataViewLayouts';

// DataViews' layout menu only knows its own layouts, so collection views use
// this one, which adds Board (tech-debt.md#td-dataviews-custom-layouts). The board needs a property to group by; without
// one it is listed but can't be picked.
export default function LayoutSwitcher( { type, canUseBoard, onChange } ) {
	const choices = layoutChoices().map( ( choice ) =>
		choice.value === BOARD_LAYOUT_TYPE && ! canUseBoard
			? {
					...choice,
					disabled: true,
					info: __(
						'Needs a Status, Select or Multi-select property.',
						'cortext'
					),
			  }
			: choice
	);
	const active =
		choices.find( ( choice ) => choice.value === type ) ?? choices[ 0 ];

	return (
		<DropdownMenu
			icon={ active.icon }
			label={ __( 'Layout', 'cortext' ) }
			toggleProps={ { size: 'compact' } }
		>
			{ ( { onClose } ) => (
				<MenuGroup label={ __( 'Layout', 'cortext' ) }>
					<MenuItemsIconChoice
						choices={ choices }
						value={ active.value }
						onSelect={ ( value ) => {
							onChange( value );
							onClose();
						} }
					/>
				</MenuGroup>
			) }
		</DropdownMenu>
	);
}
