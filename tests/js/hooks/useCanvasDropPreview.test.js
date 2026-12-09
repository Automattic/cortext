/**
 * Tests for `readTreeDropTarget` in `src/hooks/useCanvasDropPreview.js`.
 *
 * The tree rows and List View's preview row are plain elements with a mocked
 * position, 32px tall each, stacked from the top.
 */

import { readTreeDropTarget } from '../../../src/hooks/useCanvasDropPreview';

const ROW_HEIGHT = 32;

function place( element, top ) {
	element.getBoundingClientRect = () => ( {
		top,
		bottom: top + ROW_HEIGHT,
		height: ROW_HEIGHT,
	} );
	return element;
}

// Rows as [ clientId, level ]; row n sits at n * ROW_HEIGHT.
function tree( rows ) {
	const table = document.createElement( 'table' );
	rows.forEach( ( [ clientId, level ], index ) => {
		const row = document.createElement( 'tr' );
		row.className = 'block-editor-list-view-leaf';
		row.dataset.block = clientId;
		row.setAttribute( 'aria-level', String( level ) );
		table.appendChild( place( row, index * ROW_HEIGHT ) );
	} );
	return table;
}

// The preview takes the gap opened after `afterRow` rows.
function preview( level, afterRow ) {
	const row = document.createElement( 'div' );
	row.setAttribute( 'aria-level', String( level ) );
	return place( row, afterRow * ROW_HEIGHT - ROW_HEIGHT / 2 );
}

const ROWS = [
	[ 'first', 1 ],
	[ 'columns', 1 ],
	[ 'column', 2 ],
	[ 'left-a', 3 ],
	[ 'left-b', 3 ],
	[ 'last', 1 ],
];

describe( 'readTreeDropTarget', () => {
	it( 'drops after a sibling at the top level', () => {
		expect( readTreeDropTarget( tree( ROWS ), preview( 1, 1 ) ) ).toEqual( {
			rootClientId: '',
			previousClientId: 'first',
		} );
	} );

	it( 'drops between two blocks inside a column', () => {
		expect( readTreeDropTarget( tree( ROWS ), preview( 3, 4 ) ) ).toEqual( {
			rootClientId: 'column',
			previousClientId: 'left-a',
		} );
	} );

	it( 'drops as the first child right under its parent', () => {
		expect( readTreeDropTarget( tree( ROWS ), preview( 3, 3 ) ) ).toEqual( {
			rootClientId: 'column',
			previousClientId: null,
		} );
	} );

	it( 'skips nested rows to find the sibling after a parent block', () => {
		expect( readTreeDropTarget( tree( ROWS ), preview( 1, 5 ) ) ).toEqual( {
			rootClientId: '',
			previousClientId: 'columns',
		} );
	} );

	it( 'drops at the very top of the document', () => {
		expect( readTreeDropTarget( tree( ROWS ), preview( 1, 0 ) ) ).toEqual( {
			rootClientId: '',
			previousClientId: null,
		} );
	} );

	it( 'gives up when no row above can be the parent', () => {
		// Two levels deeper than the row above: the tree doesn't match.
		expect( readTreeDropTarget( tree( ROWS ), preview( 3, 1 ) ) ).toBe(
			null
		);
	} );

	it( 'gives up without a preview', () => {
		expect( readTreeDropTarget( tree( ROWS ), null ) ).toBe( null );
	} );
} );
