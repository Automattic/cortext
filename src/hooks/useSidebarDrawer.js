import { useCallback, useEffect, useRef, useState } from '@wordpress/element';

import useCloseWatcher from './useCloseWatcher';
import usePhoneScreen from './usePhoneScreen';

/**
 * On narrow screens, and on phones on their side, the sidebar is a drawer over
 * the document instead of a column beside it. It starts closed and isn't
 * remembered, so the saved collapsed state stays the desktop's.
 *
 * Opening moves focus to `focusRef`, inside the drawer. Closing gives it
 * back to what opened it, unless something else has taken it by then.
 * `close( { returnFocus: false } )` leaves it on `contentRef` instead, for a
 * document that is about to take it.
 *
 * @param {Object} contentRef Ref for what the drawer covers.
 * @return {Object} `isDrawer`, `isOpen`, `open`, `close`, `toggle` and `focusRef`.
 */
export default function useSidebarDrawer( contentRef ) {
	const isDrawer = usePhoneScreen();
	const [ isRequested, setIsRequested ] = useState( false );
	const isOpen = isDrawer && isRequested;
	const focusRef = useRef( null );
	const openerRef = useRef( null );
	const returnsFocusRef = useRef( true );

	const open = useCallback( () => setIsRequested( true ), [] );
	const close = useCallback( ( { returnFocus = true } = {} ) => {
		returnsFocusRef.current = returnFocus;
		setIsRequested( false );
	}, [] );
	const toggle = useCallback(
		() => setIsRequested( ( current ) => ! current ),
		[]
	);
	useCloseWatcher( isOpen, close );

	// A screen that grows past the breakpoint gets its column back, and
	// shouldn't find the drawer open when it shrinks again.
	useEffect( () => {
		if ( ! isDrawer ) {
			setIsRequested( false );
		}
	}, [ isDrawer ] );

	useEffect( () => {
		if ( ! isOpen ) {
			return undefined;
		}
		const { ownerDocument } = focusRef.current;
		openerRef.current = ownerDocument.activeElement;
		returnsFocusRef.current = true;
		focusRef.current.focus( { preventScroll: true } );
		return () => {
			const active = ownerDocument.activeElement;
			const isFocusLost =
				! active ||
				active === ownerDocument.body ||
				active.closest( '.cortext-sidebar' );
			const target = returnsFocusRef.current ? openerRef : contentRef;
			if ( isFocusLost && target.current?.isConnected ) {
				target.current.focus( { preventScroll: true } );
			}
		};
	}, [ contentRef, isOpen ] );

	return { isDrawer, isOpen, open, close, toggle, focusRef };
}
