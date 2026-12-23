import {
	DropdownMenu,
	MenuGroup,
	MenuItem,
	MenuItemsChoice,
} from '@wordpress/components';
import { __ } from '@wordpress/i18n';
import { check, scheduled } from '@wordpress/icons';

import { isDateField } from './dateRows';

// The choice for a timeline whose bars end on the start's own end date.
const OWN_END = '';

// Picks the date property a calendar or a timeline places rows by: a Date
// or Date and time property, or when rows were created or last edited.
// `label` names the menu's button. With `withEnd`, it also picks the
// property a timeline's bars end on, or none for the start's own end. With
// `withWeekends`, it shows or hides Saturdays and Sundays; `weekends` is
// whether they show.
export default function DateFieldSettings( {
	fields,
	dateField,
	endField = null,
	withEnd = false,
	withWeekends = false,
	weekends = true,
	label,
	onChange,
} ) {
	const dateFields = fields.filter( isDateField );

	return (
		<DropdownMenu
			icon={ scheduled }
			label={ label }
			toggleProps={ { size: 'compact' } }
		>
			{ ( { onClose } ) => (
				<>
					<MenuGroup
						label={
							withEnd
								? __( 'Starts on', 'cortext' )
								: __( 'Show by', 'cortext' )
						}
					>
						<MenuItemsChoice
							choices={ dateFields.map( ( field ) => ( {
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
					{ withEnd ? (
						<MenuGroup label={ __( 'Ends on', 'cortext' ) }>
							<MenuItemsChoice
								choices={ [
									{
										value: OWN_END,
										label: __(
											'Its own end date',
											'cortext'
										),
									},
									...dateFields
										.filter(
											( field ) =>
												field.id !== dateField.id
										)
										.map( ( field ) => ( {
											value: field.id,
											label: field.label,
										} ) ),
								] }
								value={ endField?.id ?? OWN_END }
								onSelect={ ( endFieldId ) => {
									onChange( { endField: endFieldId } );
									onClose();
								} }
							/>
						</MenuGroup>
					) : null }
					{ withWeekends ? (
						<MenuGroup>
							<MenuItem
								role="menuitemcheckbox"
								isSelected={ weekends }
								icon={ weekends ? check : null }
								onClick={ () =>
									onChange( { weekends: ! weekends } )
								}
							>
								{ __( 'Show weekends', 'cortext' ) }
							</MenuItem>
						</MenuGroup>
					) : null }
				</>
			) }
		</DropdownMenu>
	);
}
