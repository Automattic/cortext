import apiFetch from '@wordpress/api-fetch';
import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { addAction, removeAction } from '@wordpress/hooks';

const NotificationsContext = createContext( null );

const PATH = '/cortext/v1/notifications';
const HEARTBEAT_KEY = 'cortext_notifications';
const HOOK_NAMESPACE = 'cortext/notifications';

/**
 * The current user's notifications. The list loads once, then again whenever
 * the unread count the heartbeat brings back changes, so a new mention shows
 * up within a heartbeat without a poller of its own.
 *
 * @param {Object}  props
 * @param {Element} props.children Children.
 */
export function NotificationsProvider( { children } ) {
	const [ notifications, setNotifications ] = useState( [] );
	const [ hasResolved, setHasResolved ] = useState( false );
	const [ error, setError ] = useState( null );
	const [ isOpen, setIsOpen ] = useState( false );
	const latestRequest = useRef( 0 );
	const unreadCountRef = useRef( 0 );

	const apply = useCallback( ( response ) => {
		const next = Array.isArray( response?.notifications )
			? response.notifications
			: [];
		setNotifications( next );
		setHasResolved( true );
		setError( null );
	}, [] );

	const request = useCallback(
		async ( options ) => {
			const requestId = latestRequest.current + 1;
			latestRequest.current = requestId;
			try {
				const response = await apiFetch( options );
				if ( requestId === latestRequest.current ) {
					apply( response );
				}
				return true;
			} catch ( nextError ) {
				if ( requestId === latestRequest.current ) {
					setError( nextError );
					setHasResolved( true );
				}
				return false;
			}
		},
		[ apply ]
	);

	const refresh = useCallback( () => request( { path: PATH } ), [ request ] );

	useEffect( () => {
		void refresh();
	}, [ refresh ] );

	// From the sidebar or the command palette alike.
	useEffect( () => {
		if ( isOpen ) {
			void refresh();
		}
	}, [ isOpen, refresh ] );

	// Puts back what the server has when a change didn't go through.
	const mutate = useCallback(
		async ( options ) => {
			if ( ! ( await request( options ) ) ) {
				await refresh();
			}
		},
		[ request, refresh ]
	);

	useEffect( () => {
		const hookName = HOOK_NAMESPACE;
		addAction( 'heartbeat.send', hookName, ( data ) => {
			data[ HEARTBEAT_KEY ] = true;
		} );
		addAction( 'heartbeat.tick', hookName, ( response ) => {
			const count = response?.[ HEARTBEAT_KEY ]?.unread_count;
			if (
				typeof count === 'number' &&
				count !== unreadCountRef.current
			) {
				void refresh();
			}
		} );
		return () => {
			removeAction( 'heartbeat.send', hookName );
			removeAction( 'heartbeat.tick', hookName );
		};
	}, [ refresh ] );

	const markRead = useCallback(
		( id ) => {
			setNotifications( ( current ) =>
				current.map( ( item ) =>
					item.id === id ? { ...item, read: true } : item
				)
			);
			return mutate( {
				path: `${ PATH }/${ id }/read`,
				method: 'POST',
			} );
		},
		[ mutate ]
	);

	const markAllRead = useCallback( () => {
		setNotifications( ( current ) =>
			current.map( ( item ) => ( { ...item, read: true } ) )
		);
		return mutate( { path: `${ PATH }/read-all`, method: 'POST' } );
	}, [ mutate ] );

	// Counted from the list, so marking one read updates the count at once.
	const unreadCount = useMemo(
		() => notifications.filter( ( item ) => ! item.read ).length,
		[ notifications ]
	);

	// The heartbeat compares the server's count with the one on screen, so
	// any drift, such as a change that failed offline, refetches the list.
	useEffect( () => {
		unreadCountRef.current = unreadCount;
	}, [ unreadCount ] );

	const value = useMemo(
		() => ( {
			notifications,
			unreadCount,
			hasResolved,
			error,
			isOpen,
			setIsOpen,
			markRead,
			markAllRead,
		} ),
		[
			notifications,
			unreadCount,
			hasResolved,
			error,
			isOpen,
			markRead,
			markAllRead,
		]
	);

	return (
		<NotificationsContext.Provider value={ value }>
			{ children }
		</NotificationsContext.Provider>
	);
}

export function useNotifications() {
	const value = useContext( NotificationsContext );
	if ( ! value ) {
		throw new Error(
			'useNotifications must be used inside NotificationsProvider'
		);
	}
	return value;
}
