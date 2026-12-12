import {
	DropdownMenu,
	MenuGroup,
	MenuItem,
	MenuItemsChoice,
} from '@wordpress/components';
import { store as coreStore } from '@wordpress/core-data';
import { useDispatch, useSelect } from '@wordpress/data';
import { __ } from '@wordpress/i18n';
import { check, connection } from '@wordpress/icons';
import { store as noticesStore } from '@wordpress/notices';

import { DOCUMENT_POST_TYPE } from '../../collections';
import { canAddPropertyTo } from '../fields/AddPropertyForm';
import { useCreateField } from '../../hooks/useFieldMutations';

// The relation properties that relate a collection to itself, which can list
// what each of its documents waits on.
export function selfRelations( fields, collectionId ) {
	return fields.filter(
		( field ) =>
			field.cortextType === 'relation' &&
			Number( field.relatedCollectionId ) === Number( collectionId )
	);
}

// The timeline's dependencies menu. A collection turns dependencies on by
// adding a "Blocked by" property and its reverse, "Blocking", or by naming
// one of its relations to itself; then each timeline of it can show or hide
// the arrows. `dependencyField` is the collection's property, or null;
// `arrows` whether this view shows them.
export default function DependencySettings( {
	collectionId,
	fields,
	dependencyField,
	arrows = true,
	onChange,
} ) {
	const canEdit = useSelect(
		( select ) => canAddPropertyTo( select, collectionId ),
		[ collectionId ]
	);
	const { saveEntityRecord } = useDispatch( coreStore );
	const { createErrorNotice } = useDispatch( noticesStore );
	const { run: createField, isBusy } = useCreateField( collectionId );

	if ( ! dependencyField && ! canEdit ) {
		return null;
	}

	const relations = selfRelations( fields, collectionId );

	const save = async ( fieldRecordId ) => {
		try {
			await saveEntityRecord(
				'postType',
				DOCUMENT_POST_TYPE,
				{
					id: collectionId,
					meta: {
						cortext_dependencies: fieldRecordId
							? { field: fieldRecordId }
							: null,
					},
				},
				{ throwOnError: true }
			);
		} catch {
			createErrorNotice(
				__( "Couldn't change the dependencies.", 'cortext' ),
				{ type: 'snackbar' }
			);
		}
	};
	const add = async () => {
		try {
			await createField( {
				title: __( 'Blocked by', 'cortext' ),
				type: 'relation',
				related_collection_id: collectionId,
				reverse_title: __( 'Blocking', 'cortext' ),
				dependencies: true,
			} );
		} catch {
			createErrorNotice(
				__( "Couldn't turn on dependencies.", 'cortext' ),
				{ type: 'snackbar' }
			);
		}
	};

	const turnOn = ( onClose ) => (
		<>
			<MenuGroup label={ __( 'Turn on dependencies', 'cortext' ) }>
				<MenuItem
					disabled={ isBusy }
					onClick={ async () => {
						await add();
						onClose();
					} }
				>
					{ __( 'Add Blocked by and Blocking', 'cortext' ) }
				</MenuItem>
			</MenuGroup>
			{ relations.length ? (
				<MenuGroup label={ __( 'Or use a property', 'cortext' ) }>
					{ relations.map( ( field ) => (
						<MenuItem
							key={ field.id }
							onClick={ () => {
								save( field.recordId );
								onClose();
							} }
						>
							{ field.label }
						</MenuItem>
					) ) }
				</MenuGroup>
			) : null }
		</>
	);
	const settings = ( onClose ) => (
		<>
			<MenuGroup>
				<MenuItem
					icon={ arrows ? check : null }
					isSelected={ arrows }
					role="menuitemcheckbox"
					onClick={ () => onChange( { dependencies: ! arrows } ) }
				>
					{ __( 'Show arrows', 'cortext' ) }
				</MenuItem>
			</MenuGroup>
			{ canEdit ? (
				<>
					<MenuGroup label={ __( 'Waits on', 'cortext' ) }>
						<MenuItemsChoice
							choices={ relations.map( ( field ) => ( {
								value: field.id,
								label: field.label,
							} ) ) }
							value={ dependencyField.id }
							onSelect={ ( id ) => {
								save(
									relations.find(
										( field ) => field.id === id
									)?.recordId
								);
								onClose();
							} }
						/>
					</MenuGroup>
					<MenuGroup>
						<MenuItem
							onClick={ () => {
								save( null );
								onClose();
							} }
						>
							{ __( 'Turn off dependencies', 'cortext' ) }
						</MenuItem>
					</MenuGroup>
				</>
			) : null }
		</>
	);

	return (
		<DropdownMenu
			icon={ connection }
			label={ __( 'Dependencies', 'cortext' ) }
			toggleProps={ { size: 'compact' } }
		>
			{ ( { onClose } ) =>
				dependencyField ? settings( onClose ) : turnOn( onClose )
			}
		</DropdownMenu>
	);
}
