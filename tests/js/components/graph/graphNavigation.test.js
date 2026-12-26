import {
	closestToward,
	isInView,
} from '../../../../src/components/graph/graphNavigation';

const RIGHT = [ 1, 0 ];
const from = { id: 1, x: 0, y: 0 };

describe( 'closestToward', () => {
	it( 'goes to the nearest document that way', () => {
		const near = { id: 2, x: 10, y: 0 };
		const far = { id: 3, x: 50, y: 0 };

		expect(
			closestToward( from, [ from, far, near ], RIGHT, new Set() )
		).toBe( near );
	} );

	it( 'leaves out documents off to the side or behind', () => {
		const above = { id: 2, x: 2, y: -40 };
		const behind = { id: 3, x: -10, y: 0 };

		expect(
			closestToward( from, [ above, behind ], RIGHT, new Set() )
		).toBeNull();
	} );

	it( 'prefers a linked document that is a little farther', () => {
		const unlinked = { id: 2, x: 10, y: 0 };
		const linked = { id: 3, x: 14, y: 0 };

		expect(
			closestToward( from, [ unlinked, linked ], RIGHT, new Set( [ 3 ] ) )
		).toBe( linked );
	} );

	it( 'still takes a much nearer unlinked document', () => {
		const unlinked = { id: 2, x: 10, y: 0 };
		const linked = { id: 3, x: 80, y: 0 };

		expect(
			closestToward( from, [ unlinked, linked ], RIGHT, new Set( [ 3 ] ) )
		).toBe( unlinked );
	} );
} );

describe( 'isInView', () => {
	const transform = { x: 100, y: 50, k: 2 };
	const size = { width: 400, height: 300 };

	it( 'says whether a document falls inside the map', () => {
		expect( isInView( { x: 100, y: 50 }, transform, size ) ).toBe( true );
		expect( isInView( { x: 200, y: 50 }, transform, size ) ).toBe( false );
	} );

	it( 'leaves out documents too close to an edge', () => {
		const node = { x: 140, y: 50 };

		expect( isInView( node, transform, size ) ).toBe( true );
		expect( isInView( node, transform, size, 60 ) ).toBe( false );
	} );
} );
