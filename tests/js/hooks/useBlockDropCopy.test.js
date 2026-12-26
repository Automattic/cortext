/**
 * Tests for `copySpot` in `src/hooks/useBlockDropCopy.js`: where the copy of
 * the dragged blocks goes for each drop the editor can do.
 */

import {
	canOpenBeside,
	copySpot,
	incomingBlocks,
} from '../../../src/hooks/useBlockDropCopy';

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

	it( 'says which side of a block the drop goes on', () => {
		expect(
			spotFor( {
				rootClientId: '',
				index: 2,
				operation: 'group',
				nearestSide: 'left',
			} )
		).toMatchObject( { rootClientId: '', index: 2, side: 'left' } );
	} );
} );

describe( 'canOpenBeside', () => {
	const select = {
		getBlockParents: ( id ) => ( id === 'inside' ? [ 'last' ] : [] ),
	};
	const canOpen = ( index, dragged ) =>
		canOpenBeside(
			select,
			{ rootClientId: '', index, order: ORDER[ '' ] },
			dragged,
			BODY_START
		);

	it( 'makes room beside a block of the document', () => {
		expect( canOpen( 2, [ 'last' ] ) ).toBe( true );
	} );

	it( 'leaves alone the header, the dragged blocks and what holds them', () => {
		expect( canOpen( 1, [ 'last' ] ) ).toBe( false );
		expect( canOpen( 2, [ 'empty', 'first' ] ) ).toBe( false );
		expect( canOpen( 4, [ 'inside' ] ) ).toBe( false );
	} );
} );

describe( 'incomingBlocks', () => {
	const files = ( ...types ) => ( {
		types: [ 'Files' ],
		items: types.map( ( type ) => ( { kind: 'file', type } ) ),
	} );

	it( 'takes a lone image for an image and other files for files', () => {
		const image = [ { name: 'core/image' } ];
		const file = [ { name: 'core/file' } ];
		expect( incomingBlocks( files( 'image/png' ) ) ).toEqual( image );
		expect( incomingBlocks( files( '' ) ) ).toEqual( image );
		expect( incomingBlocks( files( 'application/pdf' ) ) ).toEqual( file );
		expect( incomingBlocks( files( 'image/png', 'image/png' ) ) ).toEqual(
			file
		);
	} );

	it( 'reads the blocks an inserter drag announces', () => {
		expect(
			incomingBlocks( {
				types: [ 'wp-block:core/heading' ],
				items: [],
			} )
		).toEqual( [ { name: 'core/heading' } ] );
	} );

	it( 'says nothing about any other drag', () => {
		expect( incomingBlocks( { types: [ 'text/html' ], items: [] } ) ).toBe(
			null
		);
	} );
} );
