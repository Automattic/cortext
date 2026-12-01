import { __ } from '@wordpress/i18n';
import { store as coreStore } from '@wordpress/core-data';
import { useDispatch, useSelect } from '@wordpress/data';
import { useState } from '@wordpress/element';
import { store as noticesStore } from '@wordpress/notices';

import AddTraitControl from './AddTraitControl';
import { definesTrait, hasTrait, isInTree } from '../documents/capabilities';
import { notifyTraitAdded } from '../documents/traitNotices';
import { addDocumentTrait } from '../documents/writeTraits';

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
				'Pick a collection. This document joins it and gets its properties. It stays where it is in the sidebar.',
				'cortext'
			) }
			isSaving={ isSaving }
			onAdd={ addTrait }
			renderToggle={ renderToggle }
		/>
	);
}

// "Add trait" for a page in the tree that has no traits yet. Once it has one,
// the properties block takes over with its own "Add trait" after the last
// property group, so this one goes away. Rows always have a trait, and
// collections can't carry one.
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

	if (
		! record ||
		definesTrait( record ) ||
		! isInTree( record ) ||
		hasTrait( record )
	) {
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
