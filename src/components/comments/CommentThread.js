import { Button } from '@wordpress/components';
import { useEffect, useRef, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { check, pencil, trash, undo } from '@wordpress/icons';

import { PersonChip } from '../fields/PersonChips';
import { fullDate, shortDate } from '../../utils/shortDate';
import CommentComposer from './CommentComposer';

// Moves focus back to `ref` once `isBack` turns true after `leave()` was
// called. Without it, focus falls to the page when a composer closes, and
// the popover around it no longer closes on a click outside.
function useReturnFocus( isBack ) {
	const ref = useRef();
	const pending = useRef( false );
	useEffect( () => {
		if ( isBack && pending.current ) {
			pending.current = false;
			ref.current?.focus();
		}
	}, [ isBack ] );
	return [
		ref,
		() => {
			pending.current = true;
		},
	];
}

// Accounts deleted since they commented come back without an author.
function formerMember() {
	return { id: 0, name: __( 'Former member', 'cortext' ) };
}

function CommentTime( { value } ) {
	const moment = new Date( value ?? '' );
	if ( Number.isNaN( moment.getTime() ) ) {
		return null;
	}
	return (
		<time
			className="cortext-comment__time"
			dateTime={ moment.toISOString() }
			title={ fullDate( moment ) }
		>
			{ shortDate( moment, new Date() ) }
		</time>
	);
}

function Comment( { comment, isThread, canComment, onEdit, onRemove } ) {
	const [ mode, setMode ] = useState( 'view' );
	const [ editButtonRef, leave ] = useReturnFocus( mode === 'view' );
	const backToView = () => {
		leave();
		setMode( 'view' );
	};
	const canChange = canComment && comment.can_edit;

	return (
		<div className="cortext-comment">
			<div className="cortext-comment__header">
				<PersonChip person={ comment.author ?? formerMember() } />
				<CommentTime value={ comment.date } />
				{ canChange && mode === 'view' ? (
					<span className="cortext-comment__actions">
						<Button
							ref={ editButtonRef }
							size="small"
							icon={ pencil }
							label={ __( 'Edit', 'cortext' ) }
							onClick={ () => setMode( 'edit' ) }
						/>
						<Button
							size="small"
							icon={ trash }
							label={ __( 'Delete', 'cortext' ) }
							onClick={ () => setMode( 'delete' ) }
						/>
					</span>
				) : null }
			</div>
			{ mode === 'edit' ? (
				<CommentComposer
					initialValue={ comment.content }
					label={ __( 'Edit comment', 'cortext' ) }
					submitLabel={ __( 'Save', 'cortext' ) }
					focusOnMount
					onCancel={ backToView }
					onSubmit={ async ( content ) => {
						const saved = await onEdit( comment.id, content );
						if ( saved ) {
							backToView();
						}
						return saved;
					} }
				/>
			) : (
				<p className="cortext-comment__content">{ comment.content }</p>
			) }
			{ mode === 'delete' ? (
				<div className="cortext-comment__confirm" role="group">
					<span>
						{ isThread
							? __(
									'Delete this comment and its replies?',
									'cortext'
							  )
							: __( 'Delete this comment?', 'cortext' ) }
					</span>
					<Button
						variant="tertiary"
						size="small"
						onClick={ backToView }
					>
						{ __( 'Cancel', 'cortext' ) }
					</Button>
					<Button
						variant="primary"
						size="small"
						isDestructive
						onClick={ () => onRemove( comment.id ) }
					>
						{ __( 'Delete', 'cortext' ) }
					</Button>
				</div>
			) : null }
		</div>
	);
}

// Where a block thread's block is: a link to it, or a note that no block
// points at it, because it was deleted or an older version was restored.
function BlockLocation( { blockState, onShowBlock } ) {
	if ( blockState === 'present' ) {
		return (
			<Button
				className="cortext-comment-thread__location"
				variant="link"
				onClick={ onShowBlock }
			>
				{ __( 'Show block', 'cortext' ) }
			</Button>
		);
	}
	if ( blockState === 'unlinked' ) {
		return (
			<span className="cortext-comment-thread__location is-unlinked">
				{ __( 'No longer linked to a block', 'cortext' ) }
			</span>
		);
	}
	return null;
}

export default function CommentThread( {
	thread,
	blockState,
	onShowBlock,
	canComment,
	onReply,
	onEdit,
	onRemove,
	onSetResolved,
} ) {
	const isResolved = !! thread.resolved;
	const [ isReplying, setIsReplying ] = useState( false );
	const [ replyButtonRef, leaveReply ] = useReturnFocus( ! isReplying );
	const stopReplying = () => {
		leaveReply();
		setIsReplying( false );
	};

	return (
		<li
			className={
				'cortext-comment-thread' + ( isResolved ? ' is-resolved' : '' )
			}
		>
			{ isResolved ? (
				<div className="cortext-comment-thread__resolved">
					<span>
						{ sprintf(
							/* translators: %s: name of who resolved the thread. */
							__( 'Resolved by %s', 'cortext' ),
							thread.resolved.by?.name ?? formerMember().name
						) }
					</span>
					{ canComment ? (
						<Button
							size="small"
							icon={ undo }
							label={ __( 'Reopen', 'cortext' ) }
							onClick={ () => onSetResolved( thread.id, false ) }
						/>
					) : null }
				</div>
			) : null }
			<BlockLocation
				blockState={ blockState }
				onShowBlock={ () => onShowBlock?.( thread.id ) }
			/>
			<div className="cortext-comment-thread__first">
				<Comment
					comment={ thread }
					isThread
					canComment={ canComment }
					onEdit={ onEdit }
					onRemove={ onRemove }
				/>
				{ canComment && ! isResolved ? (
					<Button
						className="cortext-comment-thread__resolve"
						size="small"
						icon={ check }
						label={ __( 'Resolve', 'cortext' ) }
						onClick={ () => onSetResolved( thread.id, true ) }
					/>
				) : null }
			</div>
			{ thread.replies.length > 0 ? (
				<ul className="cortext-comment-thread__replies">
					{ thread.replies.map( ( reply ) => (
						<li key={ reply.id }>
							<Comment
								comment={ reply }
								canComment={ canComment }
								onEdit={ onEdit }
								onRemove={ onRemove }
							/>
						</li>
					) ) }
				</ul>
			) : null }
			{ canComment && ! isResolved && isReplying ? (
				<CommentComposer
					label={ __( 'Reply', 'cortext' ) }
					placeholder={ __( 'Reply…', 'cortext' ) }
					submitLabel={ __( 'Reply', 'cortext' ) }
					focusOnMount
					onCancel={ stopReplying }
					onSubmit={ async ( content ) => {
						const saved = await onReply( content, thread.id );
						if ( saved ) {
							stopReplying();
						}
						return saved;
					} }
				/>
			) : null }
			{ canComment && ! isResolved && ! isReplying ? (
				<Button
					ref={ replyButtonRef }
					className="cortext-comment-thread__reply"
					variant="link"
					onClick={ () => setIsReplying( true ) }
				>
					{ __( 'Reply', 'cortext' ) }
				</Button>
			) : null }
		</li>
	);
}
