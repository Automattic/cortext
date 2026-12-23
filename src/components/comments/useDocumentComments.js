import { useDispatch } from '@wordpress/data';
import {
	useCallback,
	useEffect,
	useSyncExternalStore,
} from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { store as noticesStore } from '@wordpress/notices';

import {
	getEditorActions,
	getEntry,
	loadComments,
	send,
	subscribe,
} from './commentsStore';

// Open threads first, oldest first, then the resolved ones, most recently
// resolved first.
export function splitThreads( threads ) {
	const open = [];
	const resolved = [];
	for ( const thread of threads ?? [] ) {
		( thread.resolved ? resolved : open ).push( thread );
	}
	resolved.sort( ( a, b ) =>
		( b.resolved.at ?? '' ).localeCompare( a.resolved.at ?? '' )
	);
	return { open, resolved };
}

// Comments on one document. Every write answers with the whole list, so each
// action replaces the shared copy instead of patching it. Actions resolve to
// the new list, or null when the request failed (after saying so).
//
// `fresh` asks the server again when the document opens, for the comments
// button whose count should show what teammates wrote since; block buttons
// reuse the copy it loaded.
export function useDocumentComments( documentId, { fresh = false } = {} ) {
	const entry = useSyncExternalStore( subscribe, () =>
		getEntry( documentId )
	);
	const { createErrorNotice } = useDispatch( noticesStore );

	useEffect( () => {
		loadComments( documentId, { force: fresh } );
	}, [ documentId, fresh ] );

	const write = useCallback(
		( request ) =>
			send( documentId, request ).catch( ( error ) => {
				createErrorNotice(
					error?.message ||
						__( 'Couldn’t update the comments.', 'cortext' ),
					{ type: 'snackbar' }
				);
				return null;
			} ),
		[ createErrorNotice, documentId ]
	);

	const refresh = useCallback(
		() => loadComments( documentId, { force: true } ),
		[ documentId ]
	);

	const add = useCallback(
		( content, parent = 0, anchor = 'document' ) =>
			write( {
				path: `/cortext/v1/documents/${ documentId }/comments`,
				method: 'POST',
				data: { content, parent, anchor },
			} ),
		[ write, documentId ]
	);

	const edit = useCallback(
		( id, content ) =>
			write( {
				path: `/cortext/v1/comments/${ id }`,
				method: 'PATCH',
				data: { content },
			} ),
		[ write ]
	);

	// A deleted block thread also leaves its block, so the block stops
	// pointing at a thread that no longer exists.
	const remove = useCallback(
		async ( id ) => {
			const response = await write( {
				path: `/cortext/v1/comments/${ id }`,
				method: 'DELETE',
			} );
			if ( response ) {
				getEditorActions( documentId )?.clearAnchor( id );
			}
			return response;
		},
		[ write, documentId ]
	);

	const setResolved = useCallback(
		( id, resolved ) =>
			write( {
				path: `/cortext/v1/comments/${ id }/resolve`,
				method: resolved ? 'POST' : 'DELETE',
			} ),
		[ write ]
	);

	return {
		...entry.data,
		isLoaded: entry.isLoaded,
		anchors: entry.anchors,
		hasEditor: entry.hasEditor,
		showThread: ( id ) => getEditorActions( documentId )?.showThread( id ),
		refresh,
		add,
		edit,
		remove,
		setResolved,
	};
}
