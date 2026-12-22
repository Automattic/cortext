// A copy of the dragged blocks, shown in the canvas where they will land, while
// the blocks themselves hide in their place. It's a picture only: nothing in
// the editor's data changes until the drop, so undo, saving and other people
// editing see a single move.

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
	'is-movable-multi-selected',
	'is-hovered',
];

// The browser's scroll anchoring would push a copy that lands at the top of the
// view out of it, so `place()` keeps the scroll position instead.
const GHOST_CSS = `
html {
	overflow-anchor: none;
}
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
/* As the editor does for blocks, unless they set their own. */
:where(.${ DROP_GHOST_CLASS }__content > *) {
	margin-block-end: 0;
}
.${ DROP_GHOST_CLASS }.is-capped .${ DROP_GHOST_CLASS }__content {
	mask-image: linear-gradient(to bottom, #000 calc(100% - 48px), transparent);
}
/* A selected image keeps its resize handles in the copy. */
.${ DROP_GHOST_CLASS } .components-resizable-box__handle,
/* The editor's own count of blocks, next to the preview it hides here. */
.block-editor-block-list__drag-count {
	display: none !important;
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
			// The editor frames blocks it can drag.
			copy.removeAttribute( 'draggable' );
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

// A block dragged by itself in the canvas floats under the pointer: the editor
// moves its id to an empty stand-in, right after it, that keeps its styles
// from before the drag. The first element with the block's `data-block` is the
// real one either way.
function copyBlock( doc, clientId ) {
	const element = doc.querySelector( `[data-block="${ clientId }"]` );
	if ( ! element ) {
		return null;
	}
	const copy = cloneBlockForGhost( element );
	const standIn = doc.getElementById( `block-${ clientId }` );
	if ( standIn && standIn !== element ) {
		copy.style.cssText = standIn.style.cssText;
		copy.style.display = '';
		delete copy.dataset.dragPile;
	}
	return copy;
}

function isInRow( element ) {
	const { display } = element.ownerDocument.defaultView.getComputedStyle(
		element.parentElement
	);
	return /flex|grid/.test( display );
}

// Takes a block out of sight without `display: none`, which would make it
// measure as a box at the top left of the window: the editor picks the drop
// target by the nearest block, and next to a very tall one that box can win.
// In a row it would still take up a gap, so there it goes entirely.
function hideRule( doc, clientId ) {
	const id = `#block-${ clientId }`;
	const element = doc.getElementById( `block-${ clientId }` );
	return (
		( element && isInRow( element )
			? `${ id }{display:none!important}`
			: `${ id }{display:block!important;visibility:hidden!important;height:0!important;min-height:0!important;margin-block:0!important;padding-block:0!important;border-block:0!important;overflow:hidden!important}` ) +
		`[data-block="${ clientId }"]:not(${ id }){display:none!important}`
	);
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

// Slides the blocks around the copy from where they were to where the change
// leaves them, instead of jumping there.
function slideBlocks( layouts, change ) {
	const blocks = new Set(
		layouts.flatMap( ( layout ) =>
			layout
				? Array.from(
						layout.querySelectorAll( ':scope > [data-block]' )
				  )
				: []
		)
	);
	const placeOf = ( element ) => {
		const { left, top } = element.getBoundingClientRect();
		return { left, top };
	};
	const before = new Map(
		Array.from( blocks, ( block ) => [ block, placeOf( block ) ] )
	);
	change();
	const moves = new Map();
	blocks.forEach( ( block ) => {
		const { left, top } = placeOf( block );
		moves.set( block, {
			x: before.get( block ).left - left,
			y: before.get( block ).top - top,
		} );
	} );
	moves.forEach( ( { x, y }, block ) => {
		// A block inside another one that slides already moves with it.
		const outer = moves.get(
			Array.from( blocks ).find(
				( other ) => other !== block && other.contains( block )
			)
		) ?? { x: 0, y: 0 };
		const by = { x: x - outer.x, y: y - outer.y };
		if ( Math.abs( by.x ) < 1 && Math.abs( by.y ) < 1 ) {
			return;
		}
		block.animate(
			[
				{ transform: `translate(${ by.x }px, ${ by.y }px)` },
				{ transform: 'none' },
			],
			{ duration: DROP_RETURN_DURATION, easing: DROP_EASING }
		);
	} );
}

/**
 * The copy for one drag in one canvas.
 *
 * @param {Document} doc       The canvas document.
 * @param {string[]} clientIds The dragged blocks, in order.
 * @return {?Object} `place( spot )`, `conceal()` and `remove()`, or null when
 *                   none of the blocks is in the canvas.
 */
export function createDropGhost( doc, clientIds ) {
	const copies = clientIds
		.map( ( id ) => copyBlock( doc, id ) )
		.filter( Boolean );
	if ( ! copies.length ) {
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
	content.append( ...copies );
	ghost.appendChild( content );
	// In a row the copy takes the share of the space its block had, so the
	// others keep their width.
	const source = doc.getElementById( `block-${ clientIds[ 0 ] }` );
	if ( source && isInRow( source ) ) {
		ghost.style.flex = doc.defaultView.getComputedStyle( source ).flex;
	}

	// The copy can take less room than what it hides: a very tall block, or an
	// empty line it replaces. If the document or the parent got shorter, the
	// pointer could end up outside it, which clears the target, which brings
	// the space back, over and over. So both keep the height they had when the
	// drag started.
	const heights = new Map(
		Array.from(
			doc.querySelectorAll( '.block-editor-block-list__layout' ),
			( layout ) => [
				layout,
				doc.defaultView.getComputedStyle( layout ).height,
			]
		)
	);
	const holdHeights = ( parent ) =>
		`.is-root-container{min-height:${ heights.get(
			layoutOf( doc, '' )
		) }!important}` +
		`.block-editor-block-list__layout:not(.is-root-container):has(> .${ DROP_GHOST_CLASS }){min-height:${ heights.get(
			parent
		) }!important}`;

	// A stylesheet survives the editor redrawing the blocks; a class or an
	// inline style on them wouldn't.
	const hideBlocks = ( ids, parent ) => {
		let style = doc.getElementById( STYLE_ID );
		if ( ! style ) {
			style = doc.createElement( 'style' );
			style.id = STYLE_ID;
			doc.head.appendChild( style );
		}
		style.textContent =
			GHOST_CSS +
			holdHeights( parent ) +
			ids.map( ( id ) => hideRule( doc, id ) ).join( '' );
	};

	// Takes the copy out and shows the blocks in their place again.
	const remove = () => {
		ghost.remove();
		doc.getElementById( STYLE_ID )?.remove();
	};

	return {
		/**
		 * Stops showing the copy, but leaves everything around it still.
		 */
		conceal() {
			ghost.style.visibility = 'hidden';
		},

		/**
		 * Puts the copy at `index` among `rootClientId`'s children, as the
		 * store orders them now.
		 *
		 * @param {Object}   spot
		 * @param {string}   spot.rootClientId       The parent, '' for the
		 *                                           document.
		 * @param {number}   spot.index              Where among its children.
		 * @param {string[]} spot.order              The parent's children,
		 *                                           from the store.
		 * @param {string}   [spot.replacedClientId] A block the drop replaces,
		 *                                           hidden meanwhile.
		 * @return {boolean} Whether the copy is in the canvas.
		 */
		place( { rootClientId, index, order, replacedClientId } ) {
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
			ghost.style.visibility = '';
			const change = () => {
				// The space the blocks leave above the view would pull
				// everything in it up.
				const left = ghost.isConnected ? ghost : source;
				const neighbour =
					doc.getElementById( `block-${ order[ index - 1 ] }` ) ??
					reference;
				const isAboveView =
					left?.getBoundingClientRect().bottom < 0 && neighbour;
				const top =
					isAboveView && neighbour.getBoundingClientRect().top;
				hideBlocks(
					[ ...clientIds, replacedClientId ].filter( Boolean ),
					layout
				);
				layout.insertBefore( ghost, reference ?? null );
				if ( isAboveView ) {
					doc.defaultView.scrollBy( {
						top: neighbour.getBoundingClientRect().top - top,
						behavior: 'instant',
					} );
				}
			};
			if ( canAnimateDrop( doc.defaultView ) ) {
				slideBlocks( [ ghost.parentNode, layout ], change );
				ghost.animate( [ { opacity: 0 }, { opacity: 1 } ], {
					duration: DROP_RETURN_DURATION,
					easing: DROP_EASING,
				} );
			} else {
				change();
			}
			ghost.classList.toggle(
				'is-capped',
				content.scrollHeight > content.clientHeight
			);
			return true;
		},

		remove,
	};
}
