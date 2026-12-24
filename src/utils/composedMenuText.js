// Text that has one of the editor's menus open: the block menu (`/`), mentions
// (`@`), traits (`#`) or links (`[[`). The menus stop matching after 50
// characters.
const MENU_TEXT = /(?:^\s*\/|@|(?:^|\s)#|\[\[).{0,50}$/s;

function getTextBeforeCaret( canvasDocument ) {
	const { focusNode, focusOffset, isCollapsed } =
		canvasDocument.getSelection();
	const element =
		focusNode?.nodeType === focusNode?.TEXT_NODE
			? focusNode?.parentElement
			: focusNode;
	const field = element?.closest( '.block-editor-rich-text__editable' );
	if ( ! field || ! isCollapsed ) {
		return '';
	}
	const range = canvasDocument.createRange();
	range.setStart( field, 0 );
	range.setEnd( focusNode, focusOffset );
	return range.toString();
}

/**
 * Keeps the editor's `/`, `@` and `#` menus filtering while a word is being
 * composed.
 *
 * Android keyboards compose every word, and so do input methods on desktop.
 * WordPress's rich text doesn't read what is typed until the composition ends,
 * so its menus would keep the list they opened with until the word is
 * finished. While one of them can be open, this ends the composition for rich
 * text after each input and starts it again. The browser's own composition
 * goes on untouched.
 *
 * @param {Document} canvasDocument Document the blocks are in.
 * @return {Function} Stops following the document.
 */
export function readComposedMenuText( canvasDocument ) {
	const onInput = ( { isComposing, target } ) => {
		if (
			! isComposing ||
			! MENU_TEXT.test( getTextBeforeCaret( canvasDocument ) )
		) {
			return;
		}
		const { CompositionEvent } = canvasDocument.defaultView;
		for ( const type of [ 'compositionend', 'compositionstart' ] ) {
			target.dispatchEvent(
				new CompositionEvent( type, { bubbles: true } )
			);
		}
	};
	canvasDocument.addEventListener( 'input', onInput );
	return () => canvasDocument.removeEventListener( 'input', onInput );
}
