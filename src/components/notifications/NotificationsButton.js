import { Button, Dropdown, Icon } from '@wordpress/components';
import { useEffect } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import { bell } from '@wordpress/icons';

import NotificationsList from './NotificationsList';
import { useNotifications } from '../../hooks/useNotifications';
import './Notifications.scss';

/**
 * Sidebar button that opens the notifications, with the unread count beside
 * it.
 * Whether it's open lives in `useNotifications`, so the command palette can
 * open it too.
 *
 * @param {Object}  props
 * @param {boolean} props.collapsed Whether the sidebar shows icons only.
 * @param {Object}  props.drawer    What `useSidebarDrawer` returns.
 */
export default function NotificationsButton( { collapsed, drawer } ) {
	const { unreadCount, isOpen, setIsOpen } = useNotifications();
	const { isDrawer, open: openDrawer } = drawer;

	// The list hangs from this button, which a closed drawer keeps off the
	// screen when the command palette opens it.
	useEffect( () => {
		if ( isOpen && isDrawer ) {
			openDrawer();
		}
	}, [ isOpen, isDrawer, openDrawer ] );

	const label = unreadCount
		? sprintf(
				/* translators: %d: number of unread notifications. */
				_n(
					'Notifications, %d unread',
					'Notifications, %d unread',
					unreadCount,
					'cortext'
				),
				unreadCount
		  )
		: __( 'Notifications', 'cortext' );

	return (
		<Dropdown
			className="cortext-sidebar__quick-action-menu"
			contentClassName="cortext-notifications-popover"
			open={ isOpen }
			onToggle={ setIsOpen }
			popoverProps={ {
				placement: collapsed ? 'right-start' : 'bottom-start',
				offset: 4,
			} }
			renderToggle={ ( { onToggle } ) => (
				<Button
					className="cortext-sidebar__quick-action cortext-sidebar__quick-action--notifications"
					label={ label }
					isPressed={ isOpen }
					aria-expanded={ isOpen }
					onClick={ onToggle }
				>
					<Icon icon={ bell } size={ 16 } />
					{ ! collapsed && (
						<span className="cortext-sidebar__quick-action-label">
							{ __( 'Notifications', 'cortext' ) }
						</span>
					) }
					{ unreadCount > 0 && (
						<span
							className="cortext-notifications__badge"
							aria-hidden="true"
						>
							{ unreadCount }
						</span>
					) }
				</Button>
			) }
			renderContent={ ( { onClose } ) => (
				<NotificationsList onNavigate={ onClose } />
			) }
		/>
	);
}
