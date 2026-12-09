import {
	DOCUMENT_PEEK_KIND,
	TEMPLATE_PEEK_KIND,
	getPeekAddress,
	getPeekKind,
	getPeekKindForUri,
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

describe( 'getPeekAddress', () => {
	it( 'is the full-screen address', () => {
		expect(
			getPeekAddress( {
				docId: 838,
				slug: 'launch-plan',
				postType: 'crtxt_document',
				collectionId: 7,
			} )
		).toBe( 'launch-plan-838' );
		expect( getPeekAddress( { docId: 0 } ) ).toBeNull();
	} );
} );

describe( 'getPeekKindForUri', () => {
	it( 'opens document addresses as documents', () => {
		expect( getPeekKindForUri( 'launch-plan-838' ) ).toBe(
			DOCUMENT_PEEK_KIND
		);
		expect( getPeekKindForUri( '838' ) ).toBe( DOCUMENT_PEEK_KIND );
	} );

	it( 'has no kind for addresses that are not one document', () => {
		expect( getPeekKindForUri( 'launch-plan' ) ).toBeNull();
		expect( getPeekKindForUri( 'trash' ) ).toBeNull();
		expect( getPeekKindForUri( 'settings/import' ) ).toBeNull();
		expect( getPeekKindForUri( 'traits' ) ).toBeNull();
	} );
} );

describe( 'TEMPLATE_PEEK_KIND', () => {
	it( 'opens templates as templates, full screen at their own address', () => {
		expect( getPeekKind( 'crtxt_template' ) ).toBe( TEMPLATE_PEEK_KIND );
		expect(
			getPeekAddress( {
				docId: 318,
				postType: 'crtxt_template',
				collectionId: 7,
			} )
		).toBe( 'templates/318' );
	} );

	it( 'opens centered, unlike rows', () => {
		expect( TEMPLATE_PEEK_KIND.defaultMode ).toBe( 'modal' );
		expect( DOCUMENT_PEEK_KIND.defaultMode ).toBe( 'side' );
	} );

	it( 'shows none of a document toolbar items', () => {
		expect(
			Object.values( TEMPLATE_PEEK_KIND.toolbar ).some( Boolean )
		).toBe( false );
	} );

	it( 'reads a template address as a template, and the lists as nothing', () => {
		expect( getPeekKindForUri( 'templates/318' ) ).toBe(
			TEMPLATE_PEEK_KIND
		);
		expect( getPeekKindForUri( 'templates' ) ).toBeNull();
		expect( getPeekKindForUri( 'tasks-210/templates' ) ).toBeNull();
	} );
} );
