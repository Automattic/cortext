import { __, _n, sprintf } from '@wordpress/i18n';
import {
	Button,
	Dropdown,
	MenuGroup,
	MenuItem,
	Notice,
} from '@wordpress/components';
import { useState } from '@wordpress/element';
import {
	chevronDownSmall,
	chevronRightSmall,
	moreHorizontal,
} from '@wordpress/icons';

import DocumentIcon from './DocumentIcon';
import { COLLECTION_ICON } from '../documents';
import {
	lastTraitReason,
	newPropertyScope,
	traitLabel,
} from '../documents/traits';
import { useIsDocumentFrozen } from '../documents/readOnlyStore';
import RowProperties from './RowProperties';
import {
	CollectionFieldsProvider,
	CollectionFieldsSnapshotProvider,
} from './CollectionFieldsContext';
import AddFieldPopover from './fields/AddFieldPopover';
import FocusOnMount from './FocusOnMount';
import { TITLE_FIELD_ID } from './dataViewColumns';
import useCollectionFields from '../hooks/useCollectionFields';
import useDetailLayoutEditing from '../hooks/useDetailLayoutEditing';

import './CollectionPropertyGroup.scss';

// Header of a trait's property group: the collection a row belongs to, under
// the name one of its documents goes by, with the properties that trait brings
// listed under it. It folds the group when `onToggle` is given and shows the
// property count while folded. Its menu offers "Add property" to that trait's
// collection when `canAddProperty` is set, and "Remove trait" when `onRemove`
// is given, disabled with the reason when it is the document's last trait. A
// trait the row has because another of its traits is a kind of it says where
// it comes from and can't be removed on its own. Without a collection (the
// row's traits are still loading) it keeps its height so nothing below moves.
function CollectionGroupHeader( {
	canAddProperty = false,
	collection,
	count = 0,
	isCollapsed = false,
	isLastTrait = false,
	isRemoveDisabled = false,
	onRemove,
	onToggle,
} ) {
	const [ isAddingProperty, setIsAddingProperty ] = useState( false );
	const isInherited = typeof collection?.inheritedFrom === 'string';
	const canRemove = Boolean( onRemove ) && ! isInherited;
	const name = traitLabel( collection?.singular_name, collection?.title );
	const label = collection ? (
		<>
			<DocumentIcon
				icon={ collection.icon || COLLECTION_ICON }
				size={ 16 }
			/>
			<span className="cortext-property-group__title">{ name }</span>
			{ isInherited ? (
				<span className="cortext-property-group__source">
					{ collection.inheritedFrom
						? sprintf(
								/* translators: %s: name of the trait that brings this one. */
								__( 'inherited from %s', 'cortext' ),
								collection.inheritedFrom
						  )
						: __( 'inherited', 'cortext' ) }
				</span>
			) : null }
			{ isCollapsed ? (
				<span
					className="cortext-property-group__count"
					aria-label={ sprintf(
						/* translators: %d: number of properties in a folded group. */
						_n( '%d property', '%d properties', count, 'cortext' ),
						count
					) }
				>
					{ count }
				</span>
			) : null }
		</>
	) : null;

	return (
		<div className="cortext-property-group__header">
			{ onToggle && collection ? (
				<Button
					className="cortext-property-group__toggle"
					icon={ isCollapsed ? chevronRightSmall : chevronDownSmall }
					aria-expanded={ ! isCollapsed }
					onClick={ onToggle }
				>
					{ label }
				</Button>
			) : (
				<span className="cortext-property-group__label">{ label }</span>
			) }
			{ collection && ( canRemove || canAddProperty ) ? (
				<Dropdown
					className="cortext-property-group__actions"
					popoverProps={ { placement: 'bottom-end' } }
					onToggle={ ( isOpen ) => {
						if ( ! isOpen ) {
							setIsAddingProperty( false );
						}
					} }
					renderToggle={ ( { isOpen, onToggle: toggleMenu } ) => (
						<Button
							className="cortext-property-group__menu"
							icon={ moreHorizontal }
							size="small"
							label={ sprintf(
								/* translators: %s: name of the trait. */
								__( 'Actions for %s', 'cortext' ),
								name
							) }
							aria-expanded={ isOpen }
							onClick={ toggleMenu }
						/>
					) }
					renderContent={ ( { onClose } ) =>
						isAddingProperty ? (
							<FocusOnMount>
								<CollectionFieldsProvider
									collectionId={ collection.id }
								>
									<AddFieldPopover
										collectionId={ collection.id }
										scope={ newPropertyScope(
											collection.singular_name,
											collection.title
										) }
										onCreate={ onClose }
									/>
								</CollectionFieldsProvider>
							</FocusOnMount>
						) : (
							<MenuGroup>
								{ canAddProperty ? (
									<MenuItem
										onClick={ () =>
											setIsAddingProperty( true )
										}
									>
										{ __( 'Add property', 'cortext' ) }
									</MenuItem>
								) : null }
								{ canRemove ? (
									<MenuItem
										className="cortext-property-group__remove"
										isDestructive
										disabled={
											isRemoveDisabled || isLastTrait
										}
										info={
											isLastTrait
												? lastTraitReason()
												: undefined
										}
										onClick={ () => {
											onClose();
											onRemove( collection );
										} }
									>
										{ __( 'Remove trait', 'cortext' ) }
									</MenuItem>
								) : null }
							</MenuGroup>
						)
					}
				/>
			) : null }
		</div>
	);
}

// How a trait group folds. Collapsing the whole block folds every group, even
// while customizing the layout. The user's own fold is suspended while
// customizing and on a read-only row, so every property stays reachable: a
// read-only row's canvas is inert, so a folded group there could never open.
// A group without properties has nothing to open, so its header never toggles.
function traitGroupFold( {
	hasProperties,
	isBlockCollapsed,
	isCollapsed,
	isLayoutEditing,
	isReadOnly,
} ) {
	return {
		isFolded:
			isBlockCollapsed ||
			( ! isLayoutEditing && ! isReadOnly && isCollapsed ),
		canToggle:
			hasProperties &&
			! isReadOnly &&
			( isBlockCollapsed || ! isLayoutEditing ),
	};
}

function hasTraitProperties( fields ) {
	return fields.some( ( field ) => field.id !== TITLE_FIELD_ID );
}

// One trait's property group: its header, then the properties it brings. The
// source group and every additional group render through here; `layout` is the
// group's `useDetailLayoutEditing` result.
export function TraitPropertyGroup( {
	className = '',
	collection,
	collectionId,
	layout,
	snapshotFields,
	rowId,
	row,
	isLayoutEditing = false,
	isReadOnly = false,
	isBlockCollapsed = false,
	isCollapsed = false,
	onToggleCollapsed,
	onRemove,
	isRemoveDisabled = false,
	isLastTrait = false,
	isCollectionSaveLocked,
	isSaveLocked = false,
	registerPendingSaveFlusher,
	showSaveError = true,
} ) {
	const fields = layout.propertyFieldsForDisplay;
	const hasProperties = hasTraitProperties( snapshotFields );
	// A folded group keeps only its header. A collection without properties of
	// its own shows just its header, which still names the trait.
	const { isFolded, canToggle } = traitGroupFold( {
		hasProperties,
		isBlockCollapsed,
		isCollapsed,
		isLayoutEditing,
		isReadOnly,
	} );
	const showProperties = hasProperties && ! isFolded;
	// While customizing, the list also carries the hidden properties.
	const count = fields.filter(
		( field ) =>
			field.id !== TITLE_FIELD_ID && field.cortextDetailVisible !== false
	).length;
	const showEmptyNotice = ! layout.isLayoutEditingEnabled && count === 0;
	// A locked collection keeps its properties.
	const isCollectionFrozen = useIsDocumentFrozen( collectionId );
	const canAddProperty =
		layout.canEditLayout &&
		! isCollectionFrozen &&
		! isReadOnly &&
		! isLayoutEditing;

	return (
		<div className={ `cortext-property-group ${ className }`.trim() }>
			<CollectionGroupHeader
				canAddProperty={ canAddProperty }
				collection={ collection }
				count={ count }
				isCollapsed={ hasProperties && isFolded }
				isLastTrait={ isLastTrait }
				isRemoveDisabled={ isRemoveDisabled }
				onRemove={ isLayoutEditing ? undefined : onRemove }
				onToggle={
					canToggle && onToggleCollapsed
						? () => onToggleCollapsed( collectionId )
						: undefined
				}
			/>
			{ ! showProperties ? null : (
				<>
					{ showSaveError && layout.saveError ? (
						<Notice status="error" isDismissible={ false }>
							{ layout.saveError }
						</Notice>
					) : null }
					<CollectionFieldsSnapshotProvider fields={ snapshotFields }>
						<RowProperties
							collectionId={ collectionId }
							fields={ fields }
							isLayoutEditing={ layout.isLayoutEditingEnabled }
							isCollectionSaveLocked={ isCollectionSaveLocked }
							isSaveLocked={ isSaveLocked }
							onLayoutReorder={ layout.layoutReorderHandler }
							onLayoutVisibilityToggle={
								layout.layoutVisibilityHandler
							}
							rowId={ rowId }
							row={ row }
							registerPendingSaveFlusher={
								registerPendingSaveFlusher
							}
						/>
					</CollectionFieldsSnapshotProvider>
					{ showEmptyNotice ? (
						<p className="cortext-document-properties__empty">
							{ __( 'No properties are visible.', 'cortext' ) }
						</p>
					) : null }
				</>
			) }
		</div>
	);
}

// Renders one non-source collection's property group for a multi-collection
// row. Each instance owns its own `useCollectionFields` +
// `useDetailLayoutEditing`, so the wrapper can map over a variable number of
// memberships without breaking the rules of hooks, and each collection's detail
// layout can be reordered and hidden independently while sharing the single
// `isLayoutEditing` toggle.
export default function AdditionalCollectionProperties( {
	collection,
	rowId,
	row,
	isLayoutEditing = false,
	isReadOnly = false,
	showGroup = true,
	isBlockCollapsed = false,
	isCollapsed = false,
	onToggleCollapsed,
	onRemove,
	isRemoveDisabled = false,
	isLastTrait = false,
	isCollectionSaveLocked,
	isSaveLocked = false,
	registerPendingSaveFlusher,
} ) {
	const { detailFields, allDetailFields, detailLayoutEntries, isResolving } =
		useCollectionFields( collection.id );
	const fields = Array.isArray( detailFields ) ? detailFields : [];
	const snapshotFields = Array.isArray( allDetailFields )
		? allDetailFields
		: fields;

	const layout = useDetailLayoutEditing( {
		collectionId: collection.id,
		fields,
		allFields: snapshotFields,
		detailLayoutEntries,
		rowId,
		isLayoutEditing,
	} );

	// The instance stays mounted while the memberships refresh, without
	// painting a group whose membership is in doubt.
	if ( isResolving || ! showGroup ) {
		return null;
	}

	return (
		<TraitPropertyGroup
			collection={ collection }
			collectionId={ collection.id }
			layout={ layout }
			snapshotFields={ snapshotFields }
			rowId={ rowId }
			row={ row }
			isLayoutEditing={ isLayoutEditing }
			isReadOnly={ isReadOnly }
			isBlockCollapsed={ isBlockCollapsed }
			isCollapsed={ isCollapsed }
			onToggleCollapsed={ onToggleCollapsed }
			onRemove={ onRemove }
			isRemoveDisabled={ isRemoveDisabled }
			isLastTrait={ isLastTrait }
			isCollectionSaveLocked={ isCollectionSaveLocked }
			isSaveLocked={ isSaveLocked }
			registerPendingSaveFlusher={ registerPendingSaveFlusher }
		/>
	);
}
