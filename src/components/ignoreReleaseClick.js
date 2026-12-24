// Keeps the release of a cancelled drag from opening what's under it: the
// browser still sends a click then. dnd-kit stops that click for a moment
// only, and the pointer may be held for longer. `target` is where the drag's
// `pointerdown` landed.
export default function ignoreReleaseClick( { target } ) {
	const doc = target.ownerDocument;
	const controller = new AbortController();
	const options = { capture: true, signal: controller.signal };
	doc.addEventListener(
		'click',
		( event ) => {
			// Zero from the keyboard.
			if ( event.detail ) {
				event.stopPropagation();
			}
		},
		options
	);
	doc.addEventListener( 'pointerdown', () => controller.abort(), options );
}
