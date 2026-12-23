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
// In place of the copy's spot while it's there but can't be seen.
const CONCEALED = '';

/**
 * Where the store says the drop goes, as a spot for the copy.
 *
 * @param {Object} select    The block editor store's selectors.
 * @param {number} bodyStart Index of the first block under the document's
 *                           header. A block dropped on the header goes there.
 * @return {?Object} The spot, or null when a copy can't show it: dropping on
 *                   a block's side puts both in a row, which the editor marks
 *                   with a line on that side.
 */
export function copySpot( select, bodyStart ) {
	const { rootClientId, index, operation } = select.getBlockInsertionPoint();
	if ( operation === 'group' ) {
		return null;
	}
	const order = select.getBlockOrder( rootClientId );
	return {
		rootClientId: rootClientId ?? '',
		index: rootClientId ? index : Math.max( index, bodyStart ),
		order,
		// An empty paragraph gives its place to the dropped blocks.
		replacedClientId: operation === 'replace' ? order[ index ] : undefined,
	};
}

/**
 * While blocks are dragged, in the canvas or in the block tree, shows a copy
 * of them in the canvas at the editor's own drop target, and hides the blocks
 * in their place. Files and blocks from the inserter keep the insertion line.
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

		const start = ( clientIds ) => {
			const frame = canvasRef.current?.querySelector(
				'iframe[name="editor-canvas"]'
			);
			const ghost =
				frame?.contentDocument &&
				createDropGhost( frame.contentDocument, clientIds );
			if ( ! ghost ) {
				return;
			}
			const { ownerDocument } = frame;
			const { defaultView } = ownerDocument;
			const canvasDocument = frame.contentDocument;
			const documents = [ ownerDocument, canvasDocument ];
			let request;
			let shownKey = null;
			let leftAt = null;

			const show = ( isShown ) =>
				ownerDocument.body.toggleAttribute(
					COPY_SHOWN_ATTRIBUTE,
					isShown
				);
			const rest = () => {
				shownKey = null;
				ghost.rest();
			};
			// The blocks give way to the copy in one frame, so they stay as
			// they were until there's a target, and the line never shows
			// before it.
			rest();
			show( true );

			const follow = () => {
				request = defaultView.requestAnimationFrame( follow );
				if ( ! select.isBlockInsertionPointVisible() ) {
					leftAt ??= Date.now();
					if (
						shownKey !== null &&
						Date.now() - leftAt > LEAVE_DELAY_MS
					) {
						rest();
						show( true );
					}
					return;
				}
				leftAt = null;
				const spot = copySpot(
					select,
					getBodyStartRef.current( select.getBlocks() )
				);
				// The copy keeps its space: closing it would move the blocks
				// under the pointer, back to a target that shows the copy.
				if ( ! spot ) {
					if ( shownKey ) {
						shownKey = CONCEALED;
						ghost.conceal();
					}
					show( false );
					return;
				}
				const key = `${ spot.rootClientId }:${ spot.index }:${ spot.replacedClientId }`;
				if ( key !== shownKey ) {
					shownKey = key;
					show( ghost.place( spot ) );
				}
			};

			const unfollow = () => {
				defaultView.cancelAnimationFrame( request );
				documents.forEach( ( doc ) => {
					doc.removeEventListener( 'dragend', stopDrag, true );
					doc.removeEventListener( 'drop', stopDrag, true );
				} );
				show( false );
			};
			stop = ( { isNow } = {} ) => {
				stop = null;
				unfollow();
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
				if ( type === 'drop' && shownKey !== null ) {
					startTyping();
					const slideRest = ghost.land();
					defaultView.requestAnimationFrame( () => {
						slideRest();
						stopTyping();
					} );
				} else {
					rest();
				}
				unfollow();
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
				return;
			}
			wasDragging = isDragging;
			if ( isDragging ) {
				start( clientIds );
			} else {
				stop?.();
			}
		}, blockEditorStore );

		return () => {
			unsubscribe();
			stop?.( { isNow: true } );
		};
	}, [ registry, canvasRef ] );
}
