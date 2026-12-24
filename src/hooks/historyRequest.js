import { useSyncExternalStore } from '@wordpress/element';

let requestedId = null;
const listeners = new Set();

function setRequestedId( documentId ) {
	requestedId = documentId;
	listeners.forEach( ( listener ) => listener() );
}

function subscribe( listener ) {
	listeners.add( listener );
	return () => listeners.delete( listener );
}

/**
 * Opens a document's History, from places outside its editor. The editor
 * answers once it shows that document, see `useVersionList`: any sooner, a
 * phone opens a version of the document it's leaving, or WordPress closes
 * History as the editor mounts.
 *
 * @param {number} documentId Document ID.
 */
export function openHistory( documentId ) {
	setRequestedId( documentId );
}

/**
 * Forgets a request for any document but this one. Without an ID, forgets
 * whichever there is.
 *
 * @param {?number} documentId Document ID.
 */
export function dropHistoryRequest( documentId = null ) {
	if ( requestedId !== null && requestedId !== documentId ) {
		setRequestedId( null );
	}
}

/**
 * @param {number} documentId Document ID.
 * @return {boolean} Whether its History is waiting to open.
 */
export function useIsHistoryRequested( documentId ) {
	return useSyncExternalStore(
		subscribe,
		() => requestedId !== null && requestedId === documentId
	);
}
