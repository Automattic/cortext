// A copy of the blocks dragged in the tree, shown in the canvas where they
// will land, while the blocks themselves hide in their place. It's a picture
// only: nothing in the editor's data changes until the drop, so undo, saving
// and other people editing see a single move.

import {
	DROP_EASING,
	DROP_RETURN_DURATION,
	canAnimateDrop,
} from '../components/dropLanding';

export const DROP_GHOST_CLASS = 'cortext-drop-ghost';
const STYLE_ID = 'cortext-drop-ghost-styles';
// Media that would load again if copied: players, embeds and frames.
const MEDIA = 'iframe, video, audio, object, embed';
const STATE_CLASSES = [
	'is-selected',
	'is-highlighted',
	'is-dragging',
	'is-multi-selected',
];

const GHOST_CSS = `
.${ DROP_GHOST_CLASS } {
	position: relative;
	pointer-events: none;
	outline: 1.5px dashed color-mix(in srgb, var(--cortext-accent, #3858e9) 55%, transparent);
	outline-offset: 4px;
	border-radius: 4px;
}
.${ DROP_GHOST_CLASS }__content {
	max-height: min(40vh, 320px);
	overflow: clip;
}
.${ DROP_GHOST_CLASS }.is-capped .${ DROP_GHOST_CLASS }__content {
	mask-image: linear-gradient(to bottom, #000 calc(100% - 48px), transparent);
}
.${ DROP_GHOST_CLASS }__media {
	display: block;
	max-width: 100%;
	border-radius: 2px;
	background: color-mix(in srgb, currentColor 8%, transparent);
}
`;

/**
 * A copy of a block the editor won't take for one: no ids, nothing editable
 * or focusable, and players, embeds and frames as an empty box of the same
 * size. Those are never cloned, not even for a moment: a cloned video or
 * audio starts loading before it's on the page.
 *
 * @param {Element} element A block in the canvas.
 * @return {Element} The copy.
 */
export function cloneBlockForGhost( element ) {
	const doc = element.ownerDocument;
	const copyOf = ( node ) => {
		if ( node.nodeType === node.ELEMENT_NODE && node.matches( MEDIA ) ) {
			const { width, height } = node.getBoundingClientRect();
			const box = doc.createElement( 'span' );
			box.className = `${ DROP_GHOST_CLASS }__media`;
			box.style.width = `${ width }px`;
			box.style.height = `${ height }px`;
			return box;
		}
		const copy = node.cloneNode( false );
		if ( node.nodeType === node.ELEMENT_NODE ) {
			copy.removeAttribute( 'id' );
			copy.removeAttribute( 'data-block' );
			copy.removeAttribute( 'contenteditable' );
			copy.removeAttribute( 'tabindex' );
			// A copied radio button would join the original's group and
			// uncheck it.
			copy.removeAttribute( 'name' );
			copy.classList.remove( ...STATE_CLASSES );
		}
		node.childNodes.forEach( ( child ) =>
			copy.appendChild( copyOf( child ) )
		);
		return copy;
	};
	return copyOf( element );
}

// The element holding a block's children in the canvas. Blocks that render
// their children straight into their own wrapper (Columns, say) are it.
function layoutOf( doc, rootClientId ) {
	if ( ! rootClientId ) {
		return doc.querySelector( '.is-root-container' );
	}
	const block = doc.getElementById( `block-${ rootClientId }` );
	if ( ! block ) {
		return null;
	}
	return block.classList.contains( 'block-editor-block-list__layout' )
		? block
		: block.querySelector( '.block-editor-block-list__layout' );
}

/**
 * The copy for one drag in one canvas.
 *
 * @param {Document} doc       The canvas document.
 * @param {string[]} clientIds The dragged blocks, in order.
 * @return {?Object} `place( spot, order )`, `remove()` and the copy's
 *                   `element`, or null when none of the blocks is in the
 *                   canvas.
 */
export function createDropGhost( doc, clientIds ) {
	const elements = clientIds
		.map( ( id ) => doc.getElementById( `block-${ id }` ) )
		.filter( Boolean );
	if ( ! elements.length ) {
		return null;
	}
	const ghost = doc.createElement( 'div' );
	ghost.className = DROP_GHOST_CLASS;
	// Only a picture of where the blocks go: assistive technology reads the
	// blocks themselves, once they're there.
	ghost.setAttribute( 'aria-hidden', 'true' );
	ghost.inert = true;
	const content = doc.createElement( 'div' );
	content.className = `${ DROP_GHOST_CLASS }__content`;
	elements.forEach( ( element ) =>
		content.appendChild( cloneBlockForGhost( element ) )
	);
	ghost.appendChild( content );
	let placedKey = null;

	// A stylesheet survives the editor redrawing the blocks; a class or an
	// inline style on them wouldn't.
	const hideBlocks = () => {
		let style = doc.getElementById( STYLE_ID );
		if ( ! style ) {
			style = doc.createElement( 'style' );
			style.id = STYLE_ID;
			doc.head.appendChild( style );
		}
		style.textContent =
			GHOST_CSS +
			clientIds
				.map( ( id ) => `#block-${ id }{display:none!important}` )
				.join( '' );
	};

	// Takes the copy out and shows the blocks in their place again.
	const remove = () => {
		ghost.remove();
		doc.getElementById( STYLE_ID )?.remove();
		placedKey = null;
	};

	return {
		/**
		 * Puts the copy at `index` among `rootClientId`'s children, as the
		 * store orders them now.
		 *
		 * @param {Object}   spot
		 * @param {string}   spot.rootClientId The parent, '' for the document.
		 * @param {number}   spot.index        Where among its children.
		 * @param {string[]} order             The parent's children, from the
		 *                                     store.
		 * @return {boolean} Whether the copy is in the canvas.
		 */
		place( { rootClientId, index }, order ) {
			const key = `${ rootClientId }:${ index }`;
			if ( key === placedKey ) {
				return true;
			}
			const layout = layoutOf( doc, rootClientId );
			const nextId = order[ index ];
			const reference = nextId
				? doc.getElementById( `block-${ nextId }` )
				: layout?.querySelector( ':scope > .block-list-appender' );
			if (
				! layout ||
				( reference && reference.parentNode !== layout )
			) {
				remove();
				return false;
			}
			hideBlocks();
			layout.insertBefore( ghost, reference ?? null );
			placedKey = key;
			ghost.classList.toggle(
				'is-capped',
				content.scrollHeight > content.clientHeight
			);
			if ( canAnimateDrop( doc.defaultView ) ) {
				const { height } = ghost.getBoundingClientRect();
				ghost.animate(
					[
						{ height: '0px', opacity: 0 },
						{ height: `${ height }px`, opacity: 1 },
					],
					{ duration: DROP_RETURN_DURATION, easing: DROP_EASING }
				);
			}
			return true;
		},

		remove,

		element: ghost,
	};
}
