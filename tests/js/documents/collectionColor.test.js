import {
	collectionColorOf,
	collectionColorStyle,
	collectionColorVar,
} from '../../../src/documents/collectionColor';

describe( 'collection colors', () => {
	it( 'names a hue by its variable', () => {
		expect( collectionColorVar( 2 ) ).toBe( 'var(--cortext-collection-2)' );
		expect( collectionColorStyle( 5 ) ).toEqual( {
			'--cortext-ref-color': 'var(--cortext-collection-5)',
		} );
	} );

	it( 'has no hue for anything but the six', () => {
		expect( collectionColorVar( 6 ) ).toBe( undefined );
		expect( collectionColorVar( -1 ) ).toBe( undefined );
		expect( collectionColorStyle( undefined ) ).toBe( undefined );
	} );

	it( 'takes the stored hue, or one the id picks for a collection from before colors', () => {
		expect( collectionColorOf( 40, 3 ) ).toBe( 3 );
		expect( collectionColorOf( 40, -1 ) ).toBe( 4 );
		expect( collectionColorOf( 40, undefined ) ).toBe( 4 );
	} );
} );
