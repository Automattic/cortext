/**
 * Tests for `src/documents/labels.js`: the permanent delete confirmation.
 */

import { permanentDeleteDocumentConfirmation } from '../../../src/documents/labels';

describe( 'permanentDeleteDocumentConfirmation', () => {
	it( 'says a collection keeps the documents that live elsewhere', () => {
		const dialog = permanentDeleteDocumentConfirmation(
			{ cortext_defines_trait: true },
			{ total: 4 }
		);

		expect( dialog.message ).toBe(
			"Delete this collection and the documents that are only in it? Documents that are also in another collection or in the sidebar aren't deleted. This can't be undone."
		);
		expect( dialog.requireTypeToConfirm ).toBe( true );
	} );

	it( 'counts the nested documents of any other document', () => {
		const dialog = permanentDeleteDocumentConfirmation( {}, { total: 2 } );

		expect( dialog.message ).toBe(
			"Delete this document and 2 nested documents? This can't be undone."
		);
	} );
} );
