import { __ } from '@wordpress/i18n';
import { store as coreStore } from '@wordpress/core-data';
import { useDispatch } from '@wordpress/data';
import { useState } from '@wordpress/element';
import { store as noticesStore } from '@wordpress/notices';

import {
	notifyTraitAdded,
	notifyTraitRemoved,
} from '../documents/traitNotices';
import { visibleTraits } from '../documents/traits';
import {
	addDocumentTrait,
	removeDocumentTrait,
} from '../documents/writeTraits';

// Adds and removes a document's traits (one per collection it belongs to).
// The server applies each change to the memberships it has when it runs,
// hidden traits included, so changes made elsewhere meanwhile stay. Each one
// says what happened in a snackbar with an Undo. A row lives only in its
// collections, so its last live visible trait cannot be removed (`isLastTrait`
// says when that is why); a page in the tree can drop all of them.
export default function useTraitMemberships( {
	documentId,
	collections,
	beforeRemoveCollection,
	isReadOnly = false,
	isInTree = false,
} ) {
	const [ isSaving, setIsSaving ] = useState( false );
	const [ error, setError ] = useState( null );

	const { invalidateResolution } = useDispatch( coreStore );
	const { createErrorNotice, createSuccessNotice } =
		useDispatch( noticesStore );
	const noticeContext = { createErrorNotice, createSuccessNotice };

	const runWrite = async ( write, beforeWrite = null ) => {
		setIsSaving( true );
		setError( null );
		let releaseWriteLock = null;
		try {
			const release = await beforeWrite?.();
			if ( typeof release === 'function' ) {
				releaseWriteLock = release;
			}
			await write();
		} catch ( saveError ) {
			setError(
				saveError?.message ?? __( "Couldn't update traits.", 'cortext' )
			);
		} finally {
			releaseWriteLock?.();
			setIsSaving( false );
		}
	};

	const canAdd = ! isReadOnly && collections.length > 0;

	const addCollection = ( record ) => {
		// Only once the memberships have loaded, so the picker can leave out
		// the traits the document already has.
		if ( ! canAdd ) {
			return;
		}
		runWrite( async () => {
			const response = await addDocumentTrait(
				documentId,
				record.id,
				invalidateResolution
			);
			notifyTraitAdded( noticeContext, {
				documentId,
				collection: record,
				response,
				invalidateResolution,
			} );
		} );
	};

	const minimumLiveTraits = isInTree ? 0 : 1;
	const canRemove =
		! isReadOnly &&
		visibleTraits( collections ).filter(
			( collection ) => collection.active !== false
		).length > minimumLiveTraits;

	const isLastTrait = ! isReadOnly && ! isInTree && ! canRemove;

	const removeCollection = ( collection ) => {
		if ( ! canRemove ) {
			return Promise.resolve();
		}
		return runWrite(
			async () => {
				const response = await removeDocumentTrait(
					documentId,
					collection.id,
					invalidateResolution
				);
				notifyTraitRemoved( noticeContext, {
					documentId,
					collection,
					response,
					invalidateResolution,
				} );
			},
			() => beforeRemoveCollection?.( collection.id )
		);
	};

	return {
		addCollection,
		removeCollection,
		canAdd,
		canRemove,
		isLastTrait,
		isSaving,
		error,
	};
}
