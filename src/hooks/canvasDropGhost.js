// tech-debt.md#td-canvas-drop-copy: the editor only marks a drop with a line.
//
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
const LAYOUT_CLASS = /^(is-layout-constrained$|wp-container-)/;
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
	z-index: 1;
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
/* The copy itself takes the block's side of the text. */
.${ DROP_GHOST_CLASS }__content > :is(.alignleft, .alignright) {
	float: none !important;
	margin-inline: 0 !important;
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

// The alignment the copy needs for its blocks to be as wide as they are: the
// widest one, or a lone block's own.
function alignmentOf( blocks ) {
	const alignments = [ 'alignfull', 'alignwide' ];
	if ( blocks.length === 1 ) {
		alignments.push( 'alignleft', 'alignright' );
	}
	return alignments.find( ( name ) =>
		blocks.some( ( { classList } ) => classList.contains( name ) )
	);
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

// Keeps a dragged block as it was, in its place, until the copy takes over. The
// editor dims it as soon as the drag starts, or lifts it off the page when it's
// dragged by itself, and either would show as a flicker.
function restRule( doc, clientId ) {
	const block = `[data-block="${ clientId }"]`;
	return (
		`${ block }{opacity:1!important;visibility:visible!important}` +
		`${ block }:not(#block-${ clientId }){transform:none!important;transition:none!important;top:0!important;left:0!important;box-shadow:none!important}`
	);
}

function surfaceBehind( element ) {
	const { defaultView } = element.ownerDocument;
	for ( let node = element; node; node = node.parentElement ) {
		const { backgroundColor } = defaultView.getComputedStyle( node );
		if (
			backgroundColor &&
			backgroundColor !== 'transparent' &&
			! /^rgba\(.*, 0\)$/.test( backgroundColor )
		) {
			return { backgroundColor };
		}
	}
	return {};
}

/**
 * The copy for one drag in one canvas.
 *
 * @param {Document} doc       The canvas document.
 * @param {string[]} clientIds The dragged blocks, in order.
 * @return {?Object} What the copy can do, or null when none of the blocks is
 *                   in the canvas.
 */
export function createDropGhost( doc, clientIds ) {
	// By block, the copy of each.
	const copies = new Map(
		clientIds
			.map( ( id ) => [ id, copyBlock( doc, id ) ] )
			.filter( ( [ , copy ] ) => copy )
	);
	if ( ! copies.size ) {
		return null;
	}
	const { defaultView } = doc;
	const ghost = doc.createElement( 'div' );
	ghost.className = DROP_GHOST_CLASS;
	// Only a picture of where the blocks go: assistive technology reads the
	// blocks themselves, once they're there.
	ghost.setAttribute( 'aria-hidden', 'true' );
	ghost.inert = true;
	const content = doc.createElement( 'div' );
	content.className = `${ DROP_GHOST_CLASS }__content`;
	content.append( ...copies.values() );
	const alignment = alignmentOf( [ ...copies.values() ] );
	if ( alignment ) {
		ghost.classList.add( alignment );
	}
	ghost.appendChild( content );
	// In a row the copy takes the share of the space its block had, so the
	// others keep their width.
	const source = doc.getElementById( `block-${ clientIds[ 0 ] }` );
	if ( source && isInRow( source ) ) {
		ghost.style.flex = defaultView.getComputedStyle( source ).flex;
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
				defaultView.getComputedStyle( layout ).height,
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
	const style = doc.createElement( 'style' );
	const applyStyles = ( ...rules ) => {
		style.textContent = GHOST_CSS + rules.join( '' );
		if ( ! style.isConnected ) {
			doc.head.appendChild( style );
		}
	};
	const hideBlocks = ( ids, parent ) =>
		applyStyles(
			holdHeights( parent ),
			...ids.map( ( id ) => hideRule( doc, id ) )
		);

	const dragged = clientIds
		.map( ( id ) => `[data-block="${ id }"]` )
		.join( ',' );
	const slides = new Set();
	// Where everything shows now, by block: the copy stands for the dragged
	// blocks while it's there, and they stand for it before that.
	const whereAll = () => {
		const places = new Map();
		const add = ( key, element ) => {
			const { left, top, bottom, width } =
				element.getBoundingClientRect();
			// The editor's stand-in for a block dragged by itself has no box.
			if ( width ) {
				places.set( key, { element, left, top, bottom } );
			}
		};
		doc.querySelectorAll( '.is-root-container [data-block]' ).forEach(
			( element ) => {
				// What's inside a dragged block is hidden with it, and comes
				// back with it.
				if (
					! ghost.isConnected ||
					! element.parentElement.closest( dragged )
				) {
					add( element.dataset.block, element );
				}
			}
		);
		if ( ghost.isConnected ) {
			copies.forEach( ( copy, id ) => add( id, copy ) );
			add( ghost, ghost );
		} else if ( places.has( clientIds[ 0 ] ) ) {
			places.set( ghost, places.get( clientIds[ 0 ] ) );
		}
		return places;
	};
	// Slides everything in view from where it showed to where it is now, so
	// nothing jumps, blinks or shows twice.
	const slideFrom = ( before ) => {
		// What's still sliding would measure off its place.
		slides.forEach( ( slide ) => slide?.cancel() );
		slides.clear();
		const isCopyShown = ghost.isConnected;
		const moves = new Map();
		const isInView = ( { top, bottom } ) =>
			bottom > 0 && top < defaultView.innerHeight;
		whereAll().forEach( ( place, key ) => {
			const { element } = place;
			const from = before.get( key );
			const isDragged = copies.has( key );
			// The copy moves as one, and hides the blocks meanwhile.
			if ( ! from || ( isDragged && isCopyShown ) ) {
				return;
			}
			if ( key === ghost && ! isCopyShown ) {
				return;
			}
			// A block inside another one that slides already moves with it.
			const outer = moves.get(
				element.parentElement.closest( '[data-block]' )
			) ?? { x: 0, y: 0 };
			const x = from.left - place.left;
			const y = from.top - place.top;
			const by = { x: x - outer.x, y: y - outer.y };
			if (
				( Math.abs( by.x ) < 1 && Math.abs( by.y ) < 1 ) ||
				Math.abs( y ) > defaultView.innerHeight ||
				! ( isInView( from ) || isInView( place ) )
			) {
				moves.set( element, outer );
				return;
			}
			moves.set( element, { x, y } );
			// What's dragged passes over the rest.
			const over =
				isDragged || key === ghost
					? { zIndex: 1, ...surfaceBehind( element.parentElement ) }
					: {};
			slides.add(
				element.animate(
					[
						{
							transform: `translate(${ by.x }px, ${ by.y }px)`,
							...over,
						},
						{ transform: 'none', ...over },
					],
					{ duration: DROP_RETURN_DURATION, easing: DROP_EASING }
				)
			);
		} );
	};
	const slide = ( change ) => {
		if ( ! canAnimateDrop( defaultView ) ) {
			change();
			return;
		}
		const before = whereAll();
		change();
		slideFrom( before );
	};

	const rest = () => {
		ghost.remove();
		applyStyles( ...clientIds.map( ( id ) => restRule( doc, id ) ) );
	};

	return {
		/**
		 * Shows the blocks in their place, as they were before the drag.
		 */
		rest() {
			if ( ghost.isConnected ) {
				slide( rest );
			} else {
				rest();
			}
		},

		/**
		 * Gives way to the blocks, about to move where the copy is.
		 *
		 * @return {Function} Call it once they moved. A long block takes more
		 *                    room than its copy: this slides what's around it.
		 */
		land() {
			const before = whereAll();
			rest();
			return () => {
				if ( canAnimateDrop( defaultView ) ) {
					slideFrom( before );
				}
			};
		},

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
				rest();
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
				// The parent's own widths and spacing, for the blocks inside
				// the copy.
				content.className = [
					`${ DROP_GHOST_CLASS }__content`,
					...Array.from( layout.classList ).filter( ( name ) =>
						LAYOUT_CLASS.test( name )
					),
				].join( ' ' );
				layout.insertBefore( ghost, reference ?? null );
				if ( isAboveView ) {
					defaultView.scrollBy( {
						top: neighbour.getBoundingClientRect().top - top,
						behavior: 'instant',
					} );
				}
			};
			slide( change );
			ghost.classList.toggle(
				'is-capped',
				content.scrollHeight > content.clientHeight
			);
			return true;
		},

		/**
		 * Leaves the canvas as it was before the drag.
		 */
		remove() {
			ghost.remove();
			style.remove();
		},
	};
}
