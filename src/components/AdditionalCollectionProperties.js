import { __, _n, sprintf } from '@wordpress/i18n';
import { useNavigate } from '@tanstack/react-router';
import {
	Button,
	Dropdown,
	ExternalLink,
	MenuGroup,
	MenuItem,
	Notice,
} from '@wordpress/components';
import { useSelect } from '@wordpress/data';
import { useMemo, useState } from '@wordpress/element';
import {
	chevronDownSmall,
	chevronRightSmall,
	moreHorizontal,
} from '@wordpress/icons';

import Badge from './Badge';
import DocumentIcon from './DocumentIcon';
import { InheritedTraitSource, isInheritedTrait } from './InheritedTrait';
import { COLLECTION_ICON } from '../documents';
import {
	inheritedTraitReason,
	lastTraitReason,
	syncedTraitReason,
	traitLabel,
} from '../documents/traits';
import { selectCurrentPostOrigin } from '../documents/readOnlyStore';
import SourceIcon from '../sources/SourceIcon';
import RowProperties from './RowProperties';
import { CollectionFieldsSnapshotProvider } from './CollectionFieldsContext';
import AddPropertyForm, { canAddPropertyTo } from './fields/AddPropertyForm';
import { TITLE_FIELD_ID } from './dataViewColumns';
import useCollectionFields from '../hooks/useCollectionFields';
import useDetailLayoutEditing from '../hooks/useDetailLayoutEditing';

import './CollectionPropertyGroup.scss';

// Header of a trait's property group: the collection a row belongs to, under
// the name one of its documents goes by, with the properties that trait brings
// listed under it. It folds the group when `onToggle` is given and shows the
// property count while folded. Its menu opens that trait's collection, offers
// "Add property" to it when `canAddProperty` is set, and "Remove trait" when
// `onRemove` is given, disabled with the reason when it is the document's last
// trait. A trait the row has because another of its traits is a kind of it
// says where it comes from and can't be removed on its own; its menu says
// which trait to remove first. The one a synced document got from its source
// says so, with a link to it there, and can't be removed either. The menu stays out while customizing and on a
// read-only document, whose canvas is inert. Without a collection (the row's
// traits are still loading) it keeps its height so nothing below moves.
function CollectionGroupHeader( {
	canAddProperty = false,
	collection,
	count = 0,
	isCollapsed = false,
	isLastTrait = false,
	isRemoveDisabled = false,
	onRemove,
	onToggle,
	origin = null,
	showActions = true,
} ) {
	const navigate = useNavigate();
	const [ isAddingProperty, setIsAddingProperty ] = useState( false );
	const isInherited = isInheritedTrait( collection );
	let removeReason;
	if ( origin ) {
		removeReason = syncedTraitReason( origin );
	} else if ( isInherited ) {
		removeReason = inheritedTraitReason( collection );
	} else if ( isLastTrait ) {
		removeReason = lastTraitReason();
	}
	const name = traitLabel( collection?.singular_name, collection?.title );
	const label = collection ? (
		<>
			<SourceIcon
				type={ origin?.type }
				size={ 16 }
				fallback={
					<DocumentIcon
						icon={ collection.icon || COLLECTION_ICON }
						size={ 16 }
					/>
				}
			/>
			<span className="cortext-property-group__title">{ name }</span>
			{ origin ? (
				<span className="cortext-property-group__origin">
					{ origin.gone
						? sprintf(
								/* translators: %s: source name, like "GitHub". */
								__( 'Gone from %s', 'cortext' ),
								origin.name
						  )
						: sprintf(
								/* translators: %s: source name, like "GitHub". */
								__( 'From %s, read only', 'cortext' ),
								origin.name
						  ) }
				</span>
			) : null }
			{ isInherited ? (
				<InheritedTraitSource
					className="cortext-property-group__source"
					collection={ collection }
				/>
			) : null }
			{ isCollapsed ? (
				<Badge
					variant="counter"
					aria-label={ sprintf(
						/* translators: %d: number of properties in a folded group. */
						_n( '%d property', '%d properties', count, 'cortext' ),
						count
					) }
				>
					{ count }
				</Badge>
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
			{ origin?.url && ! origin.gone ? (
				<ExternalLink
					className="cortext-property-group__link"
					href={ origin.url }
				>
					{ sprintf(
						/* translators: %s: source name, like "GitHub". */
						__( 'Edit on %s', 'cortext' ),
						origin.name
					) }
				</ExternalLink>
			) : null }
			{ collection && showActions ? (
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
							<AddPropertyForm
								collection={ collection }
								onCreate={ onClose }
							/>
						) : (
							<>
								<MenuGroup>
									<MenuItem
										onClick={ () => {
											onClose();
											navigate( {
												to: '/$',
												params: {
													_splat: collection.path,
												},
											} );
										} }
									>
										{ sprintf(
											/* translators: %s: title of a collection, plural. */
											__( 'Open %s', 'cortext' ),
											collection.title
										) }
									</MenuItem>
									{ canAddProperty ? (
										<MenuItem
											onClick={ () =>
												setIsAddingProperty( true )
											}
										>
											{ __( 'Add property', 'cortext' ) }
										</MenuItem>
									) : null }
								</MenuGroup>
								{ onRemove ? (
									<MenuGroup>
										<MenuItem
											className="cortext-property-group__remove"
											isDestructive
											disabled={
												isRemoveDisabled ||
												Boolean( removeReason )
											}
											info={ removeReason }
											onClick={ () => {
												onClose();
												onRemove( collection );
											} }
										>
											{ __( 'Remove trait', 'cortext' ) }
										</MenuItem>
									</MenuGroup>
								) : null }
							</>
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
// group's `useDetailLayoutEditing` result. On a synced document, the trait its
// source gave it holds what comes from there, and properties added to that
// trait in Cortext go below, under "Yours", with the document's other traits.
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
	const origin = useTraitOrigin( collection, snapshotFields );
	const [ syncedFields, ownFields ] = useMemo(
		() =>
			origin && ! layout.isLayoutEditingEnabled
				? [
						fields.filter( ( field ) => field.cortextSynced ),
						fields.filter(
							( field ) =>
								! field.cortextSynced &&
								field.id !== TITLE_FIELD_ID
						),
				  ]
				: [ fields, [] ],
		[ fields, layout.isLayoutEditingEnabled, origin ]
	);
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
	// The header menu, and "Add property" with it, steps aside while
	// customizing.
	const canAddProperty =
		useSelect(
			( select ) => canAddPropertyTo( select, collectionId ),
			[ collectionId ]
		) && ! isLayoutEditing;

	const properties = ( shownFields, props ) => (
		<RowProperties
			collectionId={ collectionId }
			fields={ shownFields }
			isLayoutEditing={ layout.isLayoutEditingEnabled }
			isCollectionSaveLocked={ isCollectionSaveLocked }
			isSaveLocked={ isSaveLocked }
			onLayoutReorder={ layout.layoutReorderHandler }
			onLayoutVisibilityToggle={ layout.layoutVisibilityHandler }
			rowId={ rowId }
			row={ row }
			{ ...props }
		/>
	);
	const group = (
		<div
			className={ [
				'cortext-property-group',
				origin ? 'cortext-property-group--synced' : '',
				className,
			]
				.filter( Boolean )
				.join( ' ' ) }
		>
			<CollectionGroupHeader
				canAddProperty={ canAddProperty }
				collection={ collection }
				count={ count }
				isCollapsed={ hasProperties && isFolded }
				isLastTrait={ isLastTrait }
				isRemoveDisabled={ isRemoveDisabled }
				onRemove={ onRemove }
				origin={ origin }
				showActions={ ! isLayoutEditing && ! isReadOnly }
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
						{ properties( syncedFields, {
							foldsEmpty:
								Boolean( origin ) &&
								! layout.isLayoutEditingEnabled,
							// Own properties save from their own list.
							registerPendingSaveFlusher:
								ownFields.length > 0
									? undefined
									: registerPendingSaveFlusher,
						} ) }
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
	if ( ! origin ) {
		return group;
	}
	return (
		<>
			{ group }
			<div className="cortext-property-group__yours">
				{ __( 'Yours', 'cortext' ) }
			</div>
			{ ownFields.length > 0 && ! isBlockCollapsed ? (
				<div className="cortext-property-group">
					<CollectionFieldsSnapshotProvider fields={ snapshotFields }>
						{ properties( ownFields, {
							registerPendingSaveFlusher,
						} ) }
					</CollectionFieldsSnapshotProvider>
				</div>
			) : null }
		</>
	);
}

// Where the document comes from, for the trait its source gave it, or null.
// The traits say which one that is; until they load, it's the collection the
// document was opened from, if it has properties a source fills in.
function useTraitOrigin( collection, snapshotFields ) {
	const origin = useSelect( selectCurrentPostOrigin, [] );
	const isFromSource = collection
		? Boolean( collection.source )
		: snapshotFields.some( ( field ) => field.cortextSynced );
	return origin?.name && isFromSource ? origin : null;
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
