import { useNavigate } from '@tanstack/react-router';
import { Button, VisuallyHidden } from '@wordpress/components';
import { createInterpolateElement } from '@wordpress/element';
import { __ } from '@wordpress/i18n';

import { Avatar } from '../fields/PersonChips';
import { documentTitle } from '../../documents/title';
import { useInbox } from '../../hooks/useInbox';
import { fullDate, shortDate } from '../../utils/shortDate';

// The name and title go in as elements, so a title like "Array<T>" stays text.
function message( notification ) {
	return createInterpolateElement(
		/* translators: <actor /> is who mentioned you and <document /> the title of the document they mentioned you in. */
		__( '<actor /> mentioned you in <document />', 'cortext' ),
		{
			actor: <strong>{ notification.actor.name }</strong>,
			document: (
				<strong>{ documentTitle( notification.document ) }</strong>
			),
		}
	);
}

function InboxItem( { notification, now, onOpen } ) {
	const created = new Date( notification.created );
	return (
		<li
			className={
				'cortext-inbox__item' +
				( notification.read ? '' : ' is-unread' )
			}
		>
			<Button className="cortext-inbox__open" onClick={ onOpen }>
				<Avatar person={ notification.actor } />
				<span className="cortext-inbox__text">
					<span className="cortext-inbox__message">
						{ message( notification ) }
					</span>
					<time
						className="cortext-inbox__time"
						dateTime={ notification.created }
						title={ fullDate( created ) }
					>
						{ shortDate( created, now ) }
					</time>
				</span>
				{ ! notification.read && (
					<span className="cortext-inbox__dot">
						<VisuallyHidden>
							{ __( 'Unread', 'cortext' ) }
						</VisuallyHidden>
					</span>
				) }
			</Button>
		</li>
	);
}

/**
 * The Inbox popover's content: newest first, unread ones marked with a dot.
 * Opening one marks it read and goes to its document.
 *
 * @param {Object}   props
 * @param {Function} props.onNavigate Called after opening a document.
 */
export default function InboxList( { onNavigate } ) {
	const navigate = useNavigate();
	const {
		notifications,
		unreadCount,
		hasResolved,
		error,
		markRead,
		markAllRead,
	} = useInbox();
	const now = new Date();

	const open = ( notification ) => {
		if ( ! notification.read ) {
			void markRead( notification.id );
		}
		navigate( {
			to: '/$',
			params: {
				_splat:
					notification.document.path ||
					String( notification.document.id ),
			},
		} );
		onNavigate?.();
	};

	let body;
	if ( error && notifications.length === 0 ) {
		body = (
			<p className="cortext-inbox__empty">
				{ __( "Couldn't load your Inbox.", 'cortext' ) }
			</p>
		);
	} else if ( hasResolved && notifications.length === 0 ) {
		body = (
			<div className="cortext-inbox__empty">
				<p className="cortext-inbox__empty-title">
					{ __( 'No mentions yet.', 'cortext' ) }
				</p>
				<p>
					{ __(
						'When someone mentions you with @, it lands here.',
						'cortext'
					) }
				</p>
			</div>
		);
	} else {
		body = (
			<ul
				className="cortext-inbox__list"
				aria-label={ __( 'Mentions', 'cortext' ) }
			>
				{ notifications.map( ( notification ) => (
					<InboxItem
						key={ notification.id }
						notification={ notification }
						now={ now }
						onOpen={ () => open( notification ) }
					/>
				) ) }
			</ul>
		);
	}

	return (
		<div className="cortext-inbox">
			<div className="cortext-inbox__header">
				<h2 className="cortext-inbox__title">
					{ __( 'Inbox', 'cortext' ) }
				</h2>
				<Button
					className="cortext-inbox__mark-all"
					variant="tertiary"
					size="small"
					disabled={ unreadCount === 0 }
					accessibleWhenDisabled
					onClick={ () => void markAllRead() }
				>
					{ __( 'Mark all as read', 'cortext' ) }
				</Button>
			</div>
			{ body }
		</div>
	);
}
