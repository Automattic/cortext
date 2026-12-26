/**
 * Tests for `readTreeDropTarget` and `placeTreeDrop` in
 * `src/hooks/useCanvasDropPreview.js`.
 *
 * The tree rows and List View's preview row are plain elements with a mocked
 * position, 32px tall each, stacked from the top.
 */

import {
	placeTreeDrop,
	readTreeDropTarget,
} from '../../../src/hooks/useCanvasDropPreview';

const ROW_HEIGHT = 32;

function place( element, top ) {
	element.getBoundingClientRect = () => ( {
		top,
		bottom: top + ROW_HEIGHT,
		height: ROW_HEIGHT,
	} );
	return element;
}

// Rows as [ clientId, level, expanded, dragged ]; row n sits at
// n * ROW_HEIGHT.
function tree( rows ) {
	const table = document.createElement( 'table' );
	rows.forEach( ( [ clientId, level, expanded = true, dragged ], index ) => {
		const row = document.createElement( 'tr' );
		row.className = dragged
			? 'block-editor-list-view-leaf is-dragging'
			: 'block-editor-list-view-leaf';
		row.dataset.block = clientId;
		row.dataset.expanded = String( expanded );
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
			nextClientId: 'columns',
			aboveClientId: 'first',
			isParentCollapsed: false,
		} );
	} );

	it( 'drops between two blocks inside a column', () => {
		expect( readTreeDropTarget( tree( ROWS ), preview( 3, 4 ) ) ).toEqual( {
			rootClientId: 'column',
			previousClientId: 'left-a',
			nextClientId: 'left-b',
			aboveClientId: 'left-a',
			isParentCollapsed: false,
		} );
	} );

	it( 'drops as the first child right under its parent', () => {
		expect( readTreeDropTarget( tree( ROWS ), preview( 3, 3 ) ) ).toEqual( {
			rootClientId: 'column',
			previousClientId: null,
			nextClientId: 'left-a',
			aboveClientId: 'column',
			isParentCollapsed: false,
		} );
	} );

	it( 'skips nested rows to find the sibling after a parent block', () => {
		expect( readTreeDropTarget( tree( ROWS ), preview( 1, 5 ) ) ).toEqual( {
			rootClientId: '',
			previousClientId: 'columns',
			nextClientId: 'last',
			aboveClientId: 'left-b',
			isParentCollapsed: false,
		} );
	} );

	it( 'drops at the very top of the document', () => {
		expect( readTreeDropTarget( tree( ROWS ), preview( 1, 0 ) ) ).toEqual( {
			rootClientId: '',
			previousClientId: null,
			nextClientId: 'first',
			aboveClientId: null,
			isParentCollapsed: false,
		} );
	} );

	it( 'tells when the parent is collapsed in the tree', () => {
		const rows = [
			[ 'first', 1 ],
			[ 'group', 1, false ],
		];
		expect(
			readTreeDropTarget( tree( rows ), preview( 2, 2 ) )
		).toMatchObject( { rootClientId: 'group', isParentCollapsed: true } );
	} );

	it( "skips the dragged block's own row", () => {
		// Dragging the last block right, to nest it in the list above: the
		// gap opens on its own slot, so its hidden row can sit level with
		// the preview. It must not be read as the parent.
		const rows = [
			[ 'list', 1 ],
			[ 'item', 2 ],
			[ 'dragged', 1, false, true ],
		];
		const nested = document.createElement( 'div' );
		nested.setAttribute( 'aria-level', '2' );
		place( nested, 2 * ROW_HEIGHT + 1 );

		expect( readTreeDropTarget( tree( rows ), nested ) ).toMatchObject( {
			rootClientId: 'list',
			previousClientId: 'item',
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

describe( 'placeTreeDrop', () => {
	// A store with a Columns block holding one Column with two blocks, and a
	// Group holding three, after a first block at the root.
	const parents = {
		first: [],
		columns: [],
		column: [ 'columns' ],
		'left-a': [ 'columns', 'column' ],
		'left-b': [ 'columns', 'column' ],
		group: [],
	};
	const order = {
		'': [ 'first', 'columns', 'group' ],
		columns: [ 'column' ],
		column: [ 'left-a', 'left-b' ],
		group: [ 'in-group-1', 'in-group-2', 'in-group-3' ],
	};
	const selectors = {
		getBlockParents: ( id ) => parents[ id ] ?? [],
		getBlockRootClientId: ( id ) => parents[ id ]?.at( -1 ) ?? '',
		getBlockIndex: ( id ) =>
			Object.values( order )
				.find( ( ids ) => ids.includes( id ) )
				.indexOf( id ),
		getBlockCount: ( id ) => order[ id ]?.length ?? 0,
	};
	const target = ( fields ) => ( {
		previousClientId: null,
		isParentCollapsed: false,
		...fields,
	} );

	it( 'places the line after the block before it', () => {
		expect(
			placeTreeDrop(
				target( {
					rootClientId: 'column',
					previousClientId: 'left-a',
					aboveClientId: 'left-a',
				} ),
				selectors
			)
		).toEqual( {
			rootClientId: 'column',
			index: 1,
			anchorClientId: 'left-a',
			edge: 'bottom',
		} );
	} );

	it( 'accepts a row above that sits inside the block before it', () => {
		expect(
			placeTreeDrop(
				target( {
					rootClientId: '',
					previousClientId: 'columns',
					aboveClientId: 'left-b',
				} ),
				selectors
			)
		).toMatchObject( { rootClientId: '', index: 2 } );
	} );

	it( 'adds to the end of a collapsed block, as List View does', () => {
		expect(
			placeTreeDrop(
				target( {
					rootClientId: 'group',
					aboveClientId: 'group',
					isParentCollapsed: true,
				} ),
				selectors
			)
		).toEqual( {
			rootClientId: 'group',
			index: 3,
			anchorClientId: 'group',
			edge: 'bottom',
		} );
	} );

	it( 'puts a first block before the block after it', () => {
		// The tree leaves the document header out, so dropping above the
		// first row it shows has no block before it in the tree; the block
		// lands before that first row, not at the very top.
		expect(
			placeTreeDrop(
				target( {
					rootClientId: '',
					nextClientId: 'columns',
					aboveClientId: null,
				} ),
				selectors
			)
		).toEqual( {
			rootClientId: '',
			index: 1,
			anchorClientId: 'columns',
			edge: 'top',
		} );
	} );

	it( 'puts a first child at the top of its parent', () => {
		expect(
			placeTreeDrop(
				target( { rootClientId: 'column', aboveClientId: 'column' } ),
				selectors
			)
		).toEqual( {
			rootClientId: 'column',
			index: 0,
			anchorClientId: 'column',
			edge: 'top',
		} );
	} );

	it( 'shows nothing when the real parent row is out of the rendered tree', () => {
		// List View reports level 1 when it can't find the parent row, so the
		// tree points at a root block while the row above is deep inside
		// another one.
		expect(
			placeTreeDrop(
				target( {
					rootClientId: '',
					previousClientId: 'first',
					aboveClientId: 'left-a',
				} ),
				selectors
			)
		).toBe( null );
	} );

	it( 'shows nothing when the store puts the block elsewhere', () => {
		expect(
			placeTreeDrop(
				target( {
					rootClientId: 'group',
					previousClientId: 'left-a',
					aboveClientId: 'left-a',
				} ),
				selectors
			)
		).toBe( null );
	} );

	it( 'shows nothing without a target', () => {
		expect( placeTreeDrop( null, selectors ) ).toBe( null );
	} );
} );
