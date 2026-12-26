import { store as blockEditorStore } from '@wordpress/block-editor';
import { useRegistry } from '@wordpress/data';
import { useEffect, useRef } from '@wordpress/element';

import { createDropGhost } from './canvasDropGhost';

// Marks the page while the copy shows, so the insertion line hides (see
// `_shell-root.scss`): it would point at the same spot.
const COPY_SHOWN_ATTRIBUTE = 'data-cortext-drop-copy';
// Crossing from one block's list into another's clears the drop target for a
// moment. Wait this long before taking the copy out, or the canvas would jump
// back and forth on every crossing.
const LEAVE_DELAY_MS = 300;
// How long the line shows on a block's side before the block makes room there.
// Longer than the 200ms the editor can take to notice the pointer moved, so its
// target is up to date by then.
const OPEN_DELAY_MS = 250;
const IMAGE = 'core/image';

/**
 * Where the store says the drop goes, as a spot for the copy.
 *
 * @param {Object} select    The block editor store's selectors.
 * @param {number} bodyStart Index of the first block under the document's
 *                           header. A block dropped on the header goes there.
 * @return {Object} The spot. With a `side` when it's beside the block at
 *                  `index`.
 */
export function copySpot( select, bodyStart ) {
	const { rootClientId, index, operation, nearestSide } =
		select.getBlockInsertionPoint();
	const order = select.getBlockOrder( rootClientId );
	const spot = { rootClientId: rootClientId ?? '', index, order };
	if ( operation === 'group' ) {
		return { ...spot, side: nearestSide };
	}
	return {
		...spot,
		index: rootClientId ? index : Math.max( index, bodyStart ),
		// An empty paragraph gives its place to the dropped blocks.
		replacedClientId: operation === 'replace' ? order[ index ] : undefined,
	};
}

/**
 * Whether a block can make room beside it for what's dragged.
 *
 * @param {Object}   select    The block editor store's selectors.
 * @param {Object}   spot      From `copySpot`.
 * @param {string[]} clientIds The dragged blocks.
 * @param {number}   bodyStart Index of the first block under the header.
 * @return {boolean} False for the document's header, for one of the dragged
 *                   blocks and for a block that holds them.
 */
export function canOpenBeside( select, spot, clientIds, bodyStart ) {
	const clientId = spot.order[ spot.index ];
	return (
		Boolean( clientId ) &&
		( Boolean( spot.rootClientId ) || spot.index >= bodyStart ) &&
		! clientIds.some(
			( id ) =>
				id === clientId ||
				select.getBlockParents( id ).includes( clientId )
		)
	);
}

/**
 * What a drag from outside the document brings, as far as the browser tells
 * before the drop.
 *
 * @param {DataTransfer} transfer
 * @return {?Object[]} The blocks by name, or null when there's no telling.
 */
export function incomingBlocks( { types, items } ) {
	const names = Array.from( types )
		.filter( ( type ) => type.startsWith( 'wp-block:' ) )
		.map( ( type ) => ( { name: type.slice( 'wp-block:'.length ) } ) );
	if ( names.length ) {
		return names;
	}
	if ( ! types.includes( 'Files' ) ) {
		return null;
	}
	const files = Array.from( items ).filter( ( { kind } ) => kind === 'file' );
	// Several images make a gallery of their own. Some browsers don't tell what
	// the files are, and an image is the likeliest.
	const isImage =
		files.length < 2 &&
		files.every( ( { type } ) => ! type || type.startsWith( 'image/' ) );
	return [ { name: isImage ? IMAGE : 'core/file' } ];
}

// The blocks dragged from the inserter or its media tab.
function insertedBlocks( transfer ) {
	try {
		const { type, blocks } = JSON.parse( transfer.getData( 'wp-blocks' ) );
		return type === 'inserter'
			? blocks.map( ( { name, attributes } ) => ( {
					name,
					url: name === IMAGE ? attributes.url : undefined,
			  } ) )
			: null;
	} catch {
		return null;
	}
}

/**
 * While blocks are dragged, in the canvas or in the block tree, shows a copy
 * of them in the canvas at the editor's own drop target, and hides the blocks
 * in their place. Beside a block, that block makes room for them. Files and
 * blocks from the inserter only show there, and keep the insertion line
 * anywhere else.
 *
 * @param {Object}   canvasRef    Ref to the element that holds the canvas
 *                                iframe.
 * @param {Function} getBodyStart Given the document's blocks, the index of the
 *                                first one under its header.
 */
export default function useBlockDropCopy( canvasRef, getBodyStart ) {
	const registry = useRegistry();
	const getBodyStartRef = useRef();
	getBodyStartRef.current = getBodyStart;

	useEffect( () => {
		const select = registry.select( blockEditorStore );
		const { startTyping, stopTyping } =
			registry.dispatch( blockEditorStore );
		let wasDragging = false;
		let stop = null;

		// The blocks a drag from the inserter carries, which only its start
		// tells.
		let inserted = null;

		// Without blocks, the drag comes from outside the document.
		const start = ( clientIds ) => {
			const frame = canvasRef.current?.querySelector(
				'iframe[name="editor-canvas"]'
			);
			const canvasDocument = frame?.contentDocument;
			const isIncoming = ! clientIds.length;
			let ghost =
				canvasDocument && ! isIncoming
					? createDropGhost( canvasDocument, clientIds )
					: null;
			if ( ! canvasDocument || ( ! isIncoming && ! ghost ) ) {
				return;
			}
			const { ownerDocument } = frame;
			const { defaultView } = ownerDocument;
			const documents = [ ownerDocument, canvasDocument ];
			let incoming = inserted;
			let pointer = null;
			let request;
			let shownKey = null;
			let isShownBeside = false;
			let leftAt = null;
			let waiting = null;

			// While the copy shows, or before there's anywhere to show it.
			const hideLine = ( isHidden ) =>
				ownerDocument.body.toggleAttribute(
					COPY_SHOWN_ATTRIBUTE,
					isHidden
				);
			const rest = () => {
				shownKey = null;
				isShownBeside = false;
				ghost?.rest();
			};
			// The blocks give way to the copy in one frame, so they stay as
			// they were until there's a target, and the line never shows
			// before it.
			rest();
			hideLine( ! isIncoming );

			const bodyStart = () =>
				getBodyStartRef.current( select.getBlocks() );
			const canOpen = ( spot ) =>
				canOpenBeside( select, spot, clientIds, bodyStart() );

			const openBeside = ( spot, key ) => {
				ghost ??= createDropGhost( canvasDocument, [], incoming );
				const names = [
					select.getBlockName( spot.order[ spot.index ] ),
					...( isIncoming
						? incoming.map( ( { name } ) => name )
						: clientIds.map( select.getBlockName ) ),
				];
				const isGallery =
					names.every( ( name ) => name === IMAGE ) &&
					select.canInsertBlockType(
						'core/gallery',
						spot.rootClientId
					);
				shownKey = key;
				isShownBeside = ghost.placeBeside(
					{ ...spot, isGallery },
					pointer
				);
				hideLine( isShownBeside );
			};

			const follow = () => {
				request = defaultView.requestAnimationFrame( follow );
				if ( ! select.isBlockInsertionPointVisible() ) {
					waiting = null;
					leftAt ??= Date.now();
					if ( Date.now() - leftAt > LEAVE_DELAY_MS ) {
						if ( shownKey !== null ) {
							rest();
							hideLine( ! isIncoming );
						}
						if ( isIncoming ) {
							stop();
						}
					}
					return;
				}
				leftAt = null;
				const spot = copySpot( select, bodyStart() );
				const { rootClientId, index, side, replacedClientId } = spot;
				const key = `${ rootClientId }:${ index }:${
					side ?? replacedClientId
				}`;
				if ( key === shownKey ) {
					waiting = null;
					hideLine( true );
					return;
				}
				// Nothing moves while only the line shows: the blocks would
				// slide from under the pointer, to another target.
				if ( side ) {
					const isOpenable =
						( ! isIncoming || incoming ) && canOpen( spot );
					// A block dropped on its own side stays where it is.
					hideLine( clientIds[ 0 ] === spot.order[ index ] );
					if ( waiting?.key !== key ) {
						waiting = { key, since: Date.now() };
					} else if (
						isOpenable &&
						Date.now() - waiting.since > OPEN_DELAY_MS
					) {
						waiting = null;
						openBeside( spot, key );
					}
					return;
				}
				waiting = null;
				if ( isIncoming ) {
					if ( shownKey !== null ) {
						rest();
					}
					hideLine( false );
					return;
				}
				shownKey = key;
				isShownBeside = false;
				hideLine( ghost.place( spot ) );
			};

			// Before the editor's own handler, which leaves alone a dragover
			// that's already taken care of. Its target stays the side that's
			// open, and so does the drop.
			const hold = ( event ) => {
				pointer = { x: event.clientX, y: event.clientY };
				if ( isIncoming ) {
					incoming ??= incomingBlocks( event.dataTransfer );
				}
				if ( isShownBeside && ghost.isOverBeside( pointer ) ) {
					event.preventDefault();
				}
			};
			// Making room moves the block from under the pointer, which the
			// editor takes for leaving, and clears its target. Leaving the
			// canvas has no `relatedTarget`.
			const holdLeave = ( event ) => {
				if (
					event.relatedTarget &&
					pointer &&
					isShownBeside &&
					ghost.isOverBeside( pointer )
				) {
					event.stopPropagation();
				}
			};
			canvasDocument.addEventListener( 'dragover', hold, true );
			canvasDocument.addEventListener( 'dragleave', holdLeave, true );

			const unfollow = () => {
				defaultView.cancelAnimationFrame( request );
				documents.forEach( ( doc ) => {
					doc.removeEventListener( 'dragend', stopDrag, true );
					doc.removeEventListener( 'drop', stopDrag, true );
				} );
				canvasDocument.removeEventListener( 'dragover', hold, true );
				canvasDocument.removeEventListener(
					'dragleave',
					holdLeave,
					true
				);
				hideLine( false );
			};
			stop = ( { isNow } = {} ) => {
				stop = null;
				unfollow();
				if ( ! ghost ) {
					return;
				}
				if ( isNow ) {
					ghost.remove();
					return;
				}
				// The editor still has to redraw the blocks without the look
				// of a drag.
				defaultView.requestAnimationFrame( ghost.remove );
			};
			// In the capture phase, before the editor's own drop handler moves
			// anything, so it redraws a canvas without the copy in it.
			const stopDrag = ( { type, target } ) => {
				// The blocks already made room for the copy. The editor slides
				// them again after a move, unless the user is typing.
				const spot = select.isBlockInsertionPointVisible()
					? copySpot( select, bodyStart() )
					: null;
				const besideSpot = spot?.side && canOpen( spot ) ? spot : null;
				if (
					type === 'drop' &&
					ghost &&
					( shownKey !== null || besideSpot )
				) {
					startTyping();
					const slideRest = ghost.land( besideSpot );
					defaultView.requestAnimationFrame( () => {
						slideRest();
						stopTyping();
					} );
				} else {
					rest();
				}
				unfollow();
				if ( isIncoming ) {
					stop?.();
				}
				// tech-debt.md#td-canvas-drop-copy: a drag from the toolbar or
				// the block tree ends outside the iframe, so the canvas never
				// hears that it was cancelled and would show its line again.
				if (
					type === 'dragend' &&
					target.ownerDocument !== canvasDocument
				) {
					canvasDocument.dispatchEvent( new Event( 'dragend' ) );
				}
			};
			documents.forEach( ( doc ) => {
				doc.addEventListener( 'dragend', stopDrag, true );
				doc.addEventListener( 'drop', stopDrag, true );
			} );
			request = defaultView.requestAnimationFrame( follow );
		};

		const unsubscribe = registry.subscribe( () => {
			const clientIds = select.getDraggedBlockClientIds();
			const isDragging = clientIds.length > 0;
			if ( isDragging === wasDragging ) {
				if (
					! isDragging &&
					! stop &&
					select.isBlockInsertionPointVisible() &&
					select.getBlockInsertionPoint().operation === 'group'
				) {
					start( [] );
				}
				return;
			}
			wasDragging = isDragging;
			if ( isDragging ) {
				stop?.();
				start( clientIds );
			} else {
				stop?.();
			}
		}, blockEditorStore );

		const { ownerDocument: page } = canvasRef.current ?? {};
		const readInserted = ( { dataTransfer } ) => {
			inserted = insertedBlocks( dataTransfer );
		};
		const forgetInserted = () => {
			inserted = null;
		};
		page?.addEventListener( 'dragstart', readInserted );
		page?.addEventListener( 'dragend', forgetInserted );

		return () => {
			page?.removeEventListener( 'dragstart', readInserted );
			page?.removeEventListener( 'dragend', forgetInserted );
			unsubscribe();
			stop?.( { isNow: true } );
		};
	}, [ registry, canvasRef ] );
}
