import { useRefEffect } from '@wordpress/compose';

// The header blocks have controls of their own, which stay off.
const LOCKED_BLOCK =
	'.is-editing-disabled:not([data-type^="cortext/document-"])';

const TAB_STOP = [
	'a[href]',
	'summary',
	'button:not(:disabled)',
	'input:not(:disabled)',
	'[tabindex="0"]',
	'video[controls]',
	'audio[controls]',
]
	.map( ( selector ) => `${ selector }:not([tabindex="-1"])` )
	.join();

// The element Tab goes to from this one, or none past either end. What is
// folded or `inert` is skipped.
function nextStop( node, element, isBackwards ) {
	const stops = [ ...node.querySelectorAll( TAB_STOP ) ].filter(
		( stop ) =>
			stop === element ||
			( ! stop.closest( '[inert]' ) &&
				stop.checkVisibility?.( { visibilityProperty: true } ) !==
					false )
	);
	const index = stops.indexOf( element );
	return index < 0 ? undefined : stops[ index + ( isBackwards ? -1 : 1 ) ];
}

/**
 * Lets people read a synced document whose blocks are disabled: open what is
 * folded, follow links and select text, with the mouse or the keyboard.
 *
 * WordPress makes a disabled block `inert`, which blocks all of that and
 * hides it from screen readers. It's also all that keeps its text from being
 * edited, so here the text fields are locked one by one instead. Focus and
 * presses don't reach the block editor, which would select the block. See docs/tech-debt.md#td-gutenberg-disabled-inert.
 *
 * @param {boolean} isActive Whether the document is a live synced row.
 * @return {Function} Ref for the element around the block list.
 */
export default function useReadableContent( isActive ) {
	return useRefEffect(
		( node ) => {
			if ( ! isActive ) {
				return;
			}
			const { defaultView } = node.ownerDocument;

			const makeReadable = () => {
				node.querySelectorAll(
					`${ LOCKED_BLOCK }[contenteditable="true"], ${ LOCKED_BLOCK } [contenteditable="true"]`
				).forEach( ( field ) => {
					field.setAttribute( 'contenteditable', 'false' );
					field.setAttribute( 'aria-readonly', 'true' );
				} );
				node.querySelectorAll( `${ LOCKED_BLOCK }[inert]` ).forEach(
					( block ) => block.removeAttribute( 'inert' )
				);
				// A summary is a text field in the editor, named after how
				// to write in it. Here it's the control that opens it.
				node.querySelectorAll(
					`${ LOCKED_BLOCK } > summary > [role="textbox"]`
				).forEach( ( field ) => {
					field.removeAttribute( 'role' );
					field.removeAttribute( 'aria-label' );
					field.removeAttribute( 'aria-multiline' );
					field.removeAttribute( 'aria-readonly' );
				} );
			};
			const observer = new defaultView.MutationObserver( makeReadable );
			observer.observe( node, {
				attributeFilter: [ 'inert', 'role', 'contenteditable' ],
				childList: true,
				subtree: true,
			} );
			makeReadable();

			const keepFromEditor = ( event ) => {
				if ( event.target.closest?.( LOCKED_BLOCK ) ) {
					event.stopPropagation();
				}
			};
			// Enter and Space open a summary on their own; the block has
			// handlers for writing in it.
			const keepSummaryKeys = ( event ) => {
				if (
					[ 'Enter', ' ' ].includes( event.key ) &&
					event.target.closest?.( `${ LOCKED_BLOCK } summary` )
				) {
					event.stopPropagation();
				}
			};
			// Tab leaves the canvas from any block in the block editor. Here it
			// goes on to the next link or fold.
			const moveThroughContent = ( event ) => {
				if (
					event.key !== 'Tab' ||
					event.defaultPrevented ||
					event.altKey ||
					event.ctrlKey ||
					event.metaKey
				) {
					return;
				}
				const stop = nextStop( node, event.target, event.shiftKey );
				if (
					stop &&
					( event.target.closest( LOCKED_BLOCK ) ||
						stop.closest( LOCKED_BLOCK ) )
				) {
					event.preventDefault();
					event.stopPropagation();
					stop.focus();
				}
			};
			// A link would load inside the canvas. Mentions and link chips
			// have handled theirs by now.
			const openLink = ( event ) => {
				const link = event.target.closest?.( `${ LOCKED_BLOCK } a` );
				const href = link?.getAttribute( 'href' ) ?? '';
				if (
					event.defaultPrevented ||
					! /^https?:/i.test( href ) ||
					event.button !== 0
				) {
					return;
				}
				event.preventDefault();
				defaultView.open( href, '_blank', 'noopener,noreferrer' );
			};

			const listeners = [
				[ 'focusin', keepFromEditor ],
				[ 'mousedown', keepFromEditor ],
				[ 'keydown', keepSummaryKeys ],
				[ 'keyup', keepSummaryKeys ],
				[ 'click', openLink ],
			];
			listeners.forEach( ( [ type, listener ] ) =>
				node.addEventListener( type, listener, true )
			);
			// Not on the way down, so controls that use Tab come first.
			node.addEventListener( 'keydown', moveThroughContent );
			return () => {
				observer.disconnect();
				node.removeEventListener( 'keydown', moveThroughContent );
				listeners.forEach( ( [ type, listener ] ) =>
					node.removeEventListener( type, listener, true )
				);
			};
		},
		[ isActive ]
	);
}
