import { store as blockEditorStore } from '@wordpress/block-editor';
import { useDispatch, useRegistry, useSelect } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import { useEffect } from '@wordpress/element';

import { setAnchors, setEditorActions } from './commentsStore';
import { selectCurrentPostReadOnlyState } from '../../documents/readOnlyStore';

// Blocks point at their thread through this key in their `metadata`, the way
// core blocks point at notes with `metadata.noteId`.
export const COMMENT_ID_KEY = 'cortextCommentId';

export function commentIdOf( attributes ) {
	return attributes?.metadata?.[ COMMENT_ID_KEY ] ?? null;
}

// "12:abc,15:def", so the selector returns a string that only changes when an
// anchor does, not on every keystroke.
function selectAnchorKey( select ) {
	const { getClientIdsWithDescendants, getBlockAttributes } =
		select( blockEditorStore );
	const pairs = [];
	for ( const clientId of getClientIdsWithDescendants() ) {
		const id = commentIdOf( getBlockAttributes( clientId ) );
		if ( id ) {
			pairs.push( `${ id }:${ clientId }` );
		}
	}
	return pairs.join( ',' );
}

function parseAnchorKey( key ) {
	const anchors = {};
	for ( const pair of key ? key.split( ',' ) : [] ) {
		const [ id, clientId ] = pair.split( ':' );
		// A duplicated block shares its thread; the first one in the document
		// is where "Show block" goes.
		anchors[ id ] ??= clientId;
	}
	return anchors;
}

// Lives inside each editor (page or row) and tells the comments store which
// blocks hold which threads, and how to select or unanchor them, so comment
// lists outside the editor can do both.
export default function CommentAnchors() {
	const registry = useRegistry();
	const documentId = useSelect(
		( select ) => select( editorStore ).getCurrentPostId(),
		[]
	);
	const anchorKey = useSelect( selectAnchorKey, [] );
	const { selectBlock, updateBlockAttributes } =
		useDispatch( blockEditorStore );

	useEffect( () => {
		if ( documentId ) {
			setAnchors( documentId, parseAnchorKey( anchorKey ) );
		}
	}, [ documentId, anchorKey ] );

	useEffect( () => {
		if ( ! documentId ) {
			return undefined;
		}
		const { getBlockAttributes, getClientIdsWithDescendants } =
			registry.select( blockEditorStore );
		const blocksWith = ( threadId ) =>
			getClientIdsWithDescendants().filter(
				( clientId ) =>
					String( commentIdOf( getBlockAttributes( clientId ) ) ) ===
					String( threadId )
			);

		setEditorActions( documentId, {
			showThread( threadId ) {
				const [ clientId ] = blocksWith( threadId );
				if ( clientId ) {
					selectBlock( clientId );
				}
			},
			anchor( clientId, threadId ) {
				const metadata = getBlockAttributes( clientId )?.metadata;
				updateBlockAttributes( clientId, {
					metadata: { ...metadata, [ COMMENT_ID_KEY ]: threadId },
				} );
			},
			clearAnchor( threadId ) {
				// A read-only document can't save the change; a block that
				// points at a deleted thread already counts as having none.
				if ( selectCurrentPostReadOnlyState( registry.select ) ) {
					return;
				}
				for ( const clientId of blocksWith( threadId ) ) {
					const { [ COMMENT_ID_KEY ]: removed, ...metadata } =
						getBlockAttributes( clientId )?.metadata ?? {};
					updateBlockAttributes( clientId, {
						metadata: Object.keys( metadata ).length
							? metadata
							: undefined,
					} );
				}
			},
		} );
		return () => {
			setEditorActions( documentId, null );
			setAnchors( documentId, {} );
		};
	}, [ documentId, registry, selectBlock, updateBlockAttributes ] );

	return null;
}
