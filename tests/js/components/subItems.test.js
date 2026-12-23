import {
	moveInLevels,
	canNestView,
	flattenSubItems,
	subItemsQueryArgs,
	settleFromTheTop,
	withoutSubItemsOf,
} from '../../../src/components/subItems';

describe( 'canNestView', () => {
	it( 'nests in a table or a list without groups, search or filters', () => {
		expect( canNestView( { type: 'table' } ) ).toBe( true );
		expect( canNestView( { type: 'table', search: '  ' } ) ).toBe( true );
		expect( canNestView( { type: 'table', filters: [] } ) ).toBe( true );
		expect( canNestView( { type: 'list' } ) ).toBe( true );
	} );

	it( 'lists one level elsewhere', () => {
		expect( canNestView( { type: 'grid' } ) ).toBe( false );
		expect( canNestView( { type: 'board' } ) ).toBe( false );
		expect(
			canNestView( { type: 'list', groupBy: { field: 'field-1' } } )
		).toBe( false );
		expect(
			canNestView( { type: 'table', groupBy: { field: 'field-1' } } )
		).toBe( false );
		expect( canNestView( { type: 'table', search: 'plan' } ) ).toBe(
			false
		);
		expect(
			canNestView( {
				type: 'table',
				filters: [ { field: 'title', operator: 'is', value: 'A' } ],
			} )
		).toBe( false );
	} );
} );

describe( 'flattenSubItems', () => {
	const rows = [ { id: 1 }, { id: 4 } ];
	const childrenByParent = new Map( [
		[ 1, [ { id: 2 }, { id: 3 } ] ],
		[ 2, [ { id: 5 } ] ],
		[ 4, [ { id: 6 } ] ],
	] );

	it( 'puts the sub-items of each open row after it, level by level', () => {
		const { rows: flat, depths } = flattenSubItems(
			rows,
			childrenByParent,
			new Set( [ 1, 2 ] )
		);

		expect( flat.map( ( row ) => row.id ) ).toEqual( [ 1, 2, 5, 3, 4 ] );
		expect( [ ...depths ] ).toEqual( [
			[ 1, 0 ],
			[ 2, 1 ],
			[ 5, 2 ],
			[ 3, 1 ],
			[ 4, 0 ],
		] );
	} );

	it( 'keeps a closed row closed even when its sub-items are known', () => {
		const { rows: flat } = flattenSubItems(
			rows,
			childrenByParent,
			new Set( [ 2 ] )
		);

		expect( flat.map( ( row ) => row.id ) ).toEqual( [ 1, 4 ] );
	} );

	it( 'orders the sub-items of each parent with the given sort', () => {
		const { rows: flat } = flattenSubItems(
			rows,
			childrenByParent,
			new Set( [ 1 ] ),
			( level ) => [ ...level ].reverse()
		);

		expect( flat.map( ( row ) => row.id ) ).toEqual( [ 1, 3, 2, 4 ] );
	} );

	it( 'shows a row once when it sits in two lists', () => {
		const { rows: flat } = flattenSubItems(
			[ { id: 1 }, { id: 2 } ],
			new Map( [ [ 1, [ { id: 2 } ] ] ] ),
			new Set( [ 1 ] )
		);

		expect( flat.map( ( row ) => row.id ) ).toEqual( [ 1, 2 ] );
	} );
} );

describe( 'subItemsQueryArgs', () => {
	it( "reads the sub-items of some rows, with the view's own order", () => {
		expect(
			subItemsQueryArgs(
				{
					trait: 7,
					context: 'edit',
					parent: 0,
					page: 3,
					per_page: 25,
					'sort[field]': 'title',
					'sort[direction]': 'desc',
					'fields[0]': 'field-1',
					'calculations[field-1]': 'sum',
				},
				[ 12, 15 ]
			)
		).toEqual( {
			trait: 7,
			context: 'edit',
			parent: '12,15',
			page: 1,
			per_page: 100,
			'sort[field]': 'title',
			'sort[direction]': 'desc',
			'fields[0]': 'field-1',
		} );
	} );
} );

describe( 'withoutSubItemsOf', () => {
	const launch = { id: 1, parent: 0 };
	const pressKit = { id: 2, parent: 1 };
	const photos = { id: 5, parent: 2 };
	const hiring = { id: 4, parent: 0 };
	const findRow = ( id ) =>
		[ launch, pressKit, photos, hiring ].find( ( row ) => row.id === id );

	it( 'leaves out the rows that follow another row of the list', () => {
		expect(
			withoutSubItemsOf( [ launch, pressKit, photos, hiring ], findRow )
		).toEqual( [ launch, hiring ] );
	} );

	it( 'finds the parent through rows that are not in the list', () => {
		expect( withoutSubItemsOf( [ photos, launch ], findRow ) ).toEqual( [
			launch,
		] );
	} );

	it( 'keeps sub-items asked for without their parent', () => {
		expect( withoutSubItemsOf( [ pressKit, hiring ], findRow ) ).toEqual( [
			pressKit,
			hiring,
		] );
	} );
} );

describe( 'settleFromTheTop', () => {
	const launch = { id: 1, parent: 0 };
	const pressKit = { id: 2, parent: 1 };
	const page = { id: 3, parent: 1 };
	const rows = [ launch, pressKit, page ];
	const findRow = ( id ) => rows.find( ( row ) => row.id === id );

	it( 'asks next for the rows their parent left behind', async () => {
		const settle = jest.fn( async ( batch ) =>
			batch.map( ( row ) => ( {
				status: 'fulfilled',
				value: { archived: row.id === 1 ? [ 1, 2 ] : [ row.id ] },
			} ) )
		);

		const { requested, results } = await settleFromTheTop(
			rows,
			findRow,
			'archived',
			settle
		);

		expect( settle.mock.calls ).toEqual( [ [ [ launch ] ], [ [ page ] ] ] );
		expect( requested ).toEqual( [ launch, page ] );
		expect( results ).toHaveLength( 2 );
	} );

	it( 'ends when two rows name each other as parent', async () => {
		const pair = [
			{ id: 1, parent: 2 },
			{ id: 2, parent: 1 },
		];
		const settle = jest.fn( async ( batch ) =>
			batch.map( () => ( { status: 'rejected' } ) )
		);

		const { requested } = await settleFromTheTop(
			pair,
			( id ) => pair.find( ( row ) => row.id === id ),
			'archived',
			settle
		);

		expect( requested ).toEqual( pair );
	} );
} );

describe( 'moveInLevels', () => {
	const levels = {
		rows: [
			{ id: 1, child_count: 2 },
			{ id: 4, child_count: 0 },
		],
		childrenByParent: new Map( [
			[
				1,
				[
					{ id: 2, parent: 1, child_count: 1 },
					{ id: 3, parent: 1, child_count: 0 },
				],
			],
			[ 2, [ { id: 5, parent: 2, child_count: 0 } ] ],
		] ),
	};
	const ids = ( list ) => list.map( ( { id } ) => id );
	const move = ( change ) => moveInLevels( levels, change );

	it( 'reorders a level without touching the counts', () => {
		const next = move( { rowId: 3, parentId: 1, beforeId: 2 } );
		expect( ids( next.childrenByParent.get( 1 ) ) ).toEqual( [ 3, 2 ] );
		expect( next.rows ).toBe( levels.rows );
	} );

	it( 'changes the parent, both counts, and keeps what the row had inside', () => {
		const next = move( { rowId: 2, parentId: 0, afterId: 1 } );
		expect( ids( next.rows ) ).toEqual( [ 1, 2, 4 ] );
		expect( next.rows[ 0 ].child_count ).toBe( 1 );
		expect( next.rows[ 1 ].parent ).toBe( 0 );
		expect( ids( next.childrenByParent.get( 1 ) ) ).toEqual( [ 3 ] );
		expect( ids( next.childrenByParent.get( 2 ) ) ).toEqual( [ 5 ] );
	} );

	it( 'gives a row its first sub-item', () => {
		const next = move( { rowId: 3, parentId: 4 } );
		expect( ids( next.childrenByParent.get( 4 ) ) ).toEqual( [ 3 ] );
		expect( next.rows[ 1 ].child_count ).toBe( 1 );
	} );

	it( 'leaves the lists alone when the row is not in them', () => {
		expect( move( { rowId: 9, parentId: 0 } ) ).toBeNull();
	} );
} );
