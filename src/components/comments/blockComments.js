import { BlockControls } from '@wordpress/block-editor';
import { createHigherOrderComponent } from '@wordpress/compose';
import { useSelect } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import { addFilter } from '@wordpress/hooks';
import { useSyncExternalStore } from '@wordpress/element';

import { DOCUMENT_POST_TYPE } from '../../collections';
import { unlock } from '../../lock-unlock';
import BlockCommentButton from './BlockCommentButton';
import { COMMENT_ID_KEY, commentIdOf } from './CommentAnchors';
import { getEntry, subscribe } from './commentsStore';
import { selectCurrentPostReadOnlyState } from '../../documents/readOnlyStore';

// The document header (title, icon, cover, properties) is the document
// itself; comments on it go on the page.
const UNCOMMENTABLE_BLOCKS = new Set( [
	'core/post-title',
	'cortext/document-icon',
	'cortext/document-cover',
	'cortext/document-properties',
] );

// While an earlier version is shown, the canvas holds that version's blocks:
// they can't be edited, and highlights would mix with the ones for changes.
function selectIsShowingRevision( select ) {
	return unlock( select( editorStore ) ).isRevisionsMode?.() ?? false;
}

const withCommentButton = createHigherOrderComponent(
	( BlockEdit ) => ( props ) => {
		const { name, isSelected, clientId, attributes } = props;
		// A read-only document (locked, archived, trashed) can't save the
		// block's link to a new thread; its threads stay in the comments list.
		// Templates aren't documents and take no comments.
		const documentId = useSelect(
			( select ) => {
				const editor = select( editorStore );
				return isSelected &&
					editor.getCurrentPostType() === DOCUMENT_POST_TYPE &&
					! selectCurrentPostReadOnlyState( select ) &&
					! selectIsShowingRevision( select )
					? editor.getCurrentPostId()
					: null;
			},
			[ isSelected ]
		);
		return (
			<>
				<BlockEdit { ...props } />
				{ documentId && ! UNCOMMENTABLE_BLOCKS.has( name ) ? (
					<BlockControls group="other">
						<BlockCommentButton
							clientId={ clientId }
							documentId={ documentId }
							threadId={ commentIdOf( attributes ) }
						/>
					</BlockControls>
				) : null }
			</>
		);
	},
	'withCommentButton'
);

// Blocks with an open thread get a mark in the canvas, so the conversation
// shows without selecting them. Only blocks that point at a thread render
// `MarkedBlock`, so the rest don't subscribe to anything.
function MarkedBlock( { BlockListBlock, threadId, ...props } ) {
	const documentId = useSelect(
		( select ) =>
			selectIsShowingRevision( select )
				? null
				: select( editorStore ).getCurrentPostId(),
		[]
	);
	const isOpen = useSyncExternalStore( subscribe, () =>
		getEntry( documentId ).data.threads.some(
			( thread ) =>
				String( thread.id ) === String( threadId ) && ! thread.resolved
		)
	);
	return (
		<BlockListBlock
			{ ...props }
			className={
				isOpen
					? [ props.className, 'has-cortext-comment' ]
							.filter( Boolean )
							.join( ' ' )
					: props.className
			}
		/>
	);
}

const withCommentMark = createHigherOrderComponent(
	( BlockListBlock ) => ( props ) => {
		const threadId = commentIdOf( props.attributes );
		return threadId ? (
			<MarkedBlock
				{ ...props }
				BlockListBlock={ BlockListBlock }
				threadId={ threadId }
			/>
		) : (
			<BlockListBlock { ...props } />
		);
	},
	'withCommentMark'
);

// Keep the thread when a block turns into another one, as core does for
// notes.
export function keepCommentOnTransform( result, source, index, results ) {
	if ( results.length !== source.length ) {
		return result;
	}
	const threadId = commentIdOf( source[ index ]?.attributes );
	if ( ! threadId || commentIdOf( result.attributes ) ) {
		return result;
	}
	return {
		...result,
		attributes: {
			...result.attributes,
			metadata: {
				...result.attributes?.metadata,
				[ COMMENT_ID_KEY ]: threadId,
			},
		},
	};
}

addFilter( 'editor.BlockEdit', 'cortext/comments/button', withCommentButton );
addFilter( 'editor.BlockListBlock', 'cortext/comments/mark', withCommentMark );
addFilter(
	'blocks.switchToBlockType.transformedBlock',
	'cortext/comments/keep-on-transform',
	keepCommentOnTransform
);
