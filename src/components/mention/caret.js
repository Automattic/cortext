// Gutenberg's rich text wraps each non editable format (a mention, a property
// reference, a footnote) in a `contenteditable="false"` span. When one is the
// last thing in the text and the editor sets the caret right after it, as it
// does after Backspace removes the space that follows, the caret lands inside
// that span, and nothing typed there reaches the text. Move it just after the
// span instead. WordPress/gutenberg#85554 fixes the cause; drop this once the
// editor ships it.

const NON_EDITABLE_WRAPPER = '[data-rich-text-bogus][contenteditable="false"]';
const ZWNBSP = '\ufeff';

/**
 * Moves a collapsed caret that sits inside a non editable wrapper to just
 * after the wrapper.
 *
 * @param {Document} ownerDocument Document holding the editable text.
 * @return {boolean} Whether the caret moved.
 */
export function moveCaretOutOfNonEditable( ownerDocument ) {
	const selection = ownerDocument.getSelection?.();
	if ( ! selection?.isCollapsed || ! selection.anchorNode ) {
		return false;
	}
	const anchor =
		selection.anchorNode.nodeType === selection.anchorNode.TEXT_NODE
			? selection.anchorNode.parentElement
			: selection.anchorNode;
	const wrapper = anchor?.closest?.( NON_EDITABLE_WRAPPER );
	if ( ! wrapper ) {
		return false;
	}
	const next = wrapper.nextSibling;
	if ( next && next.nodeType === next.TEXT_NODE ) {
		// After the padding rich text adds at the end of the field, where
		// the browser itself puts the caret on End.
		selection.collapse(
			next,
			next.textContent.startsWith( ZWNBSP ) ? 1 : 0
		);
	} else {
		const parent = wrapper.parentNode;
		selection.collapse(
			parent,
			Array.prototype.indexOf.call( parent.childNodes, wrapper ) + 1
		);
	}
	return true;
}

export function retainCaretOutsideNonEditable( ownerDocument ) {
	function moveCaret() {
		moveCaretOutOfNonEditable( ownerDocument );
	}

	ownerDocument.addEventListener( 'selectionchange', moveCaret );
	// `selectionchange` comes a moment after the caret moves, and a key
	// pressed before it would be lost.
	ownerDocument.addEventListener( 'keydown', moveCaret, true );
	return () => {
		ownerDocument.removeEventListener( 'selectionchange', moveCaret );
		ownerDocument.removeEventListener( 'keydown', moveCaret, true );
	};
}
