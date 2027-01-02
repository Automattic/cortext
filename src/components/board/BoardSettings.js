import {
	DropdownMenu,
	MenuGroup,
	MenuItem,
	MenuItemsChoice,
} from '@wordpress/components';
import { __ } from '@wordpress/i18n';
import { check, group } from '@wordpress/icons';

import MenuItemsIconChoice from '../MenuItemsIconChoice';
import { BOARD_STATUS_COLUMNS } from '../dataViewAdapter';
import { dataViewFieldIcon } from '../fields/fieldTypes';
import { isBoardGroupField, isStatusField } from './boardColumns';

// Picks the property the board groups by and, for a Status, whether columns
// follow its options or its three groups. Then their order, and whether the
// ones without cards show.
export default function BoardSettings( {
	fields,
	groupField,
	layout,
	onChange,
} ) {
	if ( ! groupField ) {
		return null;
	}
	const groupFields = fields.filter( isBoardGroupField );
	const statusColumnLabels = {
		options: __( 'One per option', 'cortext' ),
		groups: __( 'One per group', 'cortext' ),
	};

	return (
		<DropdownMenu
			icon={ group }
			label={ __( 'Board columns', 'cortext' ) }
			toggleProps={ { size: 'compact' } }
		>
			{ ( { onClose } ) => (
				<>
					<MenuGroup label={ __( 'Group by', 'cortext' ) }>
						<MenuItemsIconChoice
							choices={ groupFields.map( ( field ) => ( {
								value: field.id,
								label: field.label,
								icon: dataViewFieldIcon( field ),
							} ) ) }
							value={ groupField.id }
							onSelect={ ( groupFieldId ) => {
								onChange( { groupField: groupFieldId } );
								onClose();
							} }
						/>
					</MenuGroup>
					{ isStatusField( groupField ) ? (
						<MenuGroup label={ __( 'Columns', 'cortext' ) }>
							<MenuItemsChoice
								choices={ BOARD_STATUS_COLUMNS.map(
									( value ) => ( {
										value,
										label: statusColumnLabels[ value ],
									} )
								) }
								value={
									layout?.statusColumns ??
									BOARD_STATUS_COLUMNS[ 0 ]
								}
								onSelect={ ( statusColumns ) => {
									onChange( { statusColumns } );
									onClose();
								} }
							/>
						</MenuGroup>
					) : null }
					<MenuGroup>
						{ [
							[
								'reverseColumns',
								__( 'Reverse order', 'cortext' ),
							],
							[
								'hideEmptyColumns',
								__( 'Hide empty columns', 'cortext' ),
							],
						].map( ( [ key, label ] ) => (
							<MenuItem
								key={ key }
								role="menuitemcheckbox"
								isSelected={ layout?.[ key ] === true }
								icon={ layout?.[ key ] ? check : null }
								onClick={ () =>
									onChange( {
										[ key ]: ! layout?.[ key ],
									} )
								}
							>
								{ label }
							</MenuItem>
						) ) }
					</MenuGroup>
				</>
			) }
		</DropdownMenu>
	);
}
