import { store as blockEditorStore } from '@wordpress/block-editor';
import { useReducedMotion, useRefEffect } from '@wordpress/compose';
import { useDispatch, useRegistry } from '@wordpress/data';

// tech-debt.md#td-list-view-drop-preview: the block tree keeps its drop
// target to itself, so this reads the preview row it paints for the drop
// instead. Remove once List View shows the target on the canvas itself.
const PREVIEW_ROW =
	'.block-editor-list-view-drop-indicator--preview .block-editor-list-view-leaf';
const TREE_ROW = '.block-editor-list-view-leaf[data-block]';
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
 * @return {?{rootClientId: string, previousClientId: ?string}} The drop
 *         spot, or null when there's no preview or it can't be placed.
 */
export function readTreeDropTarget( tree, preview ) {
	const level = preview ? rowLevel( preview ) : 0;
	if ( ! level ) {
		return null;
	}

	const line = middleOf( preview );
	const rowsAbove = Array.from( tree.querySelectorAll( TREE_ROW ) )
		.filter( ( row ) => middleOf( row ) < line )
		.reverse();

	let previousClientId = null;
	for ( const row of rowsAbove ) {
		const rowLevelValue = rowLevel( row );
		if ( rowLevelValue === level && ! previousClientId ) {
			previousClientId = row.dataset.block;
		} else if ( rowLevelValue < level ) {
			// Only a row one level up can be the parent; anything shallower
			// means the preview doesn't match the tree.
			return rowLevelValue === level - 1
				? { rootClientId: row.dataset.block, previousClientId }
				: null;
		}
	}
	return level === 1 ? { rootClientId: '', previousClientId } : null;
}

function activeCanvasWindow( ownerDocument ) {
	return ownerDocument.querySelector(
		'.cortext-workspace__pane[data-active="true"] iframe[name="editor-canvas"]'
	)?.contentWindow;
}

/**
 * While a block is dragged in the tree, draws the canvas's insertion line
 * where it would land and scrolls the canvas there, so the canvas follows
 * the drag instead of only the tree.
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
			let lastScrollAt = 0;

			// Called every frame of the drag: List View selects the dragged
			// block as the drag starts, and the editor then scrolls the
			// canvas back to it, so one scroll per target isn't enough.
			// Between scrolls, give a smooth scroll time to finish.
			const reveal = ( clientId ) => {
				const win = activeCanvasWindow( ownerDocument );
				const element = clientId
					? win?.document.getElementById( `block-${ clientId }` )
					: null;
				if ( ! element ) {
					return;
				}
				const { top, bottom } = element.getBoundingClientRect();
				const now = Date.now();
				if (
					( top >= 0 && bottom <= win.innerHeight ) ||
					now - lastScrollAt < SCROLL_PAUSE_MS
				) {
					return;
				}
				lastScrollAt = now;
				// The iframe's own window, so the admin page around it stays.
				win.scrollTo( {
					top: win.scrollY + top - win.innerHeight / 3,
					behavior: isReducedMotion ? 'auto' : 'smooth',
				} );
			};

			const update = () => {
				const target = readTreeDropTarget(
					tree,
					ownerDocument.querySelector( PREVIEW_ROW )
				);
				const { getBlockIndex, getBlockRootClientId } =
					registry.select( blockEditorStore );
				// A sibling must really sit in that parent; if the tree and
				// the store disagree, show nothing rather than a wrong spot.
				if (
					! target ||
					( target.previousClientId &&
						( getBlockRootClientId( target.previousClientId ) ??
							'' ) !== target.rootClientId )
				) {
					if ( shownKey !== null ) {
						shownKey = null;
						hideInsertionPoint();
					}
					return;
				}
				const index = target.previousClientId
					? getBlockIndex( target.previousClientId ) + 1
					: 0;
				const key = `${ target.rootClientId }:${ index }`;
				if ( key !== shownKey ) {
					shownKey = key;
					showInsertionPoint( target.rootClientId, index, {
						__unstableWithInserter: false,
						operation: 'insert',
					} );
				}
				reveal( target.previousClientId ?? target.rootClientId );
			};

			// List View settles its preview a moment after each dragover, so
			// read it every frame while the drag lasts, not on the events.
			const follow = () => {
				update();
				frame =
					ownerDocument.defaultView.requestAnimationFrame( follow );
			};
			const stop = () => {
				ownerDocument.removeEventListener( 'dragend', stop );
				ownerDocument.removeEventListener( 'drop', stop );
				if ( frame !== null ) {
					ownerDocument.defaultView.cancelAnimationFrame( frame );
					frame = null;
				}
				if ( shownKey !== null ) {
					shownKey = null;
					hideInsertionPoint();
				}
				lastScrollAt = 0;
			};
			const onDragStart = () => {
				stop();
				ownerDocument.addEventListener( 'dragend', stop );
				ownerDocument.addEventListener( 'drop', stop );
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
