import apiFetch from '@wordpress/api-fetch';

import {
	applyFileChange,
	reloadDocument,
	reloadImage,
	reloadUnlessEdited,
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

describe( 'an image with a new look', () => {
	afterEach( () => jest.resetAllMocks() );

	it( 'loads the image again', async () => {
		const record = { id: 30, source_url: 'tram-1234abcd.png' };
		apiFetch.mockResolvedValue( record );
		const receive = jest.fn();

		await reloadImage( 30, receive );

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/wp/v2/media/30?context=edit',
		} );
		expect( receive ).toHaveBeenCalledWith( 'root', 'media', [ record ] );
	} );

	it( 'leaves a document with unsaved edits alone', async () => {
		await expect(
			reloadUnlessEdited( 12, {
				hasEdits: () => true,
				getBlocks: () => undefined,
				clear: jest.fn(),
				receive: jest.fn(),
			} )
		).resolves.toBe( false );

		expect( apiFetch ).not.toHaveBeenCalled();
	} );
} );

describe( 'applyFileChange', () => {
	afterEach( () => jest.resetAllMocks() );

	it( 'loads the file’s version when nothing is being edited', async () => {
		apiFetch.mockResolvedValue( { id: 12 } );
		const clear = jest.fn();

		await expect(
			applyFileChange( 12, {
				hasEdits: () => false,
				getBlocks: () => undefined,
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
			applyFileChange( 12, {
				hasEdits: () => true,
				getBlocks: () => undefined,
				clear,
				receive,
			} )
		).resolves.toBe( 'held' );

		expect( apiFetch ).toHaveBeenNthCalledWith( 1, {
			path: '/cortext/v1/folder/hold/12',
			method: 'POST',
		} );
		expect( clear ).not.toHaveBeenCalled();
		expect( receive ).toHaveBeenCalled();
	} );

	it( 'keeps what was typed while the file’s version loaded', async () => {
		let isEdited = false;
		apiFetch.mockImplementation( async () => {
			isEdited = true;
			return { id: 12 };
		} );
		const clear = jest.fn();

		await expect(
			applyFileChange( 12, {
				hasEdits: () => isEdited,
				getBlocks: () => undefined,
				clear,
				receive: jest.fn(),
			} )
		).resolves.toBe( 'held' );

		expect( clear ).not.toHaveBeenCalled();
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/folder/hold/12',
			method: 'POST',
		} );
	} );

	it.each( [
		[ 'goes on', false, [ {}, {} ] ],
		[ 'just stopped', true, [ {} ] ],
	] )( 'keeps typing that %s', async ( name, becomesEdit, typed ) => {
		jest.useFakeTimers();
		// As the editor does: typing changes the blocks at once, and only
		// counts as an edit after a pause.
		let blocks = typed[ 0 ];
		let isEdited = false;
		setTimeout( () => {
			isEdited = becomesEdit;
			blocks = typed[ typed.length - 1 ];
		}, 1000 );
		apiFetch.mockResolvedValue( { id: 12 } );
		const clear = jest.fn();

		const result = applyFileChange( 12, {
			hasEdits: () => isEdited,
			getBlocks: () => blocks,
			clear,
			receive: jest.fn(),
		} );
		await jest.advanceTimersByTimeAsync( 1200 );
		jest.useRealTimers();

		await expect( result ).resolves.toBe( 'held' );
		expect( clear ).not.toHaveBeenCalled();
	} );

	it( 'keeps the old revision when the file can’t be held', async () => {
		apiFetch.mockRejectedValueOnce( new Error( 'offline' ) );
		apiFetch.mockResolvedValue( { id: 12 } );
		const receive = jest.fn();

		await expect(
			applyFileChange( 12, {
				hasEdits: () => true,
				getBlocks: () => undefined,
				clear: jest.fn(),
				receive,
			} )
		).resolves.toBe( 'kept' );

		expect( receive ).not.toHaveBeenCalled();
	} );
} );
