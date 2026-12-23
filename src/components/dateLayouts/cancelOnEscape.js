// Lets Escape cancel the drag that starts with a `pointerdown` event, for
// drags that follow the pointer themselves. Escape does nothing else then:
// it would also reach the editor or the side panel.
//
// The canvas is a frame, and a drag that prevents the press's default doesn't
// move the focus into it, so the key may go to the page around it instead.
export default function cancelOnEscape( event, cancel ) {
	const docs = new Set( [ event.currentTarget.ownerDocument, document ] );
	const controller = new AbortController();
	const options = { capture: true, signal: controller.signal };
	const stop = () => controller.abort();
	const onKeyDown = ( key ) => {
		if ( key.key === 'Escape' ) {
			key.preventDefault();
			key.stopPropagation();
			stop();
			cancel();
		}
	};
	for ( const doc of docs ) {
		doc.addEventListener( 'keydown', onKeyDown, options );
		doc.addEventListener( 'pointerup', stop, options );
		doc.addEventListener( 'pointercancel', stop, options );
	}
}
