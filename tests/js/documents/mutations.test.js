jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

import apiFetch from '@wordpress/api-fetch';
import { runAbility } from '../../../src/abilities/runAbility';

import { DOCUMENT_POST_TYPE } from '../../../src/collections';
import {
	duplicateDocumentRecord,
	receiveCanonicalDocumentRecord,
} from '../../../src/documents/mutations';

describe( 'document mutation cache updates', () => {
	beforeEach( () => {
		jest.clearAllMocks();
	} );

	it( 'caches a canonical record without invalidating list queries', () => {
		const receiveEntityRecords = jest.fn();
		const record = { id: 17, title: { raw: 'Canonical' } };

		expect(
			receiveCanonicalDocumentRecord( record, receiveEntityRecords )
		).toBe( record );
		expect( receiveEntityRecords ).toHaveBeenCalledWith(
			'postType',
			DOCUMENT_POST_TYPE,
			[ record ],
			undefined,
			false
		);
	} );

	it( 'ignores missing canonical records', () => {
		const receiveEntityRecords = jest.fn();

		expect(
			receiveCanonicalDocumentRecord( null, receiveEntityRecords )
		).toBeNull();
		expect( receiveEntityRecords ).not.toHaveBeenCalled();
	} );

	it( 'duplicates through the ability and caches the copy', async () => {
		const receiveEntityRecords = jest.fn();
		const post = { id: 23, title: { raw: 'Copy' }, status: 'private' };
		runAbility.mockResolvedValue( { id: 23, skipped_fields: [ 7 ] } );
		apiFetch.mockResolvedValue( post );

		await expect(
			duplicateDocumentRecord( { id: 12 }, receiveEntityRecords )
		).resolves.toEqual( { ...post, skipped_fields: [ 7 ] } );

		expect( runAbility ).toHaveBeenCalledWith(
			'cortext/duplicate-document',
			{ id: 12 }
		);
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/wp/v2/crtxt_documents/23?context=edit',
		} );
		expect( receiveEntityRecords ).toHaveBeenCalledWith(
			'postType',
			DOCUMENT_POST_TYPE,
			[ post ],
			undefined,
			false
		);
	} );

	it( 'rejects without caching a record when the ability fails', async () => {
		const receiveEntityRecords = jest.fn();
		const error = new Error( 'Duplicate failed' );
		runAbility.mockRejectedValue( error );

		await expect(
			duplicateDocumentRecord( { id: 12 }, receiveEntityRecords )
		).rejects.toBe( error );

		expect( apiFetch ).not.toHaveBeenCalled();
		expect( receiveEntityRecords ).not.toHaveBeenCalled();
	} );
} );
