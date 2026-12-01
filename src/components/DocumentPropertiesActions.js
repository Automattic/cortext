import {
	Button,
	Dropdown,
	MenuGroup,
	MenuItem,
	PanelBody,
} from '@wordpress/components';
import { store as coreStore } from '@wordpress/core-data';
import { useSelect } from '@wordpress/data';
import { useMemo, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { chevronLeftSmall, pencil, plus, seen, unseen } from '@wordpress/icons';

import AddFieldPopover from './fields/AddFieldPopover';
import DocumentIcon from './DocumentIcon';
import FocusOnMount from './FocusOnMount';
import { CollectionFieldsProvider } from './CollectionFieldsContext';
import { useDocumentPropertiesContext } from './DocumentPropertiesContext';
import { COLLECTION_ICON } from '../documents';
import { useIsDocumentFrozen } from '../documents/readOnlyStore';
import {
	newPropertyScope,
	traitLabel,
	visibleTraits,
	withInheritedFrom,
} from '../documents/traits';
import { DOCUMENT_POST_TYPE } from '../collections';
import useDocumentTraits from '../hooks/useDocumentTraits';

// The traits of a document that can take a new property: the visible ones the
// user can edit and that aren't locked, the source collection first.
function usePropertyTargets( rowId, sourceId ) {
	const { collections } = useDocumentTraits( rowId );
	const visible = useMemo( () => {
		const shown = visibleTraits( withInheritedFrom( collections ) );
		const source = shown.filter( ( trait ) => trait.id === sourceId );
		return [
			...source,
			...shown.filter( ( trait ) => trait.id !== sourceId ),
		];
	}, [ collections, sourceId ] );
	return useSelect(
		( select ) =>
			visible.filter(
				( trait ) =>
					select( coreStore ).canUser( 'update', {
						kind: 'postType',
						name: DOCUMENT_POST_TYPE,
						id: trait.id,
					} ) === true &&
					! select( coreStore ).getEntityRecord(
						'postType',
						DOCUMENT_POST_TYPE,
						trait.id
					)?.cortext_frozen
			),
		[ visible ]
	);
}

// "Add property" for a document. With one trait it opens the new-property
// form for that collection; with several it asks which trait first. The row
// editor does not mount the collection field context, but AddFieldPopover
// needs it for relation and rollup targets.
function AddPropertyControl( { rowId, sourceId } ) {
	const targets = usePropertyTargets( rowId, sourceId );
	const [ pickedId, setPickedId ] = useState( null );
	if ( targets.length === 0 ) {
		return null;
	}
	const target =
		targets.length === 1
			? targets[ 0 ]
			: targets.find( ( trait ) => trait.id === pickedId );
	return (
		<Dropdown
			popoverProps={ { placement: 'bottom-start' } }
			onToggle={ ( isOpen ) => {
				if ( ! isOpen ) {
					setPickedId( null );
				}
			} }
			renderToggle={ ( { isOpen, onToggle } ) => (
				<Button
					className="cortext-document-properties-actions__button"
					variant="secondary"
					icon={ plus }
					isPressed={ isOpen }
					onClick={ onToggle }
					aria-expanded={ isOpen }
					__next40pxDefaultSize
				>
					{ __( 'Add property', 'cortext' ) }
				</Button>
			) }
			renderContent={ ( { onClose } ) =>
				target ? (
					<>
						{ targets.length > 1 ? (
							<Button
								className="cortext-document-properties-actions__back"
								variant="tertiary"
								size="small"
								icon={ chevronLeftSmall }
								onClick={ () => setPickedId( null ) }
							>
								{ __( 'Back', 'cortext' ) }
							</Button>
						) : null }
						<FocusOnMount>
							<CollectionFieldsProvider
								collectionId={ target.id }
							>
								<AddFieldPopover
									collectionId={ target.id }
									scope={ newPropertyScope(
										target.singular_name,
										target.title
									) }
									onCreate={ onClose }
								/>
							</CollectionFieldsProvider>
						</FocusOnMount>
					</>
				) : (
					<FocusOnMount>
						<MenuGroup label={ __( 'Add to', 'cortext' ) }>
							{ targets.map( ( trait ) => (
								<MenuItem
									key={ trait.id }
									icon={
										<DocumentIcon
											icon={
												trait.icon || COLLECTION_ICON
											}
											size={ 18 }
										/>
									}
									iconPosition="left"
									onClick={ () => setPickedId( trait.id ) }
								>
									{ traitLabel(
										trait.singular_name,
										trait.title
									) }
								</MenuItem>
							) ) }
						</MenuGroup>
					</FocusOnMount>
				)
			}
		/>
	);
}

import './DocumentPropertiesActions.scss';

// Property actions shown in the document inspector and the block inspector.
// Values are edited in the document block; this panel handles visibility and
// adding properties.
export default function DocumentPropertiesActions() {
	const ctx = useDocumentPropertiesContext();
	// A frozen collection keeps its row layout.
	const isSchemaFrozen = useIsDocumentFrozen( ctx?.collectionId );
	if ( ! ctx ) {
		return null;
	}
	const {
		collectionId,
		rowId,
		fields,
		isLayoutEditing,
		isResolving,
		isVisible,
		onRequestLayoutEdit,
		onToggleVisible,
	} = ctx;
	if ( isResolving ) {
		return null;
	}
	const hasFields = Array.isArray( fields ) && fields.length > 0;
	// A document without a collection has no properties to show or add.
	if ( ! collectionId && ! hasFields ) {
		return null;
	}
	return (
		<PanelBody title={ __( 'Properties', 'cortext' ) }>
			<div className="cortext-document-properties-actions">
				{ onToggleVisible && hasFields && (
					<Button
						className="cortext-document-properties-actions__button"
						variant="secondary"
						icon={ isVisible ? unseen : seen }
						onClick={ onToggleVisible }
						__next40pxDefaultSize
					>
						{ isVisible
							? __( 'Collapse', 'cortext' )
							: __( 'Expand', 'cortext' ) }
					</Button>
				) }
				{ onRequestLayoutEdit && hasFields && ! isSchemaFrozen && (
					<Button
						className="cortext-document-properties-actions__button"
						variant="secondary"
						icon={ pencil }
						isPressed={ isLayoutEditing }
						onClick={ onRequestLayoutEdit }
						__next40pxDefaultSize
					>
						{ isLayoutEditing
							? __( 'Done customizing', 'cortext' )
							: __( 'Customize', 'cortext' ) }
					</Button>
				) }
				<AddPropertyControl rowId={ rowId } sourceId={ collectionId } />
			</div>
		</PanelBody>
	);
}
