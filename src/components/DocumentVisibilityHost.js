import { useEffect, useState } from '@wordpress/element';

import DocumentVisibilityModal from './DocumentVisibilityModal';

const OPEN_DOCUMENT_VISIBILITY_EVENT = 'cortext:open-document-visibility';

/**
 * Opens "Who can see this document?" for a document, from places that don't
 * render the modal themselves (row actions, the peek, the command palette).
 *
 * @param {number} postId Document ID.
 */
export function openDocumentVisibility( postId ) {
	window.dispatchEvent(
		new window.CustomEvent( OPEN_DOCUMENT_VISIBILITY_EVENT, {
			detail: { postId },
		} )
	);
}

/**
 * Renders the modal opened through `openDocumentVisibility()`. Mounted once,
 * outside every draggable surface.
 */
export default function DocumentVisibilityHost() {
	const [ postId, setPostId ] = useState( null );

	useEffect( () => {
		const open = ( event ) => {
			const id = Number( event?.detail?.postId );
			if ( id > 0 ) {
				setPostId( id );
			}
		};
		window.addEventListener( OPEN_DOCUMENT_VISIBILITY_EVENT, open );
		return () =>
			window.removeEventListener( OPEN_DOCUMENT_VISIBILITY_EVENT, open );
	}, [] );

	if ( ! postId ) {
		return null;
	}
	return (
		<DocumentVisibilityModal
			postId={ postId }
			onClose={ () => setPostId( null ) }
		/>
	);
}
