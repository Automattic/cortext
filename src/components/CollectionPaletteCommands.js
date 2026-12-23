/**
 * Command palette actions on the collection open in the canvas: add a
 * property. It shows up only while the user can change the collection: it
 * isn't archived, in Trash or locked.
 */

import { useCommand } from '@wordpress/commands';
import { useDispatch, useSelect } from '@wordpress/data';
import { __, sprintf } from '@wordpress/i18n';
import { plus } from '@wordpress/icons';

import {
	CONTEXT,
	PromptItem,
	useOpenDocument,
	useRunFromPalette,
} from './paletteCommandUtils';
import { canAddPropertyTo } from './fields/AddPropertyForm';
import {
	ADD_FIELD_TYPES,
	FIELD_TYPES_WITH_SETUP,
	newPropertyInput,
} from './fields/fieldTypes';
import { definesTrait } from '../documents/capabilities';
import { useCreateField } from '../hooks/useFieldMutations';

// The palette asks only for a name, so it offers the types that need nothing
// else. The others are added from the table.
const PALETTE_PROPERTY_TYPES = ADD_FIELD_TYPES.filter(
	( type ) => ! FIELD_TYPES_WITH_SETUP.includes( type.value )
);

function AddPropertyCommand( { collectionId, run, openPrompt } ) {
	const { run: create } = useCreateField( collectionId );
	const { createSuccessNotice } = useDispatch( 'core/notices' );

	useCommand( {
		name: 'cortext/action/add-property',
		label: __( 'Add a property…', 'cortext' ),
		context: CONTEXT,
		category: 'action',
		icon: plus,
		callback: () =>
			openPrompt( {
				// The search field holds the name and each item names a type,
				// so no label is put together from pieces.
				placeholder: __( 'Name of the new property', 'cortext' ),
				renderItems: ( { search, close } ) => {
					const name = search.trim();
					return PALETTE_PROPERTY_TYPES.map( ( type ) => (
						<PromptItem
							key={ type.value }
							value={ `add-property-${ type.value }` }
							icon={ type.icon }
							label={ type.label }
							onSelect={ () =>
								run( close, async () => {
									const created = await create(
										newPropertyInput(
											type.value,
											name || type.label
										)
									);
									createSuccessNotice(
										sprintf(
											/* translators: %s: name of the new property */
											__( 'Added “%s”.', 'cortext' ),
											created.name
										),
										{
											id: 'cortext-property-added',
											type: 'snackbar',
										}
									);
								} )
							}
						/>
					) );
				},
			} ),
	} );

	return null;
}

// Changes the layout the way the view's own layout menu does: through the
// `view` attribute of the collection's block in the canvas, which saves with
// the collection.
function OpenCollectionCommands( { collection, run, openPrompt } ) {
	const canChange = useSelect(
		( select ) => canAddPropertyTo( select, collection.id ),
		[ collection.id ]
	);

	if ( ! canChange ) {
		return null;
	}

	return (
		<AddPropertyCommand
			collectionId={ collection.id }
			run={ run }
			openPrompt={ openPrompt }
		/>
	);
}

export default function CollectionPaletteCommands( {
	focusCanvas,
	openPrompt,
} ) {
	const { record } = useOpenDocument();
	const run = useRunFromPalette( focusCanvas );

	if ( ! definesTrait( record ) ) {
		return null;
	}

	return (
		<OpenCollectionCommands
			collection={ record }
			run={ run }
			openPrompt={ openPrompt }
		/>
	);
}
