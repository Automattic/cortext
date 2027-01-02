import { useCallback, useEffect, useRef } from '@wordpress/element';

import { useDocumentTrashInvalidation } from './documentTrashInvalidation';
import { parseIdFromUri, parseSplatUri } from '../router/useResolveEntity';

/**
 * Remembers the last view outside Settings, Trash and Archived, so Back can
 * return to it however they were opened. A document deleted for good in the
 * meantime is forgotten: there is nothing to go back to.
 *
 * @param {string}  routeUri      Address of the current view.
 * @param {boolean} isOverlayOpen Whether Settings, Trash or Archived is open.
 * @return {{ current: ?string }} Ref with the address to return to, if any.
 */
export default function useReturnUri( routeUri, isOverlayOpen ) {
	const returnUriRef = useRef( null );
	useEffect( () => {
		if ( ! isOverlayOpen ) {
			returnUriRef.current = routeUri;
		}
	}, [ isOverlayOpen, routeUri ] );

	const forgetDeleted = useCallback( ( { deleted = [] } ) => {
		const { tail } = parseSplatUri( returnUriRef.current ?? '' );
		if ( deleted.includes( parseIdFromUri( tail ) ) ) {
			returnUriRef.current = null;
		}
	}, [] );
	useDocumentTrashInvalidation( forgetDeleted );

	return returnUriRef;
}
