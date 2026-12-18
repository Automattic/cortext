/**
 * Pure-function tests for `src/components/document-tree.js`: flat-to-tree
 * building, cycle detection, drag-drop reorder math, and next-child
 * menu_order allocation.
 */

import {
	buildTree,
	collectAncestorIds,
	firstDocumentInTree,
	isDescendantOf,
	computeDropTarget,
	dropDestination,
	moveDestinations,
	nextChildOrder,
} from '../../src/components/document-tree';

function makePage( id, parent = 0, menuOrder = 0 ) {
	return { id, parent, menu_order: menuOrder };
}

describe( 'buildTree', () => {
	it( 'nests children under their parents', () => {
		const pages = [ makePage( 1 ), makePage( 2, 1 ), makePage( 3, 2 ) ];
		const roots = buildTree( pages );

		expect( roots ).toHaveLength( 1 );
		expect( roots[ 0 ].page.id ).toBe( 1 );
		expect( roots[ 0 ].children ).toHaveLength( 1 );
		expect( roots[ 0 ].children[ 0 ].page.id ).toBe( 2 );
		expect( roots[ 0 ].children[ 0 ].children[ 0 ].page.id ).toBe( 3 );
	} );

	it( 'promotes orphans (missing parent) to roots', () => {
		const pages = [ makePage( 1 ), makePage( 2, 999 ) ];
		const roots = buildTree( pages );

		expect( roots.map( ( r ) => r.page.id ).sort() ).toEqual( [ 1, 2 ] );
	} );

	it( 'sorts siblings by menu_order, then id', () => {
		const pages = [
			makePage( 3, 0, 0 ),
			makePage( 1, 0, 2 ),
			makePage( 2, 0, 0 ),
		];
		const roots = buildTree( pages );

		expect( roots.map( ( r ) => r.page.id ) ).toEqual( [ 2, 3, 1 ] );
	} );
} );

describe( 'firstDocumentInTree', () => {
	it( 'returns null when there are no pages', () => {
		expect( firstDocumentInTree( [] ) ).toBeNull();
	} );

	it( 'returns the first root page using sidebar tree ordering', () => {
		const pages = [
			makePage( 3, 0, 0 ),
			makePage( 1, 0, 2 ),
			makePage( 2, 0, 0 ),
			makePage( 4, 2, 0 ),
		];

		expect( firstDocumentInTree( pages ).id ).toBe( 2 );
	} );
} );

describe( 'collectAncestorIds', () => {
	it( 'collects ancestors nearest parent first', () => {
		const pages = [ makePage( 1 ), makePage( 2, 1 ), makePage( 3, 2 ) ];

		expect( collectAncestorIds( 3, pages ) ).toEqual( [ 2, 1 ] );
	} );

	it( 'returns empty for a root page', () => {
		expect( collectAncestorIds( 1, [ makePage( 1 ) ] ) ).toEqual( [] );
	} );

	it( 'stops when an ancestor is missing', () => {
		const pages = [ makePage( 2, 1 ), makePage( 3, 2 ) ];

		expect( collectAncestorIds( 3, pages ) ).toEqual( [ 2 ] );
	} );
} );

describe( 'isDescendantOf', () => {
	const pages = [
		makePage( 1 ),
		makePage( 2, 1 ),
		makePage( 3, 2 ),
		makePage( 4 ),
	];

	it( 'returns true across a multi-level chain', () => {
		expect( isDescendantOf( 3, 1, pages ) ).toBe( true );
	} );

	it( 'returns false for siblings or unrelated pages', () => {
		expect( isDescendantOf( 4, 1, pages ) ).toBe( false );
	} );

	it( 'returns false when the page is missing', () => {
		expect( isDescendantOf( 999, 1, pages ) ).toBe( false );
	} );
} );

describe( 'computeDropTarget', () => {
	it( 'returns null when dragging onto itself', () => {
		const pages = [ makePage( 1 ), makePage( 2 ) ];
		expect( computeDropTarget( 1, 1, 'before', pages ) ).toBeNull();
	} );

	it( 'blocks cycles (ancestor dropped onto descendant)', () => {
		const pages = [ makePage( 1 ), makePage( 2, 1 ), makePage( 3, 2 ) ];
		expect( computeDropTarget( 1, 3, 'inside', pages ) ).toBeNull();
	} );

	it( '"before" on a root reshuffles root-sibling menu_order', () => {
		const pages = [
			makePage( 1, 0, 0 ),
			makePage( 2, 0, 1 ),
			makePage( 3, 0, 2 ),
		];
		const updates = computeDropTarget( 3, 1, 'before', pages );

		expect( updates[ 0 ] ).toEqual( { id: 3, parent: 0, menu_order: 0 } );
		expect( updates.slice( 1 ) ).toEqual(
			expect.arrayContaining( [
				{ id: 1, menu_order: 1 },
				{ id: 2, menu_order: 2 },
			] )
		);
	} );

	it( '"after" on a root places the dragged page right after', () => {
		const pages = [
			makePage( 1, 0, 0 ),
			makePage( 2, 0, 1 ),
			makePage( 3, 0, 2 ),
		];
		const updates = computeDropTarget( 3, 1, 'after', pages );

		expect( updates[ 0 ] ).toEqual( { id: 3, parent: 0, menu_order: 1 } );
		expect( updates.slice( 1 ) ).toEqual(
			expect.arrayContaining( [ { id: 2, menu_order: 2 } ] )
		);
	} );

	it( '"inside" reparents and appends as last child', () => {
		const pages = [
			makePage( 1 ),
			makePage( 2, 1, 0 ),
			makePage( 3, 1, 1 ),
			makePage( 4 ),
		];
		const updates = computeDropTarget( 4, 1, 'inside', pages );

		expect( updates ).toEqual( [ { id: 4, parent: 1, menu_order: 2 } ] );
	} );

	it( 'returns null for a same-parent, same-slot move', () => {
		const pages = [ makePage( 1, 0, 0 ), makePage( 2, 0, 1 ) ];
		expect( computeDropTarget( 1, 2, 'before', pages ) ).toBeNull();
	} );

	it( 'puts the dragged update first and only includes siblings whose menu_order changes', () => {
		const pages = [
			makePage( 1, 0, 0 ),
			makePage( 2, 0, 1 ),
			makePage( 3, 0, 2 ),
		];
		// Drag page 1 to "after" page 2: page 3 stays at menu_order 2, so it
		// should NOT appear in the update list, while page 2 shifts to 0.
		const updates = computeDropTarget( 1, 2, 'after', pages );

		expect( updates[ 0 ].id ).toBe( 1 );
		expect( updates.map( ( u ) => u.id ) ).toEqual(
			expect.arrayContaining( [ 1, 2 ] )
		);
		expect( updates.every( ( u ) => u.id !== 3 ) ).toBe( true );
	} );
} );

describe( 'dropDestination', () => {
	const pages = [
		makePage( 1, 0, 0 ),
		makePage( 2, 1, 0 ),
		makePage( 3, 1, 1 ),
		makePage( 4, 0, 1 ),
	];

	it( 'gives the parent and slot among the other children', () => {
		expect( dropDestination( 4, 3, 'before', pages ) ).toMatchObject( {
			parent: 1,
			index: 1,
		} );
		expect( dropDestination( 4, 3, 'after', pages ) ).toMatchObject( {
			parent: 1,
			index: 2,
		} );
		expect( dropDestination( 4, 1, 'inside', pages ) ).toMatchObject( {
			parent: 1,
			index: 2,
		} );
	} );

	it( 'takes the top level as inside 0', () => {
		expect( dropDestination( 3, 0, 'inside', pages ) ).toMatchObject( {
			parent: 0,
			index: 2,
		} );
	} );

	it( 'leaves out the document itself, its descendants and unknown places', () => {
		expect( dropDestination( 1, 1, 'inside', pages ) ).toBeNull();
		expect( dropDestination( 1, 2, 'after', pages ) ).toBeNull();
		expect( dropDestination( 1, 99, 'before', pages ) ).toBeNull();
		expect( dropDestination( 1, 99, 'inside', pages ) ).toBeNull();
	} );
} );

describe( 'computeDropTarget at the top level', () => {
	it( 'moves a child to the end of the top level', () => {
		const pages = [
			makePage( 1, 0, 0 ),
			makePage( 2, 1, 0 ),
			makePage( 3 ),
		];
		expect( computeDropTarget( 2, 0, 'inside', pages ) ).toEqual( [
			{ id: 2, parent: 0, menu_order: 2 },
			{ id: 3, menu_order: 1 },
		] );
	} );
} );

describe( 'moveDestinations', () => {
	// 1
	//   2
	//     3
	// 4
	//   5 (takes no children)
	const pages = [
		makePage( 1, 0, 0 ),
		makePage( 2, 1, 0 ),
		makePage( 3, 2, 0 ),
		makePage( 4, 0, 1 ),
		makePage( 5, 4, 0 ),
	];
	const canHoldChildren = ( page ) => page.id !== 5;
	const ids = ( places ) => places.map( ( place ) => place.id );

	it( 'lists the top level, then every document it can go inside, in tree order', () => {
		expect( ids( moveDestinations( 3, pages, canHoldChildren ) ) ).toEqual(
			[ 0, 1, 4 ]
		);
	} );

	it( 'leaves out the document, its descendants and its current parent', () => {
		expect( ids( moveDestinations( 1, pages, canHoldChildren ) ) ).toEqual(
			[ 4 ]
		);
		expect( ids( moveDestinations( 5, pages, canHoldChildren ) ) ).toEqual(
			[ 0, 1, 2, 3 ]
		);
	} );

	it( 'gives each place the documents above it', () => {
		const places = moveDestinations( 4, pages, canHoldChildren );
		expect(
			places.map( ( place ) => [
				place.id,
				place.ancestors.map( ( page ) => page.id ),
			] )
		).toEqual( [
			[ 1, [] ],
			[ 2, [ 1 ] ],
			[ 3, [ 1, 2 ] ],
		] );
	} );

	it( 'returns nothing for a document that is not loaded', () => {
		expect( moveDestinations( 99, pages, canHoldChildren ) ).toEqual( [] );
	} );
} );

describe( 'nextChildOrder', () => {
	it( 'returns 0 for an empty parent', () => {
		expect( nextChildOrder( 1, [ makePage( 1 ) ] ) ).toBe( 0 );
	} );

	it( 'returns max(menu_order) + 1 otherwise', () => {
		const pages = [
			makePage( 1 ),
			makePage( 2, 1, 0 ),
			makePage( 3, 1, 4 ),
			makePage( 4, 1, 2 ),
		];
		expect( nextChildOrder( 1, pages ) ).toBe( 5 );
	} );
} );
