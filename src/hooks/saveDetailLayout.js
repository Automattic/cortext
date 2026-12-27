import { store as coreStore } from '@wordpress/core-data';

import { MAX_SAVE_TRIES } from './useCollectionViews';

const CONFLICT_CODE = 'cortext_detail_layout_changed';

// The last save of each collection, so that the next one starts from it.
const lastSaves = new Map();

async function save( registry, collectionId, change ) {
	const collection = await registry
		.resolveSelect( coreStore )
		.getEntityRecord( 'postType', 'crtxt_document', collectionId );
	let from = collection?.meta?.cortext_detail_layout ?? { fields: [] };
	for ( let tries = 1; ; tries++ ) {
		try {
			return await registry.dispatch( coreStore ).saveEntityRecord(
				'postType',
				'crtxt_document',
				{
					id: collectionId,
					meta: { cortext_detail_layout: change( from ) },
					cortext_detail_layout_from: from,
				},
				{ throwOnError: true }
			);
		} catch ( error ) {
			const theirs = error?.data?.layout;
			if (
				error?.code !== CONFLICT_CODE ||
				! theirs ||
				tries >= MAX_SAVE_TRIES
			) {
				throw error;
			}
			from = theirs;
		}
	}
}

/**
 * Saves a change to the properties a collection's documents show. Another
 * session can change them too: a save names the layout it started from, and
 * when that is no longer the saved one, the change is made again on top of it.
 *
 * @param {Object}                     registry     Data registry.
 * @param {number}                     collectionId Collection to save.
 * @param {function( Object ): Object} change       Makes the change on a saved
 *                                                  `cortext_detail_layout`.
 * @return {Promise<Object>} The saved collection.
 */
export default function saveDetailLayout( registry, collectionId, change ) {
	const saving = ( lastSaves.get( collectionId ) ?? Promise.resolve() ).then(
		() => save( registry, collectionId, change )
	);
	lastSaves.set(
		collectionId,
		saving.catch( () => {} )
	);
	return saving;
}
