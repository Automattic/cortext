/**
 * Command palette actions on the collection open in the canvas: add a
 * property, and switch the layout of its view. They show up only while the
 * user can change the collection: it isn't archived, in Trash or locked.
 */

import { store as blockEditorStore } from '@wordpress/block-editor';
import { useCommand } from '@wordpress/commands';
import { useDispatch, useSelect } from '@wordpress/data';
import { __, sprintf } from '@wordpress/i18n';
import { plus } from '@wordpress/icons';

import { layoutChoices } from './board/LayoutSwitcher';
import { isBoardGroupField } from './board/boardColumns';
import { findCanvasOwnerBlock } from './CanvasOwnerInspector';
import { changeLayoutType } from './dataViewAdapter';
import { BOARD_LAYOUT_TYPE, normalizeLayoutType } from './dataViewLayouts';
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
import useCollectionFields from '../hooks/useCollectionFields';
import { useCreateField } from '../hooks/useFieldMutations';

// The palette asks only for a name, so it offers the types that need nothing
// else. The others are added from the table.
const PALETTE_PROPERTY_TYPES = ADD_FIELD_TYPES.filter(
	( type ) => ! FIELD_TYPES_WITH_SETUP.includes( type.value )
);

function switchLabel( layout ) {
	return {
		table: __( 'Switch to table', 'cortext' ),
		grid: __( 'Switch to grid', 'cortext' ),
		list: __( 'Switch to list', 'cortext' ),
		[ BOARD_LAYOUT_TYPE ]: __( 'Switch to board', 'cortext' ),
	}[ layout ];
}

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
function SwitchLayoutCommand( { choice, owner, isAvailable, run } ) {
	const { updateBlockAttributes } = useDispatch( blockEditorStore );
	const current = normalizeLayoutType( owner?.attributes?.view?.type );

	useCommand( {
		name: `cortext/action/switch-to-${ choice.value }`,
		label: switchLabel( choice.value ),
		context: CONTEXT,
		category: 'action',
		icon: choice.icon,
		disabled: ! owner || ! isAvailable || current === choice.value,
		callback: ( { close } ) =>
			run( close, async () =>
				updateBlockAttributes( owner.clientId, {
					view: changeLayoutType(
						owner.attributes.view,
						choice.value
					),
				} )
			),
	} );

	return null;
}

function OpenCollectionCommands( { collection, run, openPrompt } ) {
	const { fields } = useCollectionFields( collection.id );
	const { canChange, owner } = useSelect(
		( select ) => ( {
			canChange: canAddPropertyTo( select, collection.id ),
			owner: findCanvasOwnerBlock(
				select( blockEditorStore ).getBlocks(),
				collection,
				collection.id
			),
		} ),
		[ collection ]
	);

	if ( ! canChange ) {
		return null;
	}

	// A board needs a property to group by, like in the layout menu.
	const canUseBoard = fields.some( isBoardGroupField );

	return (
		<>
			<AddPropertyCommand
				collectionId={ collection.id }
				run={ run }
				openPrompt={ openPrompt }
			/>
			{ layoutChoices().map( ( choice ) => (
				<SwitchLayoutCommand
					key={ choice.value }
					choice={ choice }
					owner={ owner }
					isAvailable={
						choice.value !== BOARD_LAYOUT_TYPE || canUseBoard
					}
					run={ run }
				/>
			) ) }
		</>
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
