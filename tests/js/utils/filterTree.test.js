import {
	changeAtPath,
	countConditions,
	filterBarFilters,
	filtersFromRoot,
	mergeFilterBarFilters,
	rootFromFilters,
	usableFilters,
} from '../../../src/utils/filterTree';

const leaf = ( field, operator = 'isAny', value = [ 'x' ] ) => ( {
	field,
	operator,
	value,
} );
const any = ( ...filters ) => ( { relation: 'OR', filters } );
const fields = [
	{ id: 'status', filterBy: { operators: [ 'isAny', 'isNone' ] } },
	{ id: 'name', filterBy: { operators: [ 'contains' ] } },
	{ id: 'link', filterBy: false },
];

describe( 'rootFromFilters', () => {
	it( 'opens a list as conditions that all have to match, and saves it back', () => {
		const filters = [
			leaf( 'status' ),
			any( leaf( 'name' ), leaf( 'a' ) ),
		];
		const root = rootFromFilters( filters );

		expect( root ).toEqual( { relation: 'AND', filters } );
		expect( filtersFromRoot( root ) ).toEqual( filters );
	} );

	it( 'opens a lone group as the top level, and saves it back', () => {
		const filters = [ any( leaf( 'status' ), leaf( 'name' ) ) ];
		const root = rootFromFilters( filters );

		expect( root.relation ).toBe( 'OR' );
		expect( root.filters ).toHaveLength( 2 );
		expect( filtersFromRoot( root ) ).toEqual( filters );
		expect( filtersFromRoot( { relation: 'OR', filters: [] } ) ).toEqual(
			[]
		);
	} );
} );

describe( 'changeAtPath', () => {
	const root = {
		relation: 'AND',
		filters: [ leaf( 'a' ), any( leaf( 'b' ) ) ],
	};

	it( 'changes a condition inside a group and nothing else', () => {
		const next = changeAtPath( root, [ 1, 0 ], ( filter ) => ( {
			...filter,
			value: [ 'y' ],
		} ) );

		expect( next.filters[ 1 ].filters[ 0 ].value ).toEqual( [ 'y' ] );
		expect( next.filters[ 0 ] ).toBe( root.filters[ 0 ] );
	} );

	it( 'takes a group away with its last condition', () => {
		const next = changeAtPath( root, [ 1, 0 ], () => null );

		expect( next.filters ).toEqual( [ leaf( 'a' ) ] );
	} );
} );

describe( 'the filter bar', () => {
	const group = any( leaf( 'status' ), leaf( 'name', 'contains', 'a' ) );
	const saved = [
		leaf( 'name', 'endsWith', 'z' ),
		leaf( 'status' ),
		group,
		leaf( 'status', 'isNone' ),
	];

	it( 'gets one condition per property, with an operator it knows', () => {
		expect( filterBarFilters( saved, fields ) ).toEqual( [
			leaf( 'status' ),
		] );
		expect( countConditions( saved ) ).toBe( 5 );
	} );

	it( 'keeps the conditions it does not show when one of its own changes', () => {
		const edited = leaf( 'status', 'isAny', [ 'y' ] );
		const added = leaf( 'name', 'contains', 'b' );

		expect(
			mergeFilterBarFilters( saved, [ edited, added ], fields )
		).toEqual( [ saved[ 0 ], edited, group, saved[ 3 ], added ] );
	} );

	it( 'keeps them when it is reset', () => {
		expect( mergeFilterBarFilters( saved, [], fields ) ).toEqual( [
			saved[ 0 ],
			group,
			saved[ 3 ],
		] );
	} );
} );

it( 'leaves out conditions without a value, and groups with nothing else', () => {
	const empty = leaf( 'status', 'isAny', [] );
	const half = leaf( 'size', 'between', [ 1, undefined ] );

	expect(
		usableFilters( [ any( empty, leaf( 'name' ) ), any( half ), empty ] )
	).toEqual( [ any( leaf( 'name' ) ) ] );
} );
