import apiFetch from '@wordpress/api-fetch';

import {
	applyFileChange,
	reloadDocument,
} from '../../../src/folder/useFolderChanges';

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

describe( 'applyFileChange', () => {
	afterEach( () => jest.resetAllMocks() );

	it( 'loads the file’s version when nothing is being edited', async () => {
		apiFetch.mockResolvedValue( { id: 12 } );
		const clear = jest.fn();

		await expect(
			applyFileChange( 12, {
				hasEdits: false,
				clear,
				receive: jest.fn(),
			} )
		).resolves.toBe( 'reloaded' );

		expect( clear ).toHaveBeenCalled();
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'holds the file and keeps unsaved edits', async () => {
		apiFetch.mockResolvedValue( { id: 12 } );
		const clear = jest.fn();
		const receive = jest.fn();

		await expect(
			applyFileChange( 12, { hasEdits: true, clear, receive } )
		).resolves.toBe( 'held' );

		expect( apiFetch ).toHaveBeenNthCalledWith( 1, {
			path: '/cortext/v1/folder/hold/12',
			method: 'POST',
		} );
		expect( clear ).not.toHaveBeenCalled();
		expect( receive ).toHaveBeenCalled();
	} );
} );
