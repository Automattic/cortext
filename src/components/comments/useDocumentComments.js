import apiFetch from '@wordpress/api-fetch';
import { useDispatch } from '@wordpress/data';
import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { store as noticesStore } from '@wordpress/notices';

const EMPTY = { threads: [], open: 0, can_comment: false };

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
// action replaces the local copy instead of patching it.
export function useDocumentComments( documentId ) {
	const [ data, setData ] = useState( null );
	const requestRef = useRef( 0 );
	const { createErrorNotice } = useDispatch( noticesStore );

	const apply = useCallback(
		( promise ) => {
			const request = ++requestRef.current;
			return promise.then(
				( response ) => {
					if ( requestRef.current === request ) {
						setData( response );
					}
					return true;
				},
				( error ) => {
					createErrorNotice(
						error?.message ||
							__( 'Couldn’t update the comments.', 'cortext' ),
						{ type: 'snackbar' }
					);
					return false;
				}
			);
		},
		[ createErrorNotice ]
	);

	const refresh = useCallback( () => {
		if ( ! documentId ) {
			setData( null );
			return Promise.resolve( false );
		}
		const request = ++requestRef.current;
		return apiFetch( {
			path: `/cortext/v1/documents/${ documentId }/comments`,
		} ).then(
			( response ) => {
				if ( requestRef.current === request ) {
					setData( response );
				}
				return true;
			},
			() => {
				if ( requestRef.current === request ) {
					setData( null );
				}
				return false;
			}
		);
	}, [ documentId ] );

	useEffect( () => {
		refresh();
		return () => {
			requestRef.current += 1;
		};
	}, [ refresh ] );

	const add = useCallback(
		( content, parent = 0 ) =>
			apply(
				apiFetch( {
					path: `/cortext/v1/documents/${ documentId }/comments`,
					method: 'POST',
					data: { content, parent },
				} )
			),
		[ apply, documentId ]
	);

	const edit = useCallback(
		( id, content ) =>
			apply(
				apiFetch( {
					path: `/cortext/v1/comments/${ id }`,
					method: 'PATCH',
					data: { content },
				} )
			),
		[ apply ]
	);

	const remove = useCallback(
		( id ) =>
			apply(
				apiFetch( {
					path: `/cortext/v1/comments/${ id }`,
					method: 'DELETE',
				} )
			),
		[ apply ]
	);

	const setResolved = useCallback(
		( id, resolved ) =>
			apply(
				apiFetch( {
					path: `/cortext/v1/comments/${ id }/resolve`,
					method: resolved ? 'POST' : 'DELETE',
				} )
			),
		[ apply ]
	);

	return {
		...( data ?? EMPTY ),
		isLoaded: data !== null,
		refresh,
		add,
		edit,
		remove,
		setResolved,
	};
}
