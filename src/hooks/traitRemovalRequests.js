import { useEffect, useRef } from '@wordpress/element';

// The properties block takes a document's traits off itself, because it first
// saves the property edits still pending for that trait. Other places that
// offer to remove a trait hand the request over to it.
const handlers = new Map();

/**
 * Takes requests to remove one of a document's traits.
 *
 * @param {?number}  documentId Document whose trait removals this handles.
 * @param {Function} onRemove   Called with the collection; returns a promise.
 */
export function useTraitRemovalHandler( documentId, onRemove ) {
	const onRemoveRef = useRef( onRemove );
	onRemoveRef.current = onRemove;

	useEffect( () => {
		if ( ! documentId ) {
			return undefined;
		}
		const handler = ( collection ) => onRemoveRef.current( collection );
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
