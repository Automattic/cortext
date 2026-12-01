import { __ } from '@wordpress/i18n';
import { store as coreStore } from '@wordpress/core-data';
import { useDispatch } from '@wordpress/data';
import { useState } from '@wordpress/element';

import { visibleTraits } from '../documents/traits';
import { writeDocumentTraits } from '../documents/writeTraits';

// Adds and removes a document's traits (one per collection it belongs to).
// Every change writes the full set through `writeDocumentTraits`, hidden traits
// included. A row lives only in its collections, so its last live visible
// trait cannot be removed; a page in the tree can drop all of them.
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

	const writeMemberships = async ( nextIds, beforeWrite = null ) => {
		setIsSaving( true );
		setError( null );
		let releaseWriteLock = null;
		try {
			const release = await beforeWrite?.();
			if ( typeof release === 'function' ) {
				releaseWriteLock = release;
			}
			await writeDocumentTraits(
				documentId,
				nextIds,
				invalidateResolution
			);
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
		// Guard against writing before the current memberships are known: an
		// empty `collections` would replace the whole set with just this id.
		if ( ! canAdd ) {
			return;
		}
		writeMemberships( [
			...collections.map( ( collection ) => collection.id ),
			record.id,
		] );
	};

	const minimumLiveTraits = isInTree ? 0 : 1;
	const canRemove =
		! isReadOnly &&
		visibleTraits( collections ).filter(
			( collection ) => collection.active !== false
		).length > minimumLiveTraits;

	const removeCollection = ( collection ) => {
		if ( ! canRemove ) {
			return;
		}
		writeMemberships(
			collections
				.filter( ( current ) => current.id !== collection.id )
				.map( ( current ) => current.id ),
			() => beforeRemoveCollection?.( collection.id )
		);
	};

	return {
		addCollection,
		removeCollection,
		canAdd,
		canRemove,
		isSaving,
		error,
	};
}
