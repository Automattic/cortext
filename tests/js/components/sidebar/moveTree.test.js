/**
 * Tests for `src/components/sidebar/moveTree.js`: branches that load in
 * stretches, and the rows they turn into.
 */
import {
	addStretches,
	searchRows,
	treeRows,
} from '../../../../src/components/sidebar/moveTree';

const doc = ( id, parent = 0, extra = {} ) => ( { id, parent, ...extra } );
const outline = ( rows ) =>
	rows.map( ( row ) =>
		[
			'-'.repeat( row.depth ),
			row.type === 'more' ? `more ${ row.count }` : row.key,
		].join( '' )
	);

describe( 'addStretches', () => {
	it( 'leaves a row for what has not loaded, before and after', () => {
		let branches = addStretches( new Map(), [
			{
				parent: 0,
				total: 9,
				offset: 4,
				documents: [ doc( 5 ), doc( 6 ) ],
			},
		] );
		expect( outline( treeRows( branches, new Set(), 1 ) ) ).toEqual( [
			'more 4',
			'5',
			'6',
			'more 3',
		] );

		branches = addStretches( branches, [
			{
				parent: 0,
				total: 9,
				offset: 0,
				documents: [ doc( 1 ), doc( 2 ) ],
			},
		] );
		expect( outline( treeRows( branches, new Set(), 1 ) ) ).toEqual( [
			'1',
			'2',
			'more 2',
			'5',
			'6',
			'more 3',
		] );
	} );

	it( 'starts over when the branch has changed', () => {
		const before = addStretches( new Map(), [
			{
				parent: 0,
				total: 2,
				offset: 0,
				documents: [ doc( 1 ), doc( 2 ) ],
			},
		] );
		const after = addStretches( before, [
			{ parent: 0, total: 3, offset: 2, documents: [ doc( 2 ) ] },
		] );
		expect( outline( treeRows( after, new Set(), 1 ) ) ).toEqual( [
			'more 2',
			'2',
		] );
	} );
} );

describe( 'treeRows', () => {
	it( 'shows what is inside open documents, but never inside the one that moves', () => {
		const branches = addStretches( new Map(), [
			{
				parent: 0,
				total: 3,
				offset: 0,
				documents: [
					doc( 1, 0, { has_children: true } ),
					doc( 2, 0, { has_children: true } ),
					// Out of the user's sight.
					null,
				],
			},
			{ parent: 1, total: 1, offset: 0, documents: [ doc( 3, 1 ) ] },
		] );
		const rows = treeRows( branches, new Set( [ 1, 2 ] ), 2 );
		expect( outline( rows ) ).toEqual( [ '1', '-3', '2' ] );
		expect( rows[ 2 ].canExpand ).toBe( false );
	} );
} );

describe( 'searchRows', () => {
	it( 'puts each match under the documents above it', () => {
		const rows = searchRows( {
			matches: [ 3, 4 ],
			documents: [ doc( 1 ), doc( 2, 1 ), doc( 3, 2 ), doc( 4 ) ],
		} );
		expect( outline( rows ) ).toEqual( [ '1', '-2', '--3', '4' ] );
		expect( rows.map( ( row ) => row.isContext ) ).toEqual( [
			true,
			true,
			false,
			false,
		] );
	} );
} );
