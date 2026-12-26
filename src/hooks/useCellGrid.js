/**
 * WordPress dependencies
 */
import { useRefEffect } from '@wordpress/compose';
import { isRTL } from '@wordpress/i18n';

const TABLE_SELECTOR = '.dataviews-view-table';
const DATA_ROW_SELECTOR =
	':scope > tbody > tr:not(.dataviews-view-table__group-header-row)';
// What takes focus in a cell: its value, checkbox, link or button. A cell
// with none of them, like a formula's, takes focus itself so it can be read.
const CELL_FOCUS_TARGET =
	'.cortext-editable-cell__shell[tabindex="0"], input[type="checkbox"]:not([disabled]), [role="checkbox"], a[href], button:not([disabled]), [tabindex="0"]';
// Keys that belong to what has focus rather than to the grid, like a row's
// drag handle, which moves its row with the arrow keys.
const OWN_KEYS_SELECTOR =
	'.cortext-editable-cell__overlay, .cortext-row-drag-handle, input:not([type="checkbox"]), textarea, select, [contenteditable="true"]';

function dataRows( table ) {
	return Array.from( table.querySelectorAll( DATA_ROW_SELECTOR ) );
}

/**
 * Moves focus to a table cell's value, or to the cell when it has nothing
 * that takes focus.
 *
 * @param {HTMLTableCellElement} cell Cell to focus.
 */
function focusCell( cell ) {
	const target = cell.querySelector( CELL_FOCUS_TARGET );
	if ( target ) {
		target.focus();
		return;
	}
	cell.tabIndex = -1;
	cell.focus();
}

/**
 * Returns the cell in the same column of the next or previous row.
 *
 * @param {HTMLTableCellElement} cell      Cell to start from.
 * @param {number}               direction 1 for the row below, -1 for above.
 * @return {?HTMLTableCellElement} The cell, or null at the table's edge.
 */
function cellInAdjacentRow( cell, direction ) {
	const table = cell.closest( TABLE_SELECTOR );
	if ( ! table ) {
		return null;
	}
	const rows = dataRows( table );
	const index = rows.indexOf( cell.parentElement );
	if ( index < 0 ) {
		return null;
	}
	const row = rows[ index + direction ];
	return row?.cells[ cell.cellIndex ] ?? null;
}

/**
 * Moves focus to the same column in the row below.
 *
 * @param {Element} element Element in the cell to start from.
 * @return {boolean} Whether there was a cell to move to.
 */
export function focusCellBelow( element ) {
	const cell = element.closest( 'td' );
	const below = cell && cellInAdjacentRow( cell, 1 );
	if ( below ) {
		focusCell( below );
	}
	return Boolean( below );
}

// Returns the cell a key moves to, null at the table's edge, or undefined
// for a key that doesn't move.
function targetCell( table, cell, event ) {
	const row = cell.parentElement;
	// In a right-to-left table the next cell is on the left.
	const forward = isRTL() ? 'ArrowLeft' : 'ArrowRight';
	switch ( event.key ) {
		case 'ArrowLeft':
		case 'ArrowRight': {
			const step = event.key === forward ? 1 : -1;
			return row.cells[ cell.cellIndex + step ] ?? null;
		}
		case 'ArrowUp':
			return cellInAdjacentRow( cell, -1 );
		case 'ArrowDown':
			return cellInAdjacentRow( cell, 1 );
		case 'Home':
		case 'End': {
			const rows = dataRows( table );
			const toTableEdge = event.ctrlKey || event.metaKey;
			if ( event.key === 'Home' ) {
				return ( toTableEdge ? rows[ 0 ] : row ).cells[ 0 ];
			}
			const last = toTableEdge ? rows[ rows.length - 1 ] : row;
			return last.cells[ last.cells.length - 1 ];
		}
	}
	return undefined;
}

/**
 * Lets the arrow keys move between the cells of a collection table, like
 * in a spreadsheet: Left and Right along the row, Up and Down along the
 * column, Home and End to the row's ends, and Ctrl+Home and Ctrl+End to
 * the table's.
 *
 * The listener sits on the container rather than the table so it runs
 * before the block editor's writing flow, which would otherwise move focus
 * out to the blocks around the collection.
 *
 * @param {boolean} isEnabled Whether the view is a table.
 * @return {Function} Ref callback for the table's container.
 */
export default function useCellGrid( isEnabled ) {
	return useRefEffect(
		( node ) => {
			if ( ! isEnabled ) {
				return undefined;
			}
			// Screen readers pass arrow keys through to a grid instead of
			// reading the table with them.
			const markGrid = () => {
				const table = node.querySelector( TABLE_SELECTOR );
				if ( table && table.getAttribute( 'role' ) !== 'grid' ) {
					table.setAttribute( 'role', 'grid' );
				}
			};
			markGrid();
			const observer =
				new node.ownerDocument.defaultView.MutationObserver( markGrid );
			observer.observe( node, { childList: true, subtree: true } );

			const onKeyDown = ( event ) => {
				if (
					event.defaultPrevented ||
					event.altKey ||
					event.shiftKey
				) {
					return;
				}
				// Ctrl or Cmd only changes Home and End.
				if (
					( event.ctrlKey || event.metaKey ) &&
					event.key !== 'Home' &&
					event.key !== 'End'
				) {
					return;
				}
				const target = event.target;
				if ( target.closest?.( OWN_KEYS_SELECTOR ) ) {
					return;
				}
				// Body cells only: the calculations footer has its own menus.
				const cell = target.closest?.( 'tbody > tr > td' );
				const table = cell?.closest( TABLE_SELECTOR );
				if ( ! table ) {
					return;
				}
				const next = targetCell( table, cell, event );
				if ( next === undefined ) {
					return;
				}
				// At the table's edge, the key does nothing rather than
				// leave the table.
				event.preventDefault();
				if ( next && next !== cell ) {
					focusCell( next );
				}
			};
			node.addEventListener( 'keydown', onKeyDown );
			return () => {
				observer.disconnect();
				node.removeEventListener( 'keydown', onKeyDown );
			};
		},
		[ isEnabled ]
	);
}
