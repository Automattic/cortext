import {
	DOCUMENT_PEEK_KIND,
	getPeekKind,
} from '../../../../src/components/peek/kinds';

describe( 'getPeekKind', () => {
	it( 'opens documents, custom collection rows and unnamed types as documents', () => {
		expect( getPeekKind( 'crtxt_document' ) ).toBe( DOCUMENT_PEEK_KIND );
		expect( getPeekKind( 'crtxt_tasks' ) ).toBe( DOCUMENT_PEEK_KIND );
		expect( getPeekKind( null ) ).toBe( DOCUMENT_PEEK_KIND );
	} );
} );

describe( 'DOCUMENT_PEEK_KIND', () => {
	it( 'has no full-screen address without an id', () => {
		expect(
			DOCUMENT_PEEK_KIND.getFullScreenLocation( { id: 0, slug: 'x' } )
		).toBeNull();
	} );
} );
