import { __ } from '@wordpress/i18n';
import { store as coreStore } from '@wordpress/core-data';
import { useDispatch, useSelect } from '@wordpress/data';
import { useState } from '@wordpress/element';
import { store as noticesStore } from '@wordpress/notices';

import AddTraitControl from './AddTraitControl';
import { definesTrait, hasTrait, isInTree } from '../documents/capabilities';
import { notifyTraitAdded } from '../documents/traitNotices';
import { liveTraits } from '../documents/traits';
import { addDocumentTrait } from '../documents/writeTraits';
import useDocumentTraits from '../hooks/useDocumentTraits';

const NO_TRAITS = new Set();

// The picker itself. It only stays mounted while the page has no traits, so a
// write that worked leaves it saving until the page's record catches up and
// takes it away, instead of offering a first trait the page already has.
function FirstTraitPicker( { postId, renderToggle } ) {
	const { invalidateResolution } = useDispatch( coreStore );
	const { createErrorNotice, createSuccessNotice } =
		useDispatch( noticesStore );
	const [ isSaving, setIsSaving ] = useState( false );

	const addTrait = async ( collection ) => {
		setIsSaving( true );
		let response;
		try {
			response = await addDocumentTrait(
				postId,
				collection.id,
				invalidateResolution
			);
		} catch ( error ) {
			setIsSaving( false );
			createErrorNotice(
				error?.message ?? __( "Couldn't add the trait.", 'cortext' ),
				{ type: 'snackbar' }
			);
			return;
		}
		notifyTraitAdded(
			{ createErrorNotice, createSuccessNotice },
			{
				documentId: postId,
				collection,
				response,
				invalidateResolution,
			}
		);
	};

	return (
		<AddTraitControl
			currentIds={ NO_TRAITS }
			help={ __(
				'Pick a trait to give this document its properties. It stays where it is in the sidebar.',
				'cortext'
			) }
			isSaving={ isSaving }
			onAdd={ addTrait }
			renderToggle={ renderToggle }
		/>
	);
}

// "Add trait" for a page in the tree that has no traits yet, or only archived
// and trashed ones, which a page doesn't show. Once it has one it shows, the
// properties block takes over with its own "Add trait" after the last property
// group, so this one goes away. Rows always have a trait, and collections
// can't carry one.
export default function AddFirstTraitAction( {
	postId,
	postType,
	renderToggle,
} ) {
	const record = useSelect(
		( select ) =>
			select( coreStore ).getEntityRecord( 'postType', postType, postId ),
		[ postId, postType ]
	);
	const isPage =
		Boolean( record ) && ! definesTrait( record ) && isInTree( record );
	// `crtxt_trait` lists retired traits too, so a page that has some asks
	// which ones still show.
	const { collections, hasResolved } = useDocumentTraits(
		isPage && hasTrait( record ) ? postId : null
	);

	if ( ! isPage || ! hasResolved || liveTraits( collections ).length > 0 ) {
		return null;
	}

	// The editor keeps this mounted from one document to the next, so a save
	// still pending on the last page must not leave this one's button off.
	return (
		<FirstTraitPicker
			key={ postId }
			postId={ postId }
			renderToggle={ renderToggle }
		/>
	);
}
