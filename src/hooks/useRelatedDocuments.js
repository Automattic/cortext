import apiFetch from '@wordpress/api-fetch';
import { useCallback, useEffect, useRef, useState } from '@wordpress/element';

import { useBacklinksInvalidation } from './backlinksInvalidation';
import { useCollectionRowsInvalidation } from './rowInvalidation';

const NONE = [];
// Lets the document finish opening, and a run of edits settle, before asking.
const SETTLE_MS = 500;

/**
 * The documents worth going to from the one that is open: the ones linked to
 * it, or a collection's last edited rows. Loads them ahead, so they are ready
 * by the time the palette opens, and again after links or rows change.
 *
 * @param {?number} id     Open document, or null when there is none to ask for.
 * @param {boolean} isHeld Whether to keep the list as it is, so it doesn't
 *                         change under the user while the palette is open.
 * @return {Object[]} Documents, each with the `link` that joins it, if any.
 */
export default function useRelatedDocuments( id, isHeld ) {
	const [ loaded, setLoaded ] = useState( { id: null, documents: NONE } );
	const [ changes, setChanges ] = useState( 0 );
	const current = loaded.id === id ? loaded.documents : NONE;
	const heldRef = useRef( NONE );
	if ( ! isHeld ) {
		heldRef.current = current;
	}

	useEffect( () => {
		if ( ! id ) {
			return undefined;
		}
		let cancelled = false;
		const timeout = setTimeout( () => {
			apiFetch( { path: `/cortext/v1/graph/${ id }/related` } )
				.then( ( response ) => {
					if ( ! cancelled ) {
						setLoaded( {
							id,
							documents: response?.documents ?? NONE,
						} );
					}
				} )
				// The palette goes on without them.
				.catch( () => {} );
		}, SETTLE_MS );
		return () => {
			cancelled = true;
			clearTimeout( timeout );
		};
	}, [ id, changes ] );

	const reload = useCallback(
		() => setChanges( ( count ) => count + 1 ),
		[]
	);
	useBacklinksInvalidation( reload );
	useCollectionRowsInvalidation( null, reload );

	return heldRef.current;
}
