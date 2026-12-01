import apiFetch from '@wordpress/api-fetch';

import { DOCUMENT_POST_TYPE } from '../collections';
import { notifyDocumentLocatorChanged } from '../hooks/documentLocatorInvalidation';
import { notifyDocumentTraitsChanged } from '../hooks/documentTraitsInvalidation';
import { notifyCollectionRowsChanged } from '../hooks/rowInvalidation';

/**
 * Replaces a document's traits through `PUT /cortext/v1/documents/<id>/traits`
 * and tells the rest of the app.
 *
 * The PUT replaces the whole set, so `collectionIds` must carry every current
 * membership, including the ones the user cannot see or that are retired.
 *
 * @param {number}   documentId           Document whose traits change.
 * @param {number[]} collectionIds        The complete new set.
 * @param {Function} invalidateResolution core-data's `invalidateResolution`.
 * @return {Promise<Object>} The endpoint response.
 */
export async function writeDocumentTraits(
	documentId,
	collectionIds,
	invalidateResolution
) {
	const response = await apiFetch( {
		path: `/cortext/v1/documents/${ documentId }/traits`,
		method: 'PUT',
		data: { collection_ids: collectionIds },
	} );
	announceTraits( documentId, response, invalidateResolution );
	return response;
}

// Tells everything showing a document's traits what they are now, from an
// endpoint answer that lists them.
function announceTraits( documentId, response, invalidateResolution ) {
	const collections = Array.isArray( response?.collections )
		? response.collections
		: null;
	if ( collections ) {
		notifyDocumentTraitsChanged( documentId, collections );
	}
	notifyDocumentLocatorChanged(
		documentId,
		collections
			?.filter( ( collection ) => collection?.active !== false )
			.map( ( collection ) => collection?.id ) ?? null
	);
	// Membership changes can update reverse relations and rollups in
	// collections beyond the one directly added or removed.
	notifyCollectionRowsChanged();
	// The breadcrumb chips read `crtxt_trait` off the core-data document
	// record, which this custom-endpoint write does not touch.
	invalidateResolution( 'getEntityRecord', [
		'postType',
		DOCUMENT_POST_TYPE,
		documentId,
	] );
}

// Trait changes for one document run one after the other, each on top of the
// memberships the server has when it starts. Two places changing traits at
// once then both land instead of the later one undoing the earlier.
const pendingWrites = new Map();

function changeDocumentTraits( documentId, nextIds, invalidateResolution ) {
	const previous = pendingWrites.get( documentId ) ?? Promise.resolve();
	const write = previous
		.catch( () => {} )
		.then( async () => {
			const current = await apiFetch( {
				path: `/cortext/v1/documents/${ documentId }/traits`,
			} );
			const ids = ( current?.collections ?? [] ).map(
				( collection ) => collection.id
			);
			const next = nextIds( ids );
			// Nothing to write, but the server can differ from what this
			// view shows when another tab or person changed it, so the views
			// still catch up.
			if (
				next.length === ids.length &&
				next.every( ( id ) => ids.includes( id ) )
			) {
				announceTraits( documentId, current, invalidateResolution );
				return current;
			}
			return writeDocumentTraits(
				documentId,
				next,
				invalidateResolution
			);
		} );
	pendingWrites.set( documentId, write );
	const forget = () => {
		if ( pendingWrites.get( documentId ) === write ) {
			pendingWrites.delete( documentId );
		}
	};
	write.then( forget, forget );
	return write;
}

/**
 * Takes one trait off a document, keeping every other membership as the
 * server has it now, so changes made since the trait was added survive.
 *
 * @param {number}   documentId           Document whose trait goes.
 * @param {number}   collectionId         Collection to leave.
 * @param {Function} invalidateResolution core-data's `invalidateResolution`.
 * @return {Promise<Object>} The endpoint response.
 */
export function removeDocumentTrait(
	documentId,
	collectionId,
	invalidateResolution
) {
	return changeDocumentTraits(
		documentId,
		( ids ) => ids.filter( ( id ) => id !== collectionId ),
		invalidateResolution
	);
}

/**
 * Adds one trait to a document, on top of every membership the server has for
 * it at that moment, so traits added elsewhere since this view loaded stay.
 *
 * @param {number}   documentId           Document that gets the trait.
 * @param {number}   collectionId         Collection to join.
 * @param {Function} invalidateResolution core-data's `invalidateResolution`.
 * @return {Promise<Object>} The endpoint response.
 */
export function addDocumentTrait(
	documentId,
	collectionId,
	invalidateResolution
) {
	return changeDocumentTraits(
		documentId,
		( ids ) =>
			ids.includes( collectionId ) ? ids : [ ...ids, collectionId ],
		invalidateResolution
	);
}
