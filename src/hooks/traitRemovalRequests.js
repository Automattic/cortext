import { useEffect, useRef } from '@wordpress/element';

// The properties block takes a document's traits off itself, because it first
// saves the property edits still pending for that trait. Other places that
// offer to remove a trait hand the request over to it, and an Undo that takes
// traits off asks it to save those edits first.
const handlers = new Map();

/**
 * Takes requests to remove one of a document's traits.
 *
 * @param {?number}   documentId  Document whose trait removals this handles.
 * @param {Function}  onRemove    Called with the collection; returns a promise.
 * @param {?Function} [onPrepare] Called with a collection id before it is
 *                                taken off elsewhere; resolves to a function
 *                                that lets that trait save again.
 */
export function useTraitRemovalHandler( documentId, onRemove, onPrepare ) {
	const onRemoveRef = useRef( onRemove );
	onRemoveRef.current = onRemove;
	const onPrepareRef = useRef( onPrepare );
	onPrepareRef.current = onPrepare;

	useEffect( () => {
		if ( ! documentId ) {
			return undefined;
		}
		const handler = ( collection ) => onRemoveRef.current( collection );
		handler.prepare = ( collectionId ) =>
			onPrepareRef.current?.( collectionId );
		const key = Number( documentId );
		const current = handlers.get( key ) ?? new Set();
		current.add( handler );
		handlers.set( key, current );
		return () => {
			current.delete( handler );
			if ( current.size === 0 && handlers.get( key ) === current ) {
				handlers.delete( key );
			}
		};
	}, [ documentId ] );
}

/**
 * Asks whatever shows the document's property groups to remove a trait.
 *
 * @param {number} documentId Document whose trait goes.
 * @param {Object} collection Membership to remove.
 * @return {?Promise} The removal, or null when nothing took the request.
 */
export function requestTraitRemoval( documentId, collection ) {
	const [ handler ] = handlers.get( Number( documentId ) ) ?? [];
	return handler ? handler( collection ) : null;
}

/**
 * Saves the property edits still pending for traits about to come off the
 * document some other way, like an Undo, and holds new ones back until the
 * returned function runs.
 *
 * @param {number}   documentId    Document whose traits go.
 * @param {number[]} collectionIds Traits about to come off.
 * @return {Promise<Function>} Lets those traits save again.
 */
export async function prepareTraitRemovals( documentId, collectionIds ) {
	const [ handler ] = handlers.get( Number( documentId ) ) ?? [];
	const results = await Promise.allSettled(
		collectionIds.map( async ( collectionId ) =>
			handler?.prepare( collectionId )
		)
	);
	const release = () =>
		results.forEach( ( result ) =>
			typeof result.value === 'function' ? result.value() : null
		);
	const failed = results.find( ( result ) => result.status === 'rejected' );
	if ( failed ) {
		// When any trait's edits fail to save, the Undo stops and every
		// trait stays.
		release();
		throw failed.reason;
	}
	return release;
}
