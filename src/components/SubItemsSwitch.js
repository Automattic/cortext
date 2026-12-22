import { PanelBody, ToggleControl } from '@wordpress/components';
import { __ } from '@wordpress/i18n';

import useSubItemsSwitch from '../hooks/useSubItemsSwitch';

// The switch in a table's View options. People who can't change the
// collection don't get it.
export function SubItemsViewOption( { collectionId } ) {
	const { isOn, canEdit, isSaving, setIsOn } =
		useSubItemsSwitch( collectionId );
	return canEdit ? (
		<ToggleControl
			__nextHasNoMarginBottom
			label={ __( 'Sub-items', 'cortext' ) }
			help={ __( 'Applies to the whole collection.', 'cortext' ) }
			checked={ isOn }
			disabled={ isSaving }
			onChange={ setIsOn }
		/>
	) : null;
}

// The same switch, in the collection's details.
export default function SubItemsPanel( { collectionId } ) {
	const { isOn, canEdit, isSaving, setIsOn } =
		useSubItemsSwitch( collectionId );
	return (
		<PanelBody title={ __( 'Sub-items', 'cortext' ) } initialOpen={ false }>
			<ToggleControl
				__nextHasNoMarginBottom
				label={ __( 'Documents can have sub-items', 'cortext' ) }
				help={
					isOn
						? __(
								'Applies to the whole collection, not only this view. Turning it off keeps the Parent and Sub-items properties and their values.',
								'cortext'
						  )
						: __(
								'Nest documents under one another, with the Parent and Sub-items properties. Applies to the whole collection, not only this view.',
								'cortext'
						  )
				}
				checked={ isOn }
				disabled={ ! canEdit || isSaving }
				onChange={ setIsOn }
			/>
		</PanelBody>
	);
}
