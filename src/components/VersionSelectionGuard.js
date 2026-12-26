import { store as blockEditorStore } from '@wordpress/block-editor';
import { useRegistry } from '@wordpress/data';
import { useLayoutEffect, useRef } from '@wordpress/element';
import { isKeyboardEvent } from '@wordpress/keycodes';

// A block without the selection shows the outline of its focus, which after a
// click would look like one. The keyboard still needs it.
const STYLES = `
	.block-editor-block-list__layout .block-editor-block-list__block:focus:not(:focus-visible)::after {
		content: none;
	}
`;

/**
 * Keeps the blocks of a version from being selected, and with it their toolbar
 * from showing. Preview mode stops edits but still selects blocks. The canvas
 * isn't inert instead, so its text can still be read with a screen reader,
 * selected and copied.
 */
export default function VersionSelectionGuard() {
	const anchorRef = useRef();
	const registry = useRegistry();

	// As the store changes and not in an effect: the editor drops the text
	// selected across blocks as soon as it renders them selected.
	useLayoutEffect( () => {
		const { getSelectionStart } = registry.select( blockEditorStore );
		const { clearSelectedBlock } = registry.dispatch( blockEditorStore );
		const clear = () => {
			if ( getSelectionStart().clientId ) {
				clearSelectedBlock();
			}
		};
		clear();
		return registry.subscribe( clear, blockEditorStore );
	}, [ registry ] );

	// The editor also drops the text selected when a block takes focus, and
	// its "Select all" is for blocks. The browser's selects the text.
	useLayoutEffect( () => {
		const canvasWindow = anchorRef.current.ownerDocument.defaultView;
		const onFocusIn = ( event ) => {
			if ( event.target.matches?.( '[data-block]' ) ) {
				event.stopPropagation();
			}
		};
		const onKeyDown = ( event ) => {
			if ( isKeyboardEvent.primary( event, 'a' ) ) {
				event.stopPropagation();
			}
		};
		canvasWindow.addEventListener( 'focusin', onFocusIn, true );
		canvasWindow.addEventListener( 'keydown', onKeyDown, true );
		return () => {
			canvasWindow.removeEventListener( 'focusin', onFocusIn, true );
			canvasWindow.removeEventListener( 'keydown', onKeyDown, true );
		};
	}, [] );

	return <style ref={ anchorRef }>{ STYLES }</style>;
}
