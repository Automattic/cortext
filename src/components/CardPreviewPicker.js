import { DropdownMenu, MenuGroup } from '@wordpress/components';
import { __ } from '@wordpress/i18n';
import { cover, media } from '@wordpress/icons';

import MenuItemsIconChoice from './MenuItemsIconChoice';
import { COVER_FIELD_ID } from './dataViewColumns';
import { dataViewFieldIcon } from './fields/fieldTypes';
import { filesPreviewFieldId } from './fields/filesPreviewIds';

// Picks what gallery cards show at the top: the document cover, or the first
// image of a files property. Hidden when the collection has no files
// property, since the cover is then the only choice.
export default function CardPreviewPicker( { fields, mediaField, onChange } ) {
	const filesFields = fields.filter(
		( field ) => field.cortextFieldType === 'files'
	);
	if ( filesFields.length === 0 ) {
		return null;
	}
	const choices = [
		{ value: COVER_FIELD_ID, label: __( 'Cover', 'cortext' ), icon: cover },
		...filesFields.map( ( field ) => ( {
			value: filesPreviewFieldId( field.id ),
			label: field.label,
			icon: dataViewFieldIcon( field ),
		} ) ),
	];
	return (
		<DropdownMenu
			icon={ media }
			label={ __( 'Card preview', 'cortext' ) }
			toggleProps={ { size: 'compact' } }
		>
			{ ( { onClose } ) => (
				<MenuGroup label={ __( 'Card preview', 'cortext' ) }>
					<MenuItemsIconChoice
						choices={ choices }
						value={ mediaField ?? COVER_FIELD_ID }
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
