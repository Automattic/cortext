import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import apiFetch from '@wordpress/api-fetch';

import { useDocumentArchiveInvalidation } from './documentArchiveInvalidation';
import { useDocumentTrashInvalidation } from './documentTrashInvalidation';

/**
 * How many items Trash and Archived hold, refreshed when a lifecycle action
 * changes them. The views load the documents themselves when they open.
 *
 * @return {{trash: number, archived: number}} Counts, 0 until they load. A
 *                                             failed refresh keeps the last ones.
 */
export default function useLifecycleCounts() {
	const [ counts, setCounts ] = useState( { trash: 0, archived: 0 } );
	const latestRequestRef = useRef( 0 );
	const isQueuedRef = useRef( false );

	const refresh = useCallback( () => {
		// One action can change both views at once: ask for the counts once.
		if ( isQueuedRef.current ) {
			return;
		}
		isQueuedRef.current = true;
		Promise.resolve().then( async () => {
			isQueuedRef.current = false;
			const request = ++latestRequestRef.current;
			try {
				const next = await apiFetch( {
					path: '/cortext/v1/documents/lifecycle-counts',
				} );
				if ( request === latestRequestRef.current ) {
					setCounts( next );
				}
			} catch {}
		} );
	}, [] );

	useEffect( refresh, [ refresh ] );
	useDocumentTrashInvalidation( refresh );
	useDocumentArchiveInvalidation( refresh );

	return counts;
}
