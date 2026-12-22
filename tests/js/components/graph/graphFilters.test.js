import {
	OUTSIDE,
	buildGroups,
	groupColor,
	groupIds,
	nearbyGraph,
	relationName,
	searchMatches,
	subtitlesOf,
	visibleGraph,
	withColors,
} from '../../../../src/components/graph/graphFilters';

// Tasks (10) holds rows 1 and 2; Notes (20) holds row 3; page 4 is outside
// any collection. 1 links to 2 and 3, 3 links to 4.
const graph = {
	nodes: [
		{ id: 1, title: 'Write the plan', kind: 'row', collection: 10 },
		{ id: 2, title: 'Review the plan', kind: 'row', collection: 10 },
		{ id: 3, title: 'Kickoff notes', kind: 'row', collection: 20 },
		{ id: 4, title: 'Roadmap', kind: 'page', collection: null },
	],
	edges: [
		{ source: 1, target: 2, type: 'relation' },
		{ source: 1, target: 3, type: 'mention' },
		{ source: 3, target: 4, type: 'mention' },
	],
	collections: [
		{ id: 20, title: 'Notes', color: 5 },
		{ id: 10, title: 'Tasks', color: 2 },
	],
	truncated: false,
};

describe( 'buildGroups', () => {
	it( 'lists each collection with its count, then the documents outside', () => {
		expect( buildGroups( graph ) ).toEqual( [
			{
				key: 20,
				label: 'Notes',
				color: 5,
				count: 1,
			},
			{
				key: 10,
				label: 'Tasks',
				color: 2,
				count: 2,
			},
			{
				key: OUTSIDE,
				label: 'Outside collections',
				color: null,
				count: 1,
			},
		] );
	} );
} );

describe( 'withColors', () => {
	it( 'gives a collection and its documents the color it has in the app', () => {
		const { nodes } = withColors( {
			...graph,
			nodes: [ { id: 10, kind: 'collection' }, ...graph.nodes ],
		} );
		expect( nodes.map( ( node ) => node.color ) ).toEqual( [
			2,
			2,
			2,
			5,
			null,
		] );
	} );
} );

describe( 'groupColor', () => {
	it( 'reads the hue of a collection, and gray outside', () => {
		expect( groupColor( 0 ) ).toBe( 'var(--cortext-collection-0)' );
		expect( groupColor( null ) ).toBe( 'var(--cortext-option-gray-fg)' );
	} );
} );

describe( 'nearbyGraph', () => {
	const ids = ( { nodes } ) => nodes.map( ( node ) => node.id );

	it( 'goes as many links away as asked', () => {
		expect( ids( nearbyGraph( graph, 2, 1 ) ) ).toEqual( [ 1, 2 ] );
		expect( ids( nearbyGraph( graph, 2, 2 ) ) ).toEqual( [ 1, 2, 3 ] );
		expect( ids( nearbyGraph( graph, 2, 3 ) ) ).toEqual( [ 1, 2, 3, 4 ] );
	} );

	it( 'keeps the links between them and counts them again', () => {
		const near = nearbyGraph( graph, 2, 1 );
		expect( near.edges ).toEqual( [ graph.edges[ 0 ] ] );
		expect( near.nodes.map( ( node ) => node.degree ) ).toEqual( [ 1, 1 ] );
	} );
} );

describe( 'groupIds', () => {
	it( 'takes the documents of a collection, or the ones outside', () => {
		expect( groupIds( graph, 10 ) ).toEqual( new Set( [ 1, 2 ] ) );
		expect( groupIds( graph, OUTSIDE ) ).toEqual( new Set( [ 4 ] ) );
	} );
} );

describe( 'visibleGraph', () => {
	it( 'returns the graph as it is with nothing hidden', () => {
		expect( visibleGraph( graph, new Set() ) ).toBe( graph );
	} );

	it( 'drops a hidden collection and the documents left without links', () => {
		const visible = visibleGraph( graph, new Set( [ 20 ] ) );

		// Without Notes, the page outside collections links to nothing left.
		expect( visible.nodes.map( ( node ) => node.id ) ).toEqual( [ 1, 2 ] );
		// Each keeps only the links still on the map.
		expect( visible.nodes.map( ( node ) => node.degree ) ).toEqual( [
			1, 1,
		] );
		expect( visible.edges ).toEqual( [
			{ source: 1, target: 2, type: 'relation' },
		] );
	} );
} );

describe( 'searchMatches', () => {
	it( 'finds titles regardless of case, sorted, and lights their neighbors', () => {
		const { matches, lit } = searchMatches( graph, 'PLAN' );

		expect( matches.map( ( node ) => node.id ) ).toEqual( [ 2, 1 ] );
		expect( [ ...lit ].sort() ).toEqual( [ 1, 2, 3 ] );
	} );

	it( 'lights nothing for an empty search', () => {
		expect( searchMatches( graph, '  ' ) ).toEqual( {
			matches: [],
			lit: null,
		} );
	} );
} );

describe( 'subtitlesOf', () => {
	const sample = {
		...graph,
		nodes: [
			{ ...graph.nodes[ 0 ], degree: 2 },
			{ id: 10, title: 'Tasks', kind: 'collection', degree: 1 },
			{ ...graph.nodes[ 3 ], degree: 1 },
		],
	};

	it( 'names the collection', () => {
		expect( [ ...subtitlesOf( sample ).values() ] ).toEqual( [
			'Tasks',
			'Collection',
			'',
		] );
	} );

	it( 'adds the link count when asked', () => {
		expect( [
			...subtitlesOf( sample, { linkCounts: true } ).values(),
		] ).toEqual( [ 'Tasks · 2 links', 'Collection · 1 link', '1 link' ] );
	} );
} );

describe( 'relationName', () => {
	const edge = {
		source: 1,
		target: 2,
		type: 'relation',
		names: { 1: [ 'Books', 'Featured' ], 2: [ 'Publisher' ] },
	};

	it( 'reads the relation from the document in focus', () => {
		expect( relationName( edge, 1 ) ).toBe( 'Books, Featured' );
		expect( relationName( edge, 2 ) ).toBe( 'Publisher' );
	} );

	it( 'falls back to the other side, or nothing', () => {
		expect( relationName( { names: { 2: [ 'Publisher' ] } }, 1 ) ).toBe(
			'Publisher'
		);
		expect( relationName( { type: 'mention' }, 1 ) ).toBe( '' );
	} );
} );
