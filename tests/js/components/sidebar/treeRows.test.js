/**
 * Tests for `src/components/sidebar/treeRows.js`: the documents the tree
 * shows, and the boxes their rows take.
 */
import {
	measureRows,
	slideRows,
	visibleRows,
} from '../../../../src/components/sidebar/treeRows';

const node = ( id, children = [], hasChildren = children.length > 0 ) => ( {
	page: { id, cortext_has_tree_children: hasChildren },
	children,
} );

describe( 'visibleRows', () => {
	it( 'lists what open documents show, in order and with their depth', () => {
		const nodes = [
			node( 1, [ node( 2, [ node( 3 ) ] ), node( 4 ) ] ),
			node( 5, [], true ),
		];
		const { rows, depths } = visibleRows( nodes, new Set( [ 1 ] ) );

		expect( [ ...depths ] ).toEqual( [
			[ 1, 0 ],
			[ 2, 1 ],
			[ 4, 1 ],
			[ 5, 0 ],
		] );
		// Whether resting on it opens it.
		expect( rows.map( ( row ) => row.child_count ) ).toEqual( [
			1, 1, 0, 1,
		] );
	} );
} );

describe( 'the rows on screen', () => {
	function listOf( tops ) {
		const list = document.createElement( 'div' );
		list.getBoundingClientRect = () => ( { top: 100, left: 12 } );
		tops.forEach( ( [ id, top ] ) => {
			const row = document.createElement( 'div' );
			row.dataset.treeRow = id;
			row.getBoundingClientRect = () => ( {
				top,
				left: 12,
				width: 240,
				height: 32,
			} );
			list.append( row );
		} );
		document.body.append( list );
		return list;
	}

	afterEach( () => {
		document.body.replaceChildren();
		delete window.Element.prototype.animate;
	} );

	it( 'counts from the list, with the "Show more" of open documents only', () => {
		const list = listOf( [
			[ 'error:1', 100 ],
			[ 2, 132 ],
			[ 3, 164 ],
			[ 'more:2', 196 ],
			[ 'more:0', 228 ],
		] );
		const rows = measureRows( list, new Set( [ 1, 2 ] ), new Set( [ 1 ] ) );

		expect(
			rows.map( ( { rowId, rect } ) => [ rowId, rect.top ] )
		).toEqual( [
			[ 'error:1', 0 ],
			[ 2, 32 ],
			[ 'more:0', 128 ],
		] );
	} );

	it( 'slides the rows that moved and fades in the new ones', () => {
		const animate = jest.fn();
		window.Element.prototype.animate = animate;
		const rows = measureRows(
			listOf( [
				[ 1, 100 ],
				[ 2, 132 ],
				[ 3, 164 ],
			] ),
			new Set( [ 1, 2, 3 ] ),
			new Set()
		);
		slideRows(
			new Map( [
				[ 1, 0 ],
				[ 3, 32 ],
			] ),
			rows,
			100
		);

		expect( animate.mock.calls.map( ( [ frames ] ) => frames ) ).toEqual( [
			{ opacity: [ 0, 1 ] },
			{ transform: [ 'translateY(-32px)', 'translateY(0)' ] },
		] );
	} );
} );
