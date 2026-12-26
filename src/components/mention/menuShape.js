// The `@` menu's box. Core's popover is kept as tall as the menu can get, and
// see-through, so it always measures the same and picks a side of the caret
// once. The menu inside is as tall as its options and sits against the edge
// by the caret, so only the far edge moves as results come and go.
//
// Core doesn't say which side it picked, so it's read from where the popover
// is next to the caret. Core also doesn't scroll the menu to the option picked
// with the arrow keys, or keep the menu inside a phone's screen when it fits on
// neither side of the caret, so that's done here too.

export const MENU_SIDE_ATTRIBUTE = 'data-cortext-side';

const WINDOW_GAP = 8;

const watchedMenus = new WeakSet();

// The caret's top in the window of `ownerDocument`, following the focus into
// the editor's iframe.
function caretTop( ownerDocument ) {
	let offset = 0;
	let view = ownerDocument.defaultView;
	let active = ownerDocument.activeElement;
	while ( active?.tagName === 'IFRAME' ) {
		offset += active.getBoundingClientRect().top;
		view = active.contentWindow;
		active = view.document.activeElement;
	}
	const selection = view.getSelection();
	if ( ! selection?.rangeCount ) {
		return null;
	}
	return offset + selection.getRangeAt( 0 ).getBoundingClientRect().top;
}

// Set up once per menu, by whichever of its options mounts first.
export function watchMentionMenu( node ) {
	const popover = node?.closest( '.components-popover' );
	if ( ! popover || watchedMenus.has( popover ) ) {
		return;
	}
	watchedMenus.add( popover );

	// How far the menu is moved sideways to fit in the window.
	let shift = 0;

	const placeMenu = () => {
		const top = caretTop( popover.ownerDocument );
		if ( top === null ) {
			return;
		}
		const box = popover.getBoundingClientRect();
		const side = box.top + box.height / 2 < top ? 'top' : 'bottom';
		if ( popover.getAttribute( MENU_SIDE_ATTRIBUTE ) !== side ) {
			popover.setAttribute( MENU_SIDE_ATTRIBUTE, side );
		}
		const { clientWidth } = popover.ownerDocument.documentElement;
		const left = box.left - shift;
		const lastLeft = clientWidth - box.width - WINDOW_GAP;
		const nextShift = Math.round(
			Math.max( WINDOW_GAP, Math.min( left, lastLeft ) ) - left
		);
		if ( nextShift !== shift ) {
			shift = nextShift;
			popover.style.translate = `${ shift }px`;
		}
	};

	// Core moves the popover through its inline style. Mutation callbacks run
	// before the next paint, so the menu is never drawn on the wrong edge.
	new popover.ownerDocument.defaultView.MutationObserver( ( records ) => {
		if (
			records.some(
				( record ) => record.attributeName === 'aria-selected'
			)
		) {
			popover
				.querySelector( '[aria-selected="true"]' )
				?.scrollIntoView( { block: 'nearest' } );
		}
		placeMenu();
	} ).observe( popover, {
		subtree: true,
		attributes: true,
		attributeFilter: [ 'style', 'aria-selected' ],
	} );
	placeMenu();
}
