import {
	DropdownMenu,
	MenuGroup,
	MenuItem,
	MenuItemsChoice,
} from '@wordpress/components';
import { __ } from '@wordpress/i18n';
import { check, scheduled } from '@wordpress/icons';

import { isColorField } from './colorBy';
import { isDateField } from './dateRows';

// The choice for a timeline whose bars end on the start's own end date.
const OWN_END = '';
// The choice for cards and bars without a color.
const NO_COLOR = '';

// Picks the date property a calendar or a timeline places rows by: a Date
// or Date and time property, or when rows were created or last edited.
// `label` names the menu's button. With `withEnd`, it also picks the
// property a timeline's bars end on, or none for the start's own end. With
// `withWeekends`, it shows or hides Saturdays and Sundays; `weekends` is
// whether they show. It also picks the option property cards and bars take
// their color from, `colorField`, or none.
export default function DateFieldSettings( {
	fields,
	dateField,
	endField = null,
	withEnd = false,
	withWeekends = false,
	weekends = true,
	colorField = null,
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
					<MenuGroup label={ __( 'Color by', 'cortext' ) }>
						<MenuItemsChoice
							choices={ [
								{
									value: NO_COLOR,
									label: __( 'No color', 'cortext' ),
								},
								...fields
									.filter( isColorField )
									.map( ( field ) => ( {
										value: field.id,
										label: field.label,
									} ) ),
							] }
							value={ colorField?.id ?? NO_COLOR }
							onSelect={ ( colorFieldId ) => {
								onChange( { colorField: colorFieldId } );
								onClose();
							} }
						/>
					</MenuGroup>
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
