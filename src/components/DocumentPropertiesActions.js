import {
	Button,
	Dropdown,
	MenuGroup,
	MenuItem,
	PanelBody,
} from '@wordpress/components';
import { useSelect } from '@wordpress/data';
import { useMemo, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { chevronLeftSmall, pencil, plus, seen, unseen } from '@wordpress/icons';

import AddPropertyForm, { canAddPropertyTo } from './fields/AddPropertyForm';
import DocumentIcon from './DocumentIcon';
import FocusOnMount from './FocusOnMount';
import { useDocumentPropertiesContext } from './DocumentPropertiesContext';
import { COLLECTION_ICON } from '../documents';
import { useIsDocumentFrozen } from '../documents/readOnlyStore';
import {
	traitLabel,
	visibleTraits,
	withInheritedFrom,
} from '../documents/traits';
import useDocumentTraits from '../hooks/useDocumentTraits';

import './DocumentPropertiesActions.scss';

// The traits of a document that can take a new property, the source
// collection first. The properties block passes the traits it already holds;
// the document inspector loads them, sharing the first load with its Traits
// panel.
function usePropertyTargets( { rowId, sourceId, traits } ) {
	const loaded = useDocumentTraits( traits ? null : rowId );
	const visible = useMemo( () => {
		const shown =
			traits ?? visibleTraits( withInheritedFrom( loaded.collections ) );
		return [
			...shown.filter( ( trait ) => trait.id === sourceId ),
			...shown.filter( ( trait ) => trait.id !== sourceId ),
		];
	}, [ traits, loaded.collections, sourceId ] );
	return useSelect(
		( select ) =>
			visible.filter( ( trait ) => canAddPropertyTo( select, trait.id ) ),
		[ visible ]
	);
}

// "Add property" for a document. With one trait it opens the new-property
// form for that collection; with several it asks which trait first.
function AddPropertyControl( { rowId, sourceId, traits } ) {
	const targets = usePropertyTargets( { rowId, sourceId, traits } );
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
								variant="tertiary"
								size="small"
								icon={ chevronLeftSmall }
								onClick={ () => setPickedId( null ) }
							>
								{ __( 'Back', 'cortext' ) }
							</Button>
						) : null }
						<AddPropertyForm
							collection={ target }
							onCreate={ onClose }
						/>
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

// Property actions shown in the document inspector and the block inspector.
// Values are edited in the document block; this panel handles visibility and
// adding properties. `traits` are the document's visible traits when the
// caller already has them.
export default function DocumentPropertiesActions( { traits } ) {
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
				<AddPropertyControl
					rowId={ rowId }
					sourceId={ collectionId }
					traits={ traits }
				/>
			</div>
		</PanelBody>
	);
}
