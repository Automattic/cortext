import { useEffect, useState } from '@wordpress/element';

import { Share } from './ShareButton';

const OPEN_SHARE_EVENT = 'cortext:open-share';

/**
 * Opens the Share panel of a document, from places that don't have the
 * button (the sidebar's and tables' menus, the command palette).
 *
 * @param {number} postId Document ID.
 */
export function openShare( postId ) {
	window.dispatchEvent(
		new window.CustomEvent( OPEN_SHARE_EVENT, { detail: { postId } } )
	);
}

const isShown = ( element ) =>
	element.isConnected && element.getClientRects().length > 0;

// The buttons of the open menus. The sidebar's have no `aria-haspopup`.
const OPEN_MENU_BUTTONS = [
	'[aria-haspopup="menu"][aria-expanded="true"]',
	'[aria-haspopup="true"][aria-expanded="true"]',
	'.cortext-sidebar__menu[aria-expanded="true"]',
].join();

// Tables are in the canvas, which is an iframe, but the panel isn't.
function getRect( element ) {
	const rect = element.getBoundingClientRect();
	const frame = element.ownerDocument.defaultView.frameElement;
	if ( ! frame ) {
		return rect;
	}
	const { x, y } = frame.getBoundingClientRect();
	return new window.DOMRect(
		x + rect.x,
		y + rect.y,
		rect.width,
		rect.height
	);
}

// Next to the button of the menu it was picked from, or else to Share. That
// button can go away while the panel is open, when its row loads again.
function findAnchor() {
	const canvas = document.querySelector( 'iframe[name="editor-canvas"]' );
	const button = [
		...document.querySelectorAll( OPEN_MENU_BUTTONS ),
		...( canvas?.contentDocument?.querySelectorAll( OPEN_MENU_BUTTONS ) ??
			[] ),
		...[ ...document.querySelectorAll( '.cortext-share' ) ].reverse(),
	].find( isShown );
	let rect = button
		? getRect( button )
		: new window.DOMRect( window.innerWidth / 2, 64, 0, 0 );
	return {
		ownerDocument: document,
		getBoundingClientRect() {
			if ( button && isShown( button ) ) {
				rect = getRect( button );
			}
			return rect;
		},
	};
}

/**
 * Renders the panel opened through `openShare()`. Mounted once, outside every
 * draggable surface.
 */
export default function ShareHost() {
	const [ shared, setShared ] = useState( null );

	useEffect( () => {
		const open = ( event ) => {
			const postId = Number( event.detail.postId );
			if ( postId > 0 ) {
				setShared( { postId, anchor: findAnchor() } );
			}
		};
		window.addEventListener( OPEN_SHARE_EVENT, open );
		return () => window.removeEventListener( OPEN_SHARE_EVENT, open );
	}, [] );

	if ( ! shared ) {
		return null;
	}
	return (
		<Share
			postId={ shared.postId }
			anchor={ shared.anchor }
			open
			onToggle={ () => setShared( null ) }
			renderToggle={ () => null }
		/>
	);
}
