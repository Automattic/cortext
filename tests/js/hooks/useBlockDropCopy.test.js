/**
 * Tests for `copySpot` in `src/hooks/useBlockDropCopy.js`: where the copy of
 * the dragged blocks goes for each drop the editor can do.
 */

import { copySpot } from '../../../src/hooks/useBlockDropCopy';

const ORDER = {
	'': [ 'title', 'properties', 'first', 'empty', 'last' ],
	column: [ 'inside' ],
};
const BODY_START = 2;

function spotFor( insertionPoint ) {
	return copySpot(
		{
			getBlockInsertionPoint: () => insertionPoint,
			getBlockOrder: ( rootClientId = '' ) => ORDER[ rootClientId ],
		},
		BODY_START
	);
}

describe( 'copySpot', () => {
	it( 'follows the drop target in the document and in a nested block', () => {
		expect(
			spotFor( { rootClientId: '', index: 4, operation: 'insert' } )
		).toMatchObject( { rootClientId: '', index: 4, order: ORDER[ '' ] } );
		expect(
			spotFor( { rootClientId: 'column', index: 0, operation: 'insert' } )
		).toMatchObject( {
			rootClientId: 'column',
			index: 0,
			order: ORDER.column,
		} );
	} );

	it( 'goes right under the header for a drop on it, where the block ends up', () => {
		expect( spotFor( { index: 0, operation: 'insert' } ) ).toMatchObject( {
			rootClientId: '',
			index: BODY_START,
		} );
	} );

	it( 'names the empty paragraph the drop replaces', () => {
		expect(
			spotFor( { rootClientId: '', index: 3, operation: 'replace' } )
				.replacedClientId
		).toBe( 'empty' );
	} );

	it( 'leaves a drop beside a block to the editor’s own line', () => {
		expect(
			spotFor( { rootClientId: '', index: 2, operation: 'group' } )
		).toBe( null );
	} );
} );
