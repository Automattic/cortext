import { ToolbarButton, Popover } from '@wordpress/components';
import { useRef, useState } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import { comment as commentIcon } from '@wordpress/icons';

import CommentComposer from './CommentComposer';
import CommentThread from './CommentThread';
import { getEditorActions } from './commentsStore';
import { useDocumentComments } from './useDocumentComments';
import { useKeepFocusInside } from './useKeepFocusInside';

// The block toolbar's way into a block's thread: it opens the thread when
// there is one, or a box to start it.
export default function BlockCommentButton( {
	clientId,
	documentId,
	threadId,
} ) {
	const comments = useDocumentComments( documentId );
	const [ isOpen, setIsOpen ] = useState( false );
	const [ anchorElement, setAnchorElement ] = useState( null );
	const contentRef = useRef();
	const thread = threadId
		? comments.threads.find(
				( item ) => String( item.id ) === String( threadId )
		  )
		: null;

	// The box to start a thread goes away once the thread exists.
	useKeepFocusInside( contentRef, thread );

	if ( ! thread && ! comments.can_comment ) {
		return null;
	}

	const count = thread ? 1 + thread.replies.length : 0;
	const label = thread
		? sprintf(
				/* translators: %d: number of comments on the block. */
				_n(
					'%d comment on this block',
					'%d comments on this block',
					count,
					'cortext'
				),
				count
		  )
		: __( 'Comment', 'cortext' );

	return (
		<>
			<ToolbarButton
				ref={ setAnchorElement }
				icon={ commentIcon }
				label={ label }
				isPressed={ isOpen }
				aria-expanded={ isOpen }
				onClick={ () => {
					if ( ! isOpen ) {
						comments.refresh();
					}
					setIsOpen( ! isOpen );
				} }
			/>
			{ isOpen ? (
				<Popover
					className="cortext-comments-popover"
					anchor={ anchorElement }
					placement="bottom-start"
					onClose={ () => setIsOpen( false ) }
				>
					<div
						ref={ contentRef }
						className="cortext-comments-popover__inner"
						tabIndex={ -1 }
					>
						{ thread ? (
							<ul className="cortext-comments__threads">
								<CommentThread
									thread={ thread }
									canComment={ comments.can_comment }
									onReply={ comments.add }
									onEdit={ comments.edit }
									onRemove={ async ( id ) => {
										const removed =
											await comments.remove( id );
										if ( removed && id === thread.id ) {
											setIsOpen( false );
										}
										return removed;
									} }
									onSetResolved={ comments.setResolved }
								/>
							</ul>
						) : (
							<CommentComposer
								label={ __(
									'Comment on this block',
									'cortext'
								) }
								placeholder={ __(
									'Comment on this block…',
									'cortext'
								) }
								submitLabel={ __( 'Comment', 'cortext' ) }
								focusOnMount
								onCancel={ () => setIsOpen( false ) }
								onSubmit={ async ( content ) => {
									const response = await comments.add(
										content,
										0,
										'block'
									);
									if ( response?.created ) {
										getEditorActions( documentId )?.anchor(
											clientId,
											response.created
										);
									}
									return response;
								} }
							/>
						) }
					</div>
				</Popover>
			) : null }
		</>
	);
}
