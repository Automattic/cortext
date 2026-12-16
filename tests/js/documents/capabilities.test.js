import { documentFeatures } from '../../../src/documents/capabilities';

describe( 'documentFeatures', () => {
	it( 'lets pages and rows hold pages, but not collections', () => {
		expect( documentFeatures( { cortext_in_tree: true } ) ).toEqual( {
			hierarchy: true,
			canCreateChild: true,
		} );
		expect( documentFeatures( { cortext_in_tree: false } ) ).toEqual( {
			hierarchy: false,
			canCreateChild: true,
		} );
		expect(
			documentFeatures( {
				cortext_in_tree: true,
				cortext_defines_trait: true,
			} )
		).toEqual( { hierarchy: true, canCreateChild: false } );
	} );
} );
