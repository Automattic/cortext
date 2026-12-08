import { store as coreStore } from '@wordpress/core-data';
import { resolveSelect } from '@wordpress/data';

import {
	DOCUMENT_POST_TYPE,
	buildFieldListQuery,
	collectionFieldIds,
} from '../collections';

/**
 * Loads a collection and its fields into core-data through the same requests
 * `useCollectionFields` makes, so the property group of a trait just added
 * renders whole on its first paint. With `fieldIds` already known, the fields
 * load alongside the collection instead of after it. A failed load resolves
 * anyway: the group then loads its fields itself.
 *
 * @param {number}    collectionId Collection whose fields to load.
 * @param {?number[]} fieldIds     Its field ids, when the caller has them.
 *                                 An empty list counts as not known.
 * @return {Promise<void>} Settles once the requests have.
 */
export default async function preloadTraitFields(
	collectionId,
	fieldIds = null
) {
	const loadFields = ( ids ) =>
		ids.length > 0
			? resolveSelect( coreStore ).getEntityRecords(
					'postType',
					'crtxt_field',
					buildFieldListQuery( ids )
			  )
			: null;
	const knownIds = fieldIds?.length ? fieldIds : null;
	try {
		await Promise.all( [
			resolveSelect( coreStore )
				.getEntityRecord( 'postType', DOCUMENT_POST_TYPE, collectionId )
				.then( ( collection ) =>
					knownIds
						? null
						: loadFields( collectionFieldIds( collection ) )
				),
			knownIds ? loadFields( knownIds ) : null,
		] );
	} catch {
		// The group asks for its fields again when it mounts.
	}
}
