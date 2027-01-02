// The app answers clicks while it grows, but it moves under the pointer. A
// press on a button counts even when the button has moved on by the release,
// and the second click of a double one on the preview's own buttons, which would
// land on the app, doesn't.
export default function catchClicks() {
	let pressed;
	let isHandled = false;
	const swallow = ( event ) => {
		event.preventDefault();
		event.stopPropagation();
	};
	const onMouseDown = ( event ) => {
		isHandled = false;
		pressed = null;
		if ( event.detail > 1 ) {
			swallow( event );
			return;
		}
		pressed = event.target.closest?.( 'button, a, [role="button"]' );
	};
	// A release over the document's frame sends no click, so this can't wait
	// for one.
	const onMouseUp = ( event ) => {
		if ( pressed?.isConnected && ! pressed.contains( event.target ) ) {
			pressed.click();
			isHandled = true;
		}
		pressed = null;
	};
	const onClick = ( event ) => {
		if ( isHandled || event.detail > 1 ) {
			swallow( event );
		}
	};
	const listeners = {
		mousedown: onMouseDown,
		mouseup: onMouseUp,
		click: onClick,
	};
	const documents = [
		document,
		document.querySelector( 'iframe[name="editor-canvas"]' )
			?.contentDocument,
	].filter( Boolean );
	const each = ( method ) =>
		documents.forEach( ( doc ) =>
			Object.entries( listeners ).forEach( ( [ type, listener ] ) =>
				doc[ method ]( type, listener, true )
			)
		);
	each( 'addEventListener' );
	return () => each( 'removeEventListener' );
}
