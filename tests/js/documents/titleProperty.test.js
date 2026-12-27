import {
	titleLabelIn,
	titlePropertyLabel,
	withTitleProperty,
} from '../../../src/documents/titleProperty';

describe( 'titlePropertyLabel', () => {
	it( 'uses the collection’s name', () => {
		expect( titlePropertyLabel( 'Recipe' ) ).toBe( 'Recipe' );
	} );

	it.each( [ undefined, null, '', '  ' ] )(
		'says "Title" when the name is %p',
		( name ) => {
			expect( titlePropertyLabel( name ) ).toBe( 'Title' );
		}
	);
} );

describe( 'titleLabelIn', () => {
	it( 'finds the name among a document’s properties', () => {
		expect( titleLabelIn( withTitleProperty( [], 'Recipe' ) ) ).toBe(
			'Recipe'
		);
	} );

	it( 'says "Title" for a document without properties', () => {
		expect( titleLabelIn( undefined ) ).toBe( 'Title' );
	} );
} );
