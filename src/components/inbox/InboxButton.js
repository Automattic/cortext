import { Button, Dropdown, Icon } from '@wordpress/components';
import { __, _n, sprintf } from '@wordpress/i18n';
import { inbox } from '@wordpress/icons';

import InboxList from './InboxList';
import { useInbox } from '../../hooks/useInbox';
import './Inbox.scss';

/**
 * Sidebar button that opens the Inbox, with the unread count beside it.
 * Whether it's open lives in the Inbox, so the command palette can open it.
 *
 * @param {Object}  props
 * @param {boolean} props.collapsed Whether the sidebar shows icons only.
 */
export default function InboxButton( { collapsed } ) {
	const { unreadCount, isOpen, setIsOpen } = useInbox();

	const label = unreadCount
		? sprintf(
				/* translators: %d: number of unread notifications. */
				_n(
					'Inbox, %d unread',
					'Inbox, %d unread',
					unreadCount,
					'cortext'
				),
				unreadCount
		  )
		: __( 'Inbox', 'cortext' );

	return (
		<Dropdown
			className="cortext-sidebar__quick-action-menu"
			contentClassName="cortext-inbox-popover"
			open={ isOpen }
			onToggle={ setIsOpen }
			popoverProps={ {
				placement: collapsed ? 'right-start' : 'bottom-start',
				offset: 4,
			} }
			renderToggle={ ( { onToggle } ) => (
				<Button
					className="cortext-sidebar__quick-action cortext-sidebar__quick-action--inbox"
					label={ label }
					isPressed={ isOpen }
					aria-expanded={ isOpen }
					onClick={ onToggle }
				>
					<Icon icon={ inbox } size={ 16 } />
					{ ! collapsed && (
						<span className="cortext-sidebar__quick-action-label">
							{ __( 'Inbox', 'cortext' ) }
						</span>
					) }
					{ unreadCount > 0 && (
						<span
							className="cortext-inbox__badge"
							aria-hidden="true"
						>
							{ unreadCount }
						</span>
					) }
				</Button>
			) }
			renderContent={ ( { onClose } ) => (
				<InboxList onNavigate={ onClose } />
			) }
		/>
	);
}
