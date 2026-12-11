import {
	DropdownMenu,
	MenuGroup,
	MenuItemsChoice,
} from '@wordpress/components';
import { __ } from '@wordpress/i18n';
import { scheduled } from '@wordpress/icons';

import { isCalendarDateField } from './calendarGrid';

// Picks the date property the calendar places rows by: a Date or Date and
// time property, or when rows were created or last edited.
export default function CalendarSettings( { fields, dateField, onChange } ) {
	if ( ! dateField ) {
		return null;
	}

	return (
		<DropdownMenu
			icon={ scheduled }
			label={ __( 'Calendar date', 'cortext' ) }
			toggleProps={ { size: 'compact' } }
		>
			{ ( { onClose } ) => (
				<MenuGroup label={ __( 'Show by', 'cortext' ) }>
					<MenuItemsChoice
						choices={ fields
							.filter( isCalendarDateField )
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
