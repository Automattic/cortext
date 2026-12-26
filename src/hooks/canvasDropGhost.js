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
// A block that makes room beside it does it slowly enough to follow.
const BESIDE_DURATION = 300;
const BESIDE_CLOSE_DURATION = 200;
// A block keeps its height while something is beside it, so the page stays
// still, unless it's shorter than this: then it grows to show what goes there.
const BESIDE_MIN_HEIGHT = { row: 160, gallery: 120 };
// How far the pointer can stray from the preview before it closes.
const BESIDE_SLACK = { x: 24, y: 8 };
const BESIDE_CLASS = `${ DROP_GHOST_CLASS }-beside`;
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
/* In a row each copy is one of its items. */
.${ DROP_GHOST_CLASS }.is-item {
	max-height: min(40vh, 320px);
}
.wp-block-gallery > .${ DROP_GHOST_CLASS }.is-item,
.${ BESIDE_CLASS } > .${ DROP_GHOST_CLASS }.is-item {
	max-height: none;
}
.${ DROP_GHOST_CLASS }.is-item.is-capped,
.${ BESIDE_CLASS } > .is-capped {
	outline-offset: -1.5px;
	overflow: clip;
	mask-image: linear-gradient(to bottom, #000 calc(100% - 32px), transparent);
}
.${ BESIDE_CLASS } {
	position: relative;
	z-index: 1;
	box-sizing: border-box;
	pointer-events: none;
}
.${ BESIDE_CLASS }:not(.wp-block-gallery) {
	flex-wrap: nowrap;
	align-content: flex-start;
}
.${ BESIDE_CLASS } > * {
	float: none !important;
	margin: 0 !important;
}
.${ BESIDE_CLASS }.wp-block-gallery > figure.wp-block-image {
	height: 100%;
	min-height: 0;
}
.${ BESIDE_CLASS }.wp-block-gallery > figure.wp-block-image img {
	min-height: 0;
	/* A resized image keeps its width in a gallery. */
	width: 100%;
	height: 100% !important;
	object-fit: cover;
}
.${ DROP_GHOST_CLASS }__placeholder {
	flex: 1 1 0;
	min-height: 0;
	height: 100%;
	border-radius: 2px;
	background: color-mix(in srgb, var(--cortext-accent, #3858e9) 14%, transparent);
}
.${ BESIDE_CLASS }:not(.wp-block-gallery) > :has(> .${ DROP_GHOST_CLASS }__placeholder) {
	flex: 1 1 50%;
	min-height: ${ BESIDE_MIN_HEIGHT.gallery }px;
	align-self: stretch;
	display: flex;
}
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
	return freeImage( copy );
}

// A selected image sits in a box with the size it has now, which would keep it
// from taking the size of its new place.
function freeImage( copy ) {
	const box = copy.matches( '.wp-block-image' )
		? copy.querySelector( '.components-resizable-box__container' )
		: null;
	if ( box ) {
		const image = box.querySelector( 'img' );
		if ( image && copy.classList.contains( 'is-resized' ) ) {
			image.style.width = box.style.width;
		}
		box.replaceWith( ...( image ? [ image ] : [] ) );
	}
	return copy;
}

// Stands for a block that isn't in the document yet: an image, when there's one
// to show, or a tinted box.
function copyIncoming( doc, { name, url } ) {
	const isImage = name === 'core/image';
	const copy = doc.createElement( isImage ? 'figure' : 'div' );
	copy.className = isImage ? 'wp-block wp-block-image' : 'wp-block';
	const content = doc.createElement( url ? 'img' : 'div' );
	if ( url ) {
		content.src = url;
		content.alt = '';
	} else {
		content.className = `${ DROP_GHOST_CLASS }__placeholder`;
	}
	copy.append( content );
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

function isRow( layout ) {
	const { display, flexDirection } =
		layout.ownerDocument.defaultView.getComputedStyle( layout );
	return (
		/grid/.test( display ) ||
		( /flex/.test( display ) && ! /column/.test( flexDirection ) )
	);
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

const incomingKey = ( index ) => `incoming-${ index }`;

// Only a picture of where the blocks go: assistive technology reads the blocks
// themselves, once they're there.
function asPicture( element ) {
	element.setAttribute( 'aria-hidden', 'true' );
	element.inert = true;
	return element;
}

/**
 * The copy for one drag in one canvas.
 *
 * @param {Document} doc       The canvas document.
 * @param {string[]} clientIds The dragged blocks, in order.
 * @param {Object[]} incoming  Blocks that aren't in the document yet, by name
 *                             and, for an image, address.
 * @return {?Object} What the copy can do, or null when none of the blocks is
 *                   in the canvas.
 */
export function createDropGhost( doc, clientIds, incoming = [] ) {
	// By block, the copy of each.
	const copies = new Map(
		clientIds
			.map( ( id ) => [ id, copyBlock( doc, id ) ] )
			.filter( ( [ , copy ] ) => copy )
			.concat(
				incoming.map( ( block, index ) => [
					incomingKey( index ),
					copyIncoming( doc, block ),
				] )
			)
	);
	if ( ! copies.size ) {
		return null;
	}
	const { defaultView } = doc;
	const ghost = doc.createElement( 'div' );
	ghost.className = DROP_GHOST_CLASS;
	asPicture( ghost );
	const content = doc.createElement( 'div' );
	content.className = `${ DROP_GHOST_CLASS }__content`;
	const alignment = alignmentOf( [ ...copies.values() ] );
	if ( alignment ) {
		ghost.classList.add( alignment );
	}
	ghost.appendChild( content );
	const source = doc.getElementById( `block-${ clientIds[ 0 ] }` );
	const draggedKeys = [ ...copies.keys() ];

	// What's in the canvas now: the ghost with every copy in it, the copies
	// themselves, or the block they go beside and them.
	let shown = [];
	let beside = null;
	const takeOut = () => {
		shown.forEach( ( element ) => element.remove() );
		shown = [];
		beside = null;
	};
	// In the order the editor puts them, whichever way the text runs.
	const itemsBeside = ( { order, index, side } ) =>
		side === 'left'
			? [ ...draggedKeys, order[ index ] ]
			: [ order[ index ], ...draggedKeys ];
	const asItem = ( copy, isItem ) => {
		copy.classList.toggle( DROP_GHOST_CLASS, isItem );
		copy.classList.toggle( 'is-item', isItem );
		copy.classList.remove( 'is-capped' );
		copy.style.maxHeight = '';
		return asPicture( copy );
	};
	const markCapped = ( element, inner = element ) =>
		element.classList.toggle(
			'is-capped',
			inner.scrollHeight > inner.clientHeight + 1
		);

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
		`.block-editor-block-list__layout:not(.is-root-container):has(> :is(.${ DROP_GHOST_CLASS }, .${ BESIDE_CLASS })){min-height:${ heights.get(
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
	const hideBlocks = ( ids, parent, ...rules ) =>
		applyStyles(
			holdHeights( parent ),
			...ids.map( ( id ) => hideRule( doc, id ) ),
			...rules
		);

	const dragged = clientIds
		.map( ( id ) => `[data-block="${ id }"]` )
		.join( ',' );
	const slides = new Set();
	// What's still sliding would measure off its place.
	const settle = () => {
		slides.forEach( ( slide ) => slide?.cancel() );
		slides.clear();
	};
	// Where everything shows now, by block: the copy stands for the dragged
	// blocks while it's there, and they stand for it before that.
	const whereAll = () => {
		const places = new Map();
		const add = ( key, element ) => {
			const box = element.getBoundingClientRect();
			const { top, bottom, height } = box;
			// An image can be narrower than its block.
			const image =
				element.matches( '.wp-block-image' ) &&
				element.querySelector( 'img' )?.getBoundingClientRect();
			const { left, width } = image?.width ? image : box;
			// The editor's stand-in for a block dragged by itself has no box.
			if ( width ) {
				places.set( key, {
					element,
					left,
					top,
					bottom,
					width,
					height,
					spare: [
						left - box.left,
						box.width - width - left + box.left,
					],
				} );
			}
		};
		// What's inside a dragged block is hidden with it, and comes back with
		// it. So does a block with something beside it.
		const hidden = [
			dragged,
			beside && `[data-block="${ beside.clientId }"]`,
		]
			.filter( Boolean )
			.join( ',' );
		doc.querySelectorAll( '.is-root-container [data-block]' ).forEach(
			( element ) => {
				if (
					! shown.length ||
					! hidden ||
					! element.parentElement.closest( hidden )
				) {
					add( element.dataset.block, element );
				}
			}
		);
		if ( shown.length ) {
			copies.forEach( ( copy, id ) => add( id, copy ) );
		}
		if ( beside ) {
			add( beside.clientId, beside.copy );
		}
		if ( ghost.isConnected ) {
			add( ghost, ghost );
		} else if ( places.has( draggedKeys[ 0 ] ) ) {
			places.set( ghost, places.get( draggedKeys[ 0 ] ) );
		}
		return places;
	};
	const isResized = ( from, to ) => Math.abs( from.width - to.width ) >= 1;
	const isRightToLeft = ( element ) =>
		defaultView.getComputedStyle( element ).direction === 'rtl';

	// Items of a row that change width do it together, out of the flow, so each
	// one goes straight from its old box to the new one. The row keeps its
	// height meanwhile.
	const resizeItem = ( element, from, to, outer, timing ) => {
		const row = element.parentElement;
		const box = row.getBoundingClientRect();
		const isGallery = row.classList.contains( 'wp-block-gallery' );
		const frame = ( { left, top, width, height }, { x, y } ) => ( {
			position: 'absolute',
			left: `${ left - x - box.left - row.clientLeft }px`,
			top: `${ top - y - box.top - row.clientTop }px`,
			right: 'auto',
			bottom: 'auto',
			boxSizing: 'border-box',
			width: `${ width }px`,
			minWidth: '0px',
			maxWidth: 'none',
			margin: '0px',
			// A gallery crops its images. Elsewhere they keep their shape, and
			// text takes the lines it needs.
			...( isGallery ? { height: `${ height }px` } : {} ),
		} );
		return element.animate(
			[ frame( from, outer ), frame( to, { x: 0, y: 0 } ) ],
			timing
		);
	};
	const holdRow = ( row, timing ) => {
		const { height } = row.getBoundingClientRect();
		const isStatic =
			defaultView.getComputedStyle( row ).position === 'static';
		const frame = {
			minHeight: `${ height }px`,
			boxSizing: 'border-box',
			...( isStatic ? { position: 'relative' } : {} ),
		};
		return row.animate( [ frame, frame ], timing );
	};

	// Slides everything in view from where it showed to where it is now, so
	// nothing jumps, blinks or shows twice.
	const slideFrom = ( before, duration = DROP_RETURN_DURATION ) => {
		settle();
		const timing = { duration, easing: DROP_EASING };
		const isStacked = ghost.isConnected;
		const moves = new Map();
		const isInView = ( { top, bottom } ) =>
			bottom > 0 && top < defaultView.innerHeight;
		const places = whereAll();
		// What wasn't in the document opens from the edge it goes on.
		if ( beside ) {
			incoming.forEach( ( block, index ) => {
				const key = incomingKey( index );
				const to = places.get( key );
				if ( to && ! before.has( key ) ) {
					const isFirst = beside.items[ 0 ] !== beside.clientId;
					const isAtLeft =
						isFirst !== isRightToLeft( beside.element );
					before.set( key, {
						...to,
						left: isAtLeft ? to.left : to.left + to.width,
						width: 0,
					} );
				}
			} );
		}
		const rows = new Set();
		places.forEach( ( to, key ) => {
			const from = before.get( key );
			if (
				from &&
				isInRow( to.element ) &&
				( isResized( from, to ) ||
					( Math.abs( from.height - to.height ) >= 1 &&
						to.element.parentElement.matches(
							'.wp-block-gallery'
						) ) )
			) {
				rows.add( to.element.parentElement );
			}
		} );
		const held = new Set();
		places.forEach( ( place, key ) => {
			const { element } = place;
			const isDragged = copies.has( key );
			// The ghost moves as one, and hides the blocks meanwhile.
			if (
				( isDragged && isStacked ) ||
				( key === ghost && ! isStacked )
			) {
				return;
			}
			const row = element.parentElement;
			// A block inside another one that slides already moves with it.
			const outer = moves.get( row.closest( '[data-block]' ) ) ?? {
				x: 0,
				y: 0,
			};
			if ( outer.isLive ) {
				moves.set( element, outer );
				return;
			}
			const from = before.get( key );
			// What's dragged passes over the rest.
			const over =
				isDragged || key === ghost
					? { zIndex: 1, ...surfaceBehind( row ) }
					: {};
			if ( rows.has( row ) ) {
				if ( ! held.has( row ) ) {
					held.add( row );
					slides.add( holdRow( row, timing ) );
				}
				slides.add(
					resizeItem( element, from ?? place, place, outer, timing )
				);
				if ( isDragged ) {
					slides.add( element.animate( [ over, over ], timing ) );
				}
				moves.set( element, { x: 0, y: 0, isLive: true } );
				return;
			}
			if ( ! from ) {
				return;
			}
			let x = from.left - place.left;
			let y = from.top - place.top;
			// A block that gets wider uncovers the rest of it.
			const isWider = place.width - from.width >= 1;
			let clip = {};
			if ( isWider ) {
				const isImage = element.matches( '.wp-block-image' );
				const width = place.width - from.width;
				const height = Math.max( 0, place.height - from.height );
				let atLeft = isRightToLeft( element ) ? width : 0;
				if ( isImage ) {
					atLeft = width / 2;
				}
				const atTop = isImage ? height / 2 : 0;
				x -= atLeft;
				y -= atTop;
				clip = {
					clipPath: `inset(${ atTop }px ${
						width - atLeft + place.spare[ 1 ]
					}px ${ height - atTop }px ${
						atLeft + place.spare[ 0 ]
					}px)`,
				};
			}
			const by = { x: x - outer.x, y: y - outer.y };
			if (
				( ! isWider && Math.abs( by.x ) < 1 && Math.abs( by.y ) < 1 ) ||
				Math.abs( y ) > defaultView.innerHeight ||
				! ( isInView( from ) || isInView( place ) )
			) {
				moves.set( element, outer );
				return;
			}
			moves.set( element, { x, y, isLive: isWider } );
			slides.add(
				element.animate(
					[
						{
							transform: `translate(${ by.x }px, ${ by.y }px)`,
							...clip,
							...over,
						},
						{
							transform: 'none',
							...( isWider ? { clipPath: 'inset(0px)' } : {} ),
							...over,
						},
					],
					timing
				)
			);
		} );
	};
	const slide = ( change, duration ) => {
		if ( ! canAnimateDrop( defaultView ) ) {
			change();
			return;
		}
		const before = whereAll();
		settle();
		change();
		slideFrom( before, duration );
	};

	const rest = () => {
		takeOut();
		applyStyles( ...clientIds.map( ( id ) => restRule( doc, id ) ) );
	};

	return {
		/**
		 * Shows the blocks in their place, as they were before the drag.
		 */
		rest() {
			if ( shown.length ) {
				slide( rest, beside ? BESIDE_CLOSE_DURATION : undefined );
			} else {
				rest();
			}
		},

		/**
		 * Gives way to the blocks, about to move where the copy is.
		 *
		 * @param {?Object} spot The spot, for a drop beside a block: the
		 *                       editor puts new blocks there, in a new parent.
		 * @return {Function} Call it once they moved. A long block takes more
		 *                    room than its copy: this slides what's around it.
		 */
		land( spot ) {
			const before = whereAll();
			settle();
			rest();
			return () => {
				if ( ! canAnimateDrop( defaultView ) ) {
					return;
				}
				if ( spot ) {
					const isNew = ( { dataset } ) =>
						dataset.block && ! spot.order.includes( dataset.block );
					const parent = Array.from(
						layoutOf( doc, spot.rootClientId )?.children ?? []
					).find( isNew );
					const items = itemsBeside( spot );
					Array.from(
						( parent && layoutOf( doc, parent.dataset.block ) )
							?.children ?? []
					)
						.filter( isNew )
						.forEach( ( { dataset }, index ) => {
							const from = before.get( items[ index ] );
							if ( from ) {
								before.set( dataset.block, from );
							}
						} );
				}
				slideFrom( before, spot ? BESIDE_DURATION : undefined );
			};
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
			const isItem = isRow( layout );
			const change = () => {
				// The space the blocks leave above the view would pull
				// everything in it up.
				const left = shown[ 0 ] ?? source;
				const neighbour =
					doc.getElementById( `block-${ order[ index - 1 ] }` ) ??
					reference;
				const isAboveView =
					left?.getBoundingClientRect().bottom < 0 && neighbour;
				const top =
					isAboveView && neighbour.getBoundingClientRect().top;
				takeOut();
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
				copies.forEach( ( copy ) => asItem( copy, isItem ) );
				if ( isItem ) {
					shown = [ ...copies.values() ];
				} else {
					content.append( ...copies.values() );
					shown = [ ghost ];
				}
				shown.forEach( ( element ) =>
					layout.insertBefore( element, reference ?? null )
				);
				if ( isItem ) {
					shown.forEach( ( copy ) => markCapped( copy ) );
				} else {
					markCapped( ghost, content );
				}
				if ( isAboveView ) {
					defaultView.scrollBy( {
						top: neighbour.getBoundingClientRect().top - top,
						behavior: 'instant',
					} );
				}
			};
			slide( change, beside ? BESIDE_CLOSE_DURATION : undefined );
			return true;
		},

		/**
		 * Shows the row or gallery the drop makes: the block at `index` makes
		 * room beside it for the copies. All of it takes the height the block
		 * has, so what's under it stays still.
		 *
		 * @param {Object}   spot
		 * @param {string}   spot.rootClientId The parent, '' for the document.
		 * @param {number}   spot.index        The block's place in it.
		 * @param {string[]} spot.order        The parent's children, from the
		 *                                     store.
		 * @param {string}   spot.side         The side, 'left' or 'right'.
		 * @param {boolean}  spot.isGallery    Whether it makes a gallery.
		 * @param {?Object}  pointer           Where the pointer is.
		 * @return {boolean} Whether it's in the canvas.
		 */
		placeBeside( spot, pointer ) {
			const { rootClientId, index, order, isGallery } = spot;
			const layout = layoutOf( doc, rootClientId );
			const clientId = order[ index ];
			const block = doc.getElementById( `block-${ clientId }` );
			if ( ! layout || block?.parentNode !== layout ) {
				rest();
				return false;
			}
			slide( () => {
				takeOut();
				hideBlocks( clientIds, layout );
				const { left, width, height } = block.getBoundingClientRect();
				const { marginTop, marginBottom } =
					defaultView.getComputedStyle( block );

				const element = asPicture( doc.createElement( 'div' ) );
				element.className = [
					BESIDE_CLASS,
					'wp-block is-layout-flex',
					isGallery
						? 'wp-block-gallery has-nested-images columns-default is-cropped wp-block-gallery-is-layout-flex'
						: 'wp-block-group wp-block-group-is-layout-flex is-nowrap',
				].join( ' ' );
				// The theme's spacing rules can be important too.
				const setMargin = ( side, value ) =>
					element.style.setProperty(
						`margin-${ side }`,
						value,
						'important'
					);
				setMargin( 'top', marginTop );
				setMargin( 'bottom', marginBottom );
				const copy = freeImage( cloneBlockForGhost( block ) );
				copies.forEach( ( item ) => asItem( item, true ) );
				const items = itemsBeside( spot );
				element.append(
					...items.map( ( key ) => copies.get( key ) ?? copy )
				);
				block.after( element );
				shown = [ element ];
				beside = { clientId, copy, element, items, side: spot.side };

				const room = Math.max(
					height,
					Math.min(
						element.getBoundingClientRect().height,
						BESIDE_MIN_HEIGHT[ isGallery ? 'gallery' : 'row' ]
					)
				);
				element.style.height = `${ room }px`;
				if ( ! isGallery ) {
					Array.from( element.children ).forEach( ( item ) => {
						item.style.maxHeight = `${ room }px`;
						markCapped( item );
					} );
				}

				// The block itself hides under it, where it was, for the editor
				// to measure.
				const pin = ( x, y ) =>
					hideBlocks(
						clientIds,
						layout,
						`#block-${ clientId }{position:absolute!important;visibility:hidden!important;float:none!important;box-sizing:border-box!important;width:${ width }px!important;max-width:none!important;height:${ room }px!important;margin:0!important;transform:translate(${ x }px,${ y }px)!important}`
					);
				pin( 0, 0 );

				// Without the space the dragged blocks took above it, it would
				// slide from under the pointer.
				const { bottom } = element.getBoundingClientRect();
				if ( pointer && pointer.y > bottom - BESIDE_SLACK.y ) {
					setMargin(
						'top',
						`${
							parseFloat( marginTop ) +
							pointer.y -
							bottom +
							BESIDE_SLACK.y
						}px`
					);
				}

				const pinned = block.getBoundingClientRect();
				pin(
					left - pinned.left,
					element.getBoundingClientRect().top - pinned.top
				);
			}, BESIDE_DURATION );
			return true;
		},

		/**
		 * Whether the pointer is still over the side that opened. The editor
		 * only takes the last 30 pixels of a block for its side, so without
		 * this a small move would close it.
		 *
		 * @param {Object} pointer
		 * @param {number} pointer.x
		 * @param {number} pointer.y
		 * @return {boolean} Whether to keep it open.
		 */
		isOverBeside( { x, y } ) {
			if ( ! beside ) {
				return false;
			}
			const { left, width, top, bottom } =
				beside.element.getBoundingClientRect();
			const middle = left + width / 2;
			return (
				y > top - BESIDE_SLACK.y &&
				y < bottom + BESIDE_SLACK.y &&
				( beside.side === 'left'
					? x < middle + BESIDE_SLACK.x
					: x > middle - BESIDE_SLACK.x )
			);
		},

		/**
		 * Leaves the canvas as it was before the drag.
		 */
		remove() {
			takeOut();
			style.remove();
		},
	};
}
