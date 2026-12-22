import { store as blockEditorStore } from '@wordpress/block-editor';
import { useReducedMotion, useRefEffect } from '@wordpress/compose';
import { useDispatch, useRegistry } from '@wordpress/data';

import { findCanvasFrame } from '../components/canvasFrame';
import { createDropGhost } from './canvasDropGhost';

// tech-debt.md#td-list-view-drop-preview: the block tree keeps its drop
// target to itself, so this reads the preview row it paints for the drop
// instead. Remove once List View shows the target on the canvas itself.
const PREVIEW_ROW =
	'.block-editor-list-view-drop-indicator--preview .block-editor-list-view-leaf';
// The dragged block keeps its (invisible) row in the tree; like List View,
// leave it out when reading the spot.
const TREE_ROW = '.block-editor-list-view-leaf[data-block]:not(.is-dragging)';
const SCROLL_PAUSE_MS = 400;

function rowLevel( row ) {
	return parseInt( row.getAttribute( 'aria-level' ), 10 ) || 0;
}

function middleOf( element ) {
	const { top, height } = element.getBoundingClientRect();
	return top + height / 2;
}

/**
 * Where a drag in the block tree would drop, read from the preview row that
 * List View paints in the gap. The preview carries its nesting level but not
 * the target block, so the target is the tree around it: the parent is the
 * nearest row above one level up, and the block before it the nearest row
 * above on the same level.
 *
 * @param {Element}  tree    The block tree.
 * @param {?Element} preview The preview row, if List View shows one.
 * @return {?{rootClientId: string, previousClientId: ?string, nextClientId: ?string, aboveClientId: ?string, isParentCollapsed: boolean}}
 *         The drop spot, with the blocks around it, the row right above the
 *         preview and whether the parent is collapsed in the tree; null when
 *         there's no preview or it can't be placed.
 */
export function readTreeDropTarget( tree, preview ) {
	const level = preview ? rowLevel( preview ) : 0;
	if ( ! level ) {
		return null;
	}

	const line = middleOf( preview );
	const rows = Array.from( tree.querySelectorAll( TREE_ROW ) );
	const rowsAbove = rows
		.filter( ( row ) => middleOf( row ) < line )
		.reverse();
	const aboveClientId = rowsAbove[ 0 ]?.dataset.block ?? null;

	// The block right after the gap, in the same list. A first block lands
	// before it, which matters when the tree leaves earlier blocks out (the
	// document header, for one).
	let nextClientId = null;
	for ( const row of rows.filter( ( item ) => middleOf( item ) > line ) ) {
		const rowLevelValue = rowLevel( row );
		if ( rowLevelValue === level ) {
			nextClientId = row.dataset.block;
		}
		if ( rowLevelValue <= level ) {
			break;
		}
	}

	let previousClientId = null;
	for ( const row of rowsAbove ) {
		const rowLevelValue = rowLevel( row );
		if ( rowLevelValue === level && ! previousClientId ) {
			previousClientId = row.dataset.block;
		} else if ( rowLevelValue < level ) {
			// Only a row one level up can be the parent; anything shallower
			// means the preview doesn't match the tree.
			return rowLevelValue === level - 1
				? {
						rootClientId: row.dataset.block,
						previousClientId,
						nextClientId,
						aboveClientId,
						isParentCollapsed: row.dataset.expanded !== 'true',
				  }
				: null;
		}
	}
	return level === 1
		? {
				rootClientId: '',
				previousClientId,
				nextClientId,
				aboveClientId,
				isParentCollapsed: false,
		  }
		: null;
}

/**
 * Checks a drop spot read from the tree against the block editor store and
 * turns it into an insertion index, plus the block edge the line sits on.
 *
 * List View only renders the rows in view, so the tree around the preview
 * can miss the real parent; a spot is only trusted when the row right above
 * the preview is the block before it (or inside that block) or, for a first
 * child, the parent itself.
 *
 * @param {?Object} target    From readTreeDropTarget.
 * @param {Object}  selectors The block editor store's selectors.
 * @return {?{rootClientId: string, index: number, anchorClientId: ?string, edge: string}}
 *         Where to show the line, or null to show nothing.
 */
export function placeTreeDrop( target, selectors ) {
	if ( ! target ) {
		return null;
	}
	const {
		getBlockCount,
		getBlockIndex,
		getBlockParents,
		getBlockRootClientId,
	} = selectors;
	const { rootClientId, previousClientId, aboveClientId } = target;

	if ( previousClientId ) {
		const isAboveInPrevious =
			aboveClientId === previousClientId ||
			getBlockParents( aboveClientId ).includes( previousClientId );
		if (
			! isAboveInPrevious ||
			( getBlockRootClientId( previousClientId ) ?? '' ) !== rootClientId
		) {
			return null;
		}
		return {
			rootClientId,
			index: getBlockIndex( previousClientId ) + 1,
			anchorClientId: previousClientId,
			edge: 'bottom',
		};
	}

	if ( ( aboveClientId ?? '' ) !== rootClientId ) {
		return null;
	}
	const { nextClientId } = target;
	if ( nextClientId ) {
		if ( ( getBlockRootClientId( nextClientId ) ?? '' ) !== rootClientId ) {
			return null;
		}
		return {
			rootClientId,
			index: getBlockIndex( nextClientId ),
			anchorClientId: nextClientId,
			edge: 'top',
		};
	}
	// Dropping onto a collapsed block adds to the end of its children.
	if ( rootClientId && target.isParentCollapsed ) {
		return {
			rootClientId,
			index: getBlockCount( rootClientId ),
			anchorClientId: rootClientId,
			edge: 'bottom',
		};
	}
	return {
		rootClientId,
		index: 0,
		anchorClientId: rootClientId || null,
		edge: 'top',
	};
}

/**
 * While a block is dragged in the tree, shows it in the canvas where it would
 * land (a copy of its content, while the block hides in its place) and
 * scrolls the canvas there, so the canvas follows the drag instead of only the
 * tree. Where the copy can't go, the canvas's insertion line marks the spot.
 *
 * @return {Function} Ref for the element that holds the block tree.
 */
export default function useCanvasDropPreview() {
	const registry = useRegistry();
	const { showInsertionPoint, hideInsertionPoint } =
		useDispatch( blockEditorStore );
	const isReducedMotion = useReducedMotion();

	return useRefEffect(
		( tree ) => {
			const { ownerDocument } = tree;
			let frame = null;
			let shownKey = null;
			let isLineShown = false;
			let ghost;
			let isGhostPlaced = false;
			let lastScrollAt = 0;

			const showLine = ( spot ) => {
				isLineShown = true;
				showInsertionPoint( spot.rootClientId, spot.index, {
					__unstableWithInserter: false,
					operation: 'insert',
				} );
			};
			const hideLine = () => {
				if ( isLineShown ) {
					isLineShown = false;
					hideInsertionPoint();
				}
			};

			// Where the drop shows in the canvas: the copy's top, the line's
			// edge of the anchor block, or the top of the document for a
			// first block at the root.
			const spotY = ( win, { anchorClientId, edge } ) => {
				if ( isGhostPlaced ) {
					return ghost.element.getBoundingClientRect().top;
				}
				if ( ! anchorClientId ) {
					return -win.scrollY;
				}
				return win.document
					.getElementById( `block-${ anchorClientId }` )
					?.getBoundingClientRect()[ edge ];
			};

			// Called every frame of the drag: List View selects the dragged
			// block as the drag starts, and the editor then scrolls the
			// canvas back to it, so one scroll per target isn't enough.
			// Between scrolls, give a smooth scroll time to finish.
			const reveal = ( spot ) => {
				const win = findCanvasFrame( tree )?.contentWindow;
				const y = win && spotY( win, spot );
				if ( y === undefined ) {
					return;
				}
				const now = Date.now();
				if (
					( y >= 0 && y <= win.innerHeight * 0.8 ) ||
					now - lastScrollAt < SCROLL_PAUSE_MS
				) {
					return;
				}
				lastScrollAt = now;
				// The iframe's own window, so the admin page around it stays.
				win.scrollTo( {
					top: win.scrollY + y - win.innerHeight / 3,
					behavior: isReducedMotion ? 'auto' : 'smooth',
				} );
			};

			const update = () => {
				const select = registry.select( blockEditorStore );
				// Once List View has told the store which blocks move, which
				// can take a frame or two after the drag starts.
				if ( ghost === undefined ) {
					const doc = findCanvasFrame( tree )?.contentDocument;
					const ids = select.getDraggedBlockClientIds();
					if ( ! doc || ! ids.length ) {
						return;
					}
					ghost = createDropGhost( doc, ids );
				}
				const spot = placeTreeDrop(
					readTreeDropTarget(
						tree,
						ownerDocument.querySelector( PREVIEW_ROW )
					),
					select
				);
				if ( ! spot ) {
					if ( shownKey !== null ) {
						shownKey = null;
						hideLine();
						ghost?.remove();
						isGhostPlaced = false;
					}
					return;
				}
				const key = `${ spot.rootClientId }:${ spot.index }`;
				if ( key !== shownKey ) {
					shownKey = key;
					isGhostPlaced =
						!! ghost &&
						ghost.place(
							spot,
							select.getBlockOrder( spot.rootClientId )
						);
					if ( isGhostPlaced ) {
						hideLine();
					} else {
						showLine( spot );
					}
				}
				reveal( spot );
			};

			// List View settles its preview a moment after each dragover, so
			// read it every frame while the drag lasts, not on the events.
			const follow = () => {
				update();
				frame =
					ownerDocument.defaultView.requestAnimationFrame( follow );
			};
			const stop = () => {
				ownerDocument.removeEventListener( 'dragend', stop, true );
				ownerDocument.removeEventListener( 'drop', stop, true );
				if ( frame !== null ) {
					ownerDocument.defaultView.cancelAnimationFrame( frame );
					frame = null;
				}
				// Runs in the capture phase, before List View's own drop
				// handler moves anything, so the editor redraws a canvas
				// without the copy in it.
				ghost?.remove();
				ghost = undefined;
				isGhostPlaced = false;
				shownKey = null;
				hideLine();
				lastScrollAt = 0;
			};
			const onDragStart = () => {
				stop();
				ownerDocument.addEventListener( 'dragend', stop, true );
				ownerDocument.addEventListener( 'drop', stop, true );
				frame =
					ownerDocument.defaultView.requestAnimationFrame( follow );
			};

			tree.addEventListener( 'dragstart', onDragStart );
			return () => {
				tree.removeEventListener( 'dragstart', onDragStart );
				stop();
			};
		},
		[ registry, showInsertionPoint, hideInsertionPoint, isReducedMotion ]
	);
}
