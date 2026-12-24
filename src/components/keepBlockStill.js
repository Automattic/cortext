// Keeps a press on a block's content from dragging the block, from a
// `pointerdown` event on that content. A selected block is draggable, so a
// press on anything that can't take the focus, like an empty day, would start
// dragging it whole. Focus, clicks and the block's drag handle stay as they
// are; outside the editor nothing changes.
export default function keepBlockStill( event ) {
	if ( ! event.currentTarget.closest( '[data-block]' ) ) {
		return;
	}
	const { ownerDocument } = event.currentTarget;
	const controller = new AbortController();
	const options = { capture: true, signal: controller.signal };
	// The block hears of its own drag before anything inside it could, so
	// the document stops it on the way down.
	ownerDocument.addEventListener(
		'dragstart',
		( drag ) => {
			drag.preventDefault();
			drag.stopPropagation();
		},
		options
	);
	// The next press too, in case this one's release never got here.
	for ( const type of [ 'pointerup', 'pointercancel', 'pointerdown' ] ) {
		ownerDocument.addEventListener(
			type,
			() => controller.abort(),
			options
		);
	}
}
