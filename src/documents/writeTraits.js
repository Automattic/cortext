import apiFetch from '@wordpress/api-fetch';

import { DOCUMENT_POST_TYPE } from '../collections';
import { notifyDocumentLocatorChanged } from '../hooks/documentLocatorInvalidation';
import { notifyDocumentTraitsChanged } from '../hooks/documentTraitsInvalidation';
import { notifyCollectionRowsChanged } from '../hooks/rowInvalidation';
import preloadTraitFields from './preloadTraitFields';
import { countFeature } from '../usageStats';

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

// Trait changes for one document run one after the other, so an add and its
// quick Undo reach the server in the order they were made.
const pendingWrites = new Map();

/**
 * Adds and takes off traits through `PATCH /cortext/v1/documents/<id>/traits`
 * and tells the rest of the app. The server applies the change to the traits
 * the document has when it runs, so a trait changed in another tab or by
 * someone else since this view loaded stays as it is. The fields of every
 * trait that comes on load alongside the write, and the app hears of the
 * change once they're in, so each new property group paints whole.
 *
 * @param {number}   documentId           Document whose traits change.
 * @param {Object}   change               What changes.
 * @param {number[]} change.add           Collections to join.
 * @param {number[]} change.remove        Collections to leave.
 * @param {Function} invalidateResolution core-data's `invalidateResolution`.
 * @return {Promise<Object>} The endpoint response: `collections`, and the
 *                           `added` and `removed` ids, Kind of included.
 */
export function changeDocumentTraits(
	documentId,
	{ add = [], remove = [] },
	invalidateResolution
) {
	const preloads = add.map( ( id ) => preloadTraitFields( id ) );
	const previous = pendingWrites.get( documentId ) ?? Promise.resolve();
	const write = previous
		.catch( () => {} )
		.then( async () => {
			const response = await apiFetch( {
				path: `/cortext/v1/documents/${ documentId }/traits`,
				method: 'PATCH',
				data: { add, remove },
			} );
			if ( add.length ) {
				countFeature( 'trait' );
			}
			// Traits a Kind of link brought along are known only now.
			const broughtAlong = ( response?.added ?? [] ).filter(
				( id ) => ! add.includes( id )
			);
			await Promise.all( [
				...preloads,
				...broughtAlong.map( ( id ) => preloadTraitFields( id ) ),
			] );
			announceTraits( documentId, response, invalidateResolution );
			return response;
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
 * Undoes a trait change from its response: what it added comes off and what
 * it removed comes back, traits a Kind of link brought along included. Traits
 * changed elsewhere since stay as they are.
 *
 * @param {number}   documentId           Document whose traits changed.
 * @param {Object}   response             What `changeDocumentTraits` answered.
 * @param {Function} invalidateResolution core-data's `invalidateResolution`.
 * @return {Promise<Object>} The endpoint response.
 */
export function undoTraitChange( documentId, response, invalidateResolution ) {
	return changeDocumentTraits(
		documentId,
		{ add: response?.removed ?? [], remove: response?.added ?? [] },
		invalidateResolution
	);
}

/**
 * Takes one trait off a document.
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
		{ remove: [ collectionId ] },
		invalidateResolution
	);
}

/**
 * Adds one trait to a document, and the ones it is a kind of.
 *
 * @param {number}    documentId           Document that gets the trait.
 * @param {number}    collectionId         Collection to join.
 * @param {Function}  invalidateResolution core-data's `invalidateResolution`.
 * @param {?number[]} fieldIds             The collection's field ids, when
 *                                         the caller has them, so its fields
 *                                         load alongside the write.
 * @return {Promise<Object>} The endpoint response.
 */
export function addDocumentTrait(
	documentId,
	collectionId,
	invalidateResolution,
	fieldIds = null
) {
	if ( fieldIds?.length ) {
		preloadTraitFields( collectionId, fieldIds );
	}
	return changeDocumentTraits(
		documentId,
		{ add: [ collectionId ] },
		invalidateResolution
	);
}
