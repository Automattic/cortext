import {
	DropdownMenu,
	MenuGroup,
	MenuItemsChoice,
} from '@wordpress/components';
import { __ } from '@wordpress/i18n';
import { group } from '@wordpress/icons';

import { BOARD_STATUS_COLUMNS } from '../dataViewAdapter';
import { isBoardGroupField, isStatusField } from './boardColumns';

// Picks the property the board groups by and, for a Status, whether columns
// follow its options or its three groups.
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
						<MenuItemsChoice
							choices={ groupFields.map( ( field ) => ( {
								value: field.id,
								label: field.label,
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
				</>
			) }
		</DropdownMenu>
	);
}
