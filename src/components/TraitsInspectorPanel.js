import { Button, PanelBody } from '@wordpress/components';
import { store as coreStore } from '@wordpress/core-data';
import { useSelect } from '@wordpress/data';
import { useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { closeSmall } from '@wordpress/icons';

import AddFirstTraitAction from './AddFirstTraitAction';
import AddTraitControl from './AddTraitControl';
import DocumentIcon from './DocumentIcon';
import Infotip from './Infotip';
import { InheritedTraitSource, isInheritedTrait } from './InheritedTrait';
import { COLLECTION_ICON } from '../documents';
import { definesTrait, hasTrait, isInTree } from '../documents/capabilities';
import {
	selectCurrentPostOrigin,
	selectCurrentPostReadOnlyState,
} from '../documents/readOnlyStore';
import {
	addTraitHelp,
	inheritedTraitReason,
	lastTraitReason,
	liveTraits,
	syncedTraitReason,
	traitLabel,
	withInheritedFrom,
} from '../documents/traits';
import useDocumentTraits from '../hooks/useDocumentTraits';
import { requestTraitRemoval } from '../hooks/traitRemovalRequests';
import useTraitMemberships from '../hooks/useTraitMemberships';

function renderAddButton( { ref, isOpen, onToggle, disabled } ) {
	return (
		<Button
			ref={ ref }
			variant="secondary"
			aria-expanded={ isOpen }
			disabled={ disabled }
			onClick={ onToggle }
			__next40pxDefaultSize
		>
			{ __( 'Add trait', 'cortext' ) }
		</Button>
	);
}

// The traits a document carries, with "Add trait" and a remove button on
// each one of its own; an inherited trait says where it comes from instead,
// and a document's last trait says why it stays. A removal goes through the
// property groups in the editor, which save the property edits still pending
// for that trait first.
function TraitList( { postId, collections, hasResolved, isReadOnly, inTree } ) {
	const traitWrites = useTraitMemberships( {
		documentId: postId,
		collections,
		isReadOnly: isReadOnly || ! hasResolved,
		isInTree: inTree,
	} );
	const origin = useSelect( selectCurrentPostOrigin, [] );
	const [ removingId, setRemovingId ] = useState( null );
	const shown = liveTraits( withInheritedFrom( collections ) );

	// Why a trait has no remove button, where that's down to the trait. A
	// read-only document has none at all, so it says nothing.
	const removeReason = ( collection ) => {
		if ( isReadOnly ) {
			return null;
		}
		if ( collection.source ) {
			return syncedTraitReason( collection.source );
		}
		if ( isInheritedTrait( collection ) ) {
			return inheritedTraitReason( collection );
		}
		return traitWrites.isLastTrait ? lastTraitReason() : null;
	};

	const removeTrait = async ( collection ) => {
		setRemovingId( collection.id );
		try {
			await ( requestTraitRemoval( postId, collection ) ??
				traitWrites.removeCollection( collection ) );
		} finally {
			setRemovingId( null );
		}
	};

	return (
		<>
			<ul className="cortext-document-inspector__traits">
				{ shown.map( ( collection ) => (
					<li
						key={ collection.id }
						className="cortext-document-inspector__trait"
					>
						<DocumentIcon
							icon={ collection.icon || COLLECTION_ICON }
							size={ 18 }
						/>
						<span className="cortext-document-inspector__trait-name">
							{ traitLabel(
								collection.singular_name,
								collection.title
							) }
							{ isInheritedTrait( collection ) ? (
								<InheritedTraitSource
									className="cortext-document-inspector__trait-source"
									collection={ collection }
								/>
							) : null }
						</span>
						{ removeReason( collection ) ? (
							<Infotip
								description={ removeReason( collection ) }
								label={ sprintf(
									/* translators: %s: name of the trait. */
									__( 'About %s', 'cortext' ),
									traitLabel(
										collection.singular_name,
										collection.title
									)
								) }
								placement="bottom"
							/>
						) : null }
						{ traitWrites.canRemove &&
						! collection.source &&
						! isInheritedTrait( collection ) ? (
							<Button
								icon={ closeSmall }
								size="small"
								label={ sprintf(
									/* translators: %s: name of the trait. */
									__( 'Remove %s', 'cortext' ),
									traitLabel(
										collection.singular_name,
										collection.title
									)
								) }
								disabled={
									removingId !== null || traitWrites.isSaving
								}
								onClick={ () => removeTrait( collection ) }
							/>
						) : null }
					</li>
				) ) }
			</ul>
			{ traitWrites.canAdd ? (
				<AddTraitControl
					currentIds={
						new Set( collections.map( ( { id } ) => id ) )
					}
					error={ traitWrites.error }
					help={ addTraitHelp( origin ) }
					isSaving={ traitWrites.isSaving }
					onAdd={ traitWrites.addCollection }
					renderToggle={ renderAddButton }
				/>
			) : null }
		</>
	);
}

// Inspector panel with a document's traits. Collections can't carry traits,
// so they don't get it.
export default function TraitsInspectorPanel( { postId, postType } ) {
	const { record, isReadOnly } = useSelect(
		( select ) => ( {
			record: select( coreStore ).getEntityRecord(
				'postType',
				postType,
				postId
			),
			isReadOnly: selectCurrentPostReadOnlyState( select ) !== null,
		} ),
		[ postId, postType ]
	);
	const takesTraits = Boolean( record ) && ! definesTrait( record );
	// Read here rather than in the list, so a page's first trait shows as
	// soon as the write answers, before its record says it has one.
	const { collections, hasResolved } = useDocumentTraits(
		takesTraits ? postId : null
	);
	if ( ! takesTraits ) {
		return null;
	}
	const inTree = isInTree( record );

	return (
		<PanelBody title={ __( 'Traits', 'cortext' ) }>
			<div className="cortext-document-inspector__tools">
				{ hasTrait( record ) || liveTraits( collections ).length > 0 ? (
					<TraitList
						key={ postId }
						postId={ postId }
						collections={ collections }
						hasResolved={ hasResolved }
						isReadOnly={ isReadOnly }
						inTree={ inTree }
					/>
				) : (
					<>
						<p className="cortext-document-inspector__help">
							{ __(
								'A trait gives this document properties. Documents with the same trait make up a collection.',
								'cortext'
							) }
						</p>
						{ isReadOnly ? null : (
							<AddFirstTraitAction
								postId={ postId }
								postType={ postType }
								renderToggle={ renderAddButton }
							/>
						) }
					</>
				) }
			</div>
		</PanelBody>
	);
}
