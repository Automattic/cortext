import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import apiFetch from '@wordpress/api-fetch';

import { hadPublishedDocuments } from '../settings';
import { useDocumentArchiveInvalidation } from './documentArchiveInvalidation';
import { useDocumentPublishInvalidation } from './documentPublishInvalidation';
import { useDocumentTrashInvalidation } from './documentTrashInvalidation';

/**
 * How many items Trash and Archived hold, and whether Published has any,
 * refreshed when an action changes them. The views load the documents
 * themselves when they open.
 *
 * @return {{trash: number, archived: number, published: boolean}} Counts, 0
 * until they load. The page itself says whether anything is published. A failed
 * refresh keeps the last ones.
 */
export default function useLifecycleCounts() {
	const [ counts, setCounts ] = useState( () => ( {
		trash: 0,
		archived: 0,
		published: hadPublishedDocuments(),
	} ) );
	const latestRequestRef = useRef( 0 );
	const isQueuedRef = useRef( false );

	const refresh = useCallback( () => {
		// One action can change several views at once: ask for the counts once.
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
	useDocumentPublishInvalidation( refresh );

	return counts;
}
