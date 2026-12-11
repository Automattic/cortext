import {
	DropdownMenu,
	MenuGroup,
	MenuItemsChoice,
} from '@wordpress/components';
import { __ } from '@wordpress/i18n';
import { scheduled } from '@wordpress/icons';

import { isDateField } from './dateRows';

// Picks the date property a calendar or a timeline places rows by: a Date
// or Date and time property, or when rows were created or last edited.
// `label` names the menu's button.
export default function DateFieldSettings( {
	fields,
	dateField,
	label,
	onChange,
} ) {
	if ( ! dateField ) {
		return null;
	}

	return (
		<DropdownMenu
			icon={ scheduled }
			label={ label }
			toggleProps={ { size: 'compact' } }
		>
			{ ( { onClose } ) => (
				<MenuGroup label={ __( 'Show by', 'cortext' ) }>
					<MenuItemsChoice
						choices={ fields
							.filter( isDateField )
							.map( ( field ) => ( {
								value: field.id,
								label: field.label,
							} ) ) }
						value={ dateField.id }
						onSelect={ ( dateFieldId ) => {
							onChange( { dateField: dateFieldId } );
							onClose();
						} }
					/>
				</MenuGroup>
			) }
		</DropdownMenu>
	);
}
