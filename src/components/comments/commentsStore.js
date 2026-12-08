import apiFetch from '@wordpress/api-fetch';

// Comments for each open document, shared by everything that shows them: the
// comments button in the top bar or row toolbar, and the comment buttons on
// blocks. They live in different React trees (the row toolbar sits outside
// the row's editor), so the state lives here instead of in a context.
//
// Each entry holds the last response from the server and, while an editor
// for the document is open, where its block threads are anchored.

const EMPTY_DATA = { threads: [], open: 0, can_comment: false };
const EMPTY_ENTRY = Object.freeze( {
	data: EMPTY_DATA,
	isLoaded: false,
	hasFailed: false,
	anchors: Object.freeze( {} ),
	hasEditor: false,
} );

const entries = new Map();
const requests = new Map();
const applied = new Map();
let issued = 0;
const editors = new Map();
const listeners = new Set();

function update( documentId, changes ) {
	entries.set( documentId, {
		...( entries.get( documentId ) ?? EMPTY_ENTRY ),
		...changes,
	} );
	listeners.forEach( ( listener ) => listener() );
}

export function subscribe( listener ) {
	listeners.add( listener );
	return () => listeners.delete( listener );
}

export function getEntry( documentId ) {
	return entries.get( documentId ) ?? EMPTY_ENTRY;
}

// Loads the comments unless they are loaded or on their way. `force` asks
// again even when they are loaded, for when the popover opens and someone
// else may have commented; a request already on its way answers that too.
// A failed load is only retried when forced, so selecting blocks doesn't
// send a request each time.
export function loadComments( documentId, { force = false } = {} ) {
	if ( ! documentId ) {
		return Promise.resolve( null );
	}
	if ( requests.has( documentId ) ) {
		return requests.get( documentId ).catch( () => null );
	}
	const entry = getEntry( documentId );
	if ( ! force && ( entry.isLoaded || entry.hasFailed ) ) {
		return Promise.resolve( null );
	}
	return send( documentId, {
		path: `/cortext/v1/documents/${ documentId }/comments`,
	} ).catch( () => {
		update( documentId, { hasFailed: true } );
		return null;
	} );
}

// Sends a request whose answer is the document's whole comment list. An
// answer only replaces the list when it's newer than the one shown, so a
// slow answer can't undo a newer one, and a failed later request (a second
// click on Delete) doesn't hide the one before it.
export function send( documentId, request ) {
	const sequence = ++issued;
	const promise = apiFetch( request ).then( ( response ) => {
		if ( sequence > ( applied.get( documentId ) ?? 0 ) ) {
			applied.set( documentId, sequence );
			update( documentId, {
				data: response,
				isLoaded: true,
				hasFailed: false,
			} );
		}
		return response;
	} );
	const forget = () => {
		if ( requests.get( documentId ) === promise ) {
			requests.delete( documentId );
		}
	};
	promise.then( forget, forget );
	requests.set( documentId, promise );
	return promise;
}

// Where each block thread is anchored in the open editor: `{ [threadId]:
// clientId }`. Set by `CommentAnchors`, which also hands over the editor's
// actions on those blocks.
export function setAnchors( documentId, anchors ) {
	update( documentId, { anchors } );
}

export function setEditorActions( documentId, actions ) {
	if ( actions ) {
		editors.set( documentId, actions );
	} else {
		editors.delete( documentId );
	}
	update( documentId, { hasEditor: !! actions } );
}

export function getEditorActions( documentId ) {
	return editors.get( documentId ) ?? null;
}

// Tests only.
export function resetCommentsStore() {
	entries.clear();
	requests.clear();
	applied.clear();
	editors.clear();
}
