import {
	REVISION_HEADER,
	savedDocumentId,
	withFileRevision,
} from '../../../src/folder/fileRevision';

describe( 'withFileRevision', () => {
	const revisions = { 12: 3 };
	const getRevision = ( id ) => revisions[ id ];

	it( 'adds the revision to a save of a document with a file', () => {
		const options = {
			path: '/wp/v2/crtxt_documents/12?_locale=user',
			method: 'PUT',
			headers: { Accept: 'application/json' },
		};

		expect( withFileRevision( options, getRevision ).headers ).toEqual( {
			Accept: 'application/json',
			[ REVISION_HEADER ]: '3',
		} );
	} );

	it( 'leaves reads, other routes and documents without a file alone', () => {
		const read = { path: '/wp/v2/crtxt_documents/12' };
		const other = { path: '/cortext/v1/rows', method: 'POST' };
		const noFile = { path: '/wp/v2/crtxt_documents/99', method: 'POST' };

		expect( withFileRevision( read, getRevision ) ).toBe( read );
		expect( withFileRevision( other, getRevision ) ).toBe( other );
		expect( withFileRevision( noFile, getRevision ) ).toBe( noFile );
	} );

	it( 'reads the document id from a path or a URL', () => {
		expect(
			savedDocumentId( {
				url: 'http://x.test/wp-json/wp/v2/crtxt_documents/7/autosaves',
				method: 'post',
			} )
		).toBe( 7 );
		expect(
			savedDocumentId( {
				path: '/wp/v2/crtxt_documents/70',
				method: 'PATCH',
			} )
		).toBe( 70 );
	} );
} );
