import apiFetch from '@wordpress/api-fetch';

import { reloadDocument } from '../../../src/folder/useFolderChanges';

jest.mock( '@wordpress/api-fetch' );

describe( 'reloadDocument', () => {
	afterEach( () => jest.resetAllMocks() );

	it( 'drops the editor edits and loads the record the file left', async () => {
		const record = { id: 12, content: { raw: 'from the file' } };
		apiFetch.mockResolvedValue( record );
		const clear = jest.fn();
		const receive = jest.fn();

		await expect( reloadDocument( 12, { clear, receive } ) ).resolves.toBe(
			record
		);

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/wp/v2/crtxt_documents/12?context=edit',
		} );
		expect( clear ).toHaveBeenCalledWith(
			'postType',
			'crtxt_document',
			12
		);
		expect( receive ).toHaveBeenCalledWith(
			'postType',
			'crtxt_document',
			[ record ],
			undefined,
			true
		);
	} );

	it( 'keeps the edits when the document can’t be loaded', async () => {
		apiFetch.mockRejectedValue( new Error( 'gone' ) );
		const clear = jest.fn();

		await expect(
			reloadDocument( 12, { clear, receive: jest.fn() } )
		).resolves.toBeNull();
		expect( clear ).not.toHaveBeenCalled();
	} );
} );
