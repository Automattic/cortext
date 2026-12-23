import { Button, Popover } from '@wordpress/components';
import { useRef, useState } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import { comment as commentIcon } from '@wordpress/icons';

import CommentComposer from './CommentComposer';
import CommentThread from './CommentThread';
import { splitThreads, useDocumentComments } from './useDocumentComments';
import { useKeepFocusInside } from './useKeepFocusInside';
import './comments.scss';

// 'present' or 'unlinked' for a block thread while its document's editor is
// open; undefined otherwise, since a thread can't be placed without it.
function blockStateOf( thread, comments ) {
	if ( thread.anchor !== 'block' || ! comments.hasEditor ) {
		return undefined;
	}
	return comments.anchors[ thread.id ] ? 'present' : 'unlinked';
}

function ThreadList( { threads, comments, threadProps } ) {
	return (
		<ul className="cortext-comments__threads">
			{ threads.map( ( thread ) => (
				<CommentThread
					key={ thread.id }
					thread={ thread }
					blockState={ blockStateOf( thread, comments ) }
					{ ...threadProps }
				/>
			) ) }
		</ul>
	);
}

function CommentsList( { comments } ) {
	const [ showResolved, setShowResolved ] = useState( false );
	const { threads, can_comment: canComment, isLoaded } = comments;
	const { open, resolved } = splitThreads( threads );
	const onBlocks = open.filter( ( thread ) => thread.anchor === 'block' );
	const onPage = open.filter( ( thread ) => thread.anchor !== 'block' );
	const threadProps = {
		canComment,
		onShowBlock: comments.showThread,
		onReply: comments.add,
		onEdit: comments.edit,
		onRemove: comments.remove,
		onSetResolved: comments.setResolved,
	};

	return (
		<div className="cortext-comments">
			{ isLoaded && open.length === 0 ? (
				<p className="cortext-comments__empty">
					{ canComment && resolved.length === 0
						? __(
								'No comments yet. Start a conversation about this document.',
								'cortext'
						  )
						: __( 'No open comments.', 'cortext' ) }
				</p>
			) : null }
			{ onBlocks.length > 0 ? (
				<section className="cortext-comments__section">
					<h3 className="cortext-comments__heading">
						{ __( 'On blocks', 'cortext' ) }
					</h3>
					<ThreadList
						threads={ onBlocks }
						comments={ comments }
						threadProps={ threadProps }
					/>
				</section>
			) : null }
			{ onPage.length > 0 ? (
				<section className="cortext-comments__section">
					{ onBlocks.length > 0 ? (
						<h3 className="cortext-comments__heading">
							{ __( 'On the page', 'cortext' ) }
						</h3>
					) : null }
					<ThreadList
						threads={ onPage }
						comments={ comments }
						threadProps={ threadProps }
					/>
				</section>
			) : null }
			{ canComment ? (
				<CommentComposer
					label={ __( 'New comment', 'cortext' ) }
					placeholder={ __( 'Add a comment…', 'cortext' ) }
					submitLabel={ __( 'Comment', 'cortext' ) }
					onSubmit={ ( content ) => comments.add( content ) }
				/>
			) : null }
			{ resolved.length > 0 ? (
				<div className="cortext-comments__resolved">
					<Button
						variant="link"
						aria-expanded={ showResolved }
						onClick={ () =>
							setShowResolved( ( value ) => ! value )
						}
					>
						{ sprintf(
							/* translators: %d: number of resolved threads. */
							_n(
								'%d resolved',
								'%d resolved',
								resolved.length,
								'cortext'
							),
							resolved.length
						) }
					</Button>
					{ showResolved ? (
						<ThreadList
							threads={ resolved }
							comments={ comments }
							threadProps={ threadProps }
						/>
					) : null }
				</div>
			) : null }
		</div>
	);
}

// Comments on a page or row: an icon with the number of open threads, which
// opens them in a popover. It shows even with no comments, so the first one
// can be started from here.
export default function CommentsButton( { documentId, className, size } ) {
	const comments = useDocumentComments( documentId, { fresh: true } );
	const [ isOpen, setIsOpen ] = useState( false );
	const contentRef = useRef();
	const { open } = comments;
	useKeepFocusInside( contentRef, comments.threads );

	const label = open
		? sprintf(
				/* translators: %d: number of open comment threads. */
				_n(
					'Comments (%d open)',
					'Comments (%d open)',
					open,
					'cortext'
				),
				open
		  )
		: __( 'Comments', 'cortext' );

	return (
		<div className="cortext-comments-button">
			<Button
				className={ className }
				icon={ commentIcon }
				size={ size }
				label={ label }
				showTooltip
				aria-expanded={ isOpen }
				isPressed={ isOpen }
				onClick={ () => {
					if ( ! isOpen ) {
						comments.refresh();
					}
					setIsOpen( ! isOpen );
				} }
			>
				{ open > 0 ? (
					<span className="cortext-comments-button__count">
						{ open }
					</span>
				) : null }
			</Button>
			{ isOpen ? (
				<Popover
					className="cortext-comments-popover"
					placement="bottom-end"
					onClose={ () => setIsOpen( false ) }
					onFocusOutside={ () => setIsOpen( false ) }
				>
					<div
						ref={ contentRef }
						className="cortext-comments-popover__inner"
						tabIndex={ -1 }
					>
						<div className="cortext-comments-popover__title">
							{ __( 'Comments', 'cortext' ) }
						</div>
						<CommentsList comments={ comments } />
					</div>
				</Popover>
			) : null }
		</div>
	);
}
