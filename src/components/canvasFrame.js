/**
 * The editor iframe of the canvas a node belongs to. The block tree beside the
 * canvas and anything laid over it share that canvas's body, so this finds
 * the right iframe even while another editor is kept alive in the background.
 *
 * @param {?Element} node An element inside the canvas body.
 * @return {?HTMLIFrameElement} The canvas iframe, if it's there.
 */
export function findCanvasFrame( node ) {
	return node
		?.closest( '.interface-interface-skeleton__body' )
		?.querySelector( 'iframe[name="editor-canvas"]' );
}
