/**
 * Tests for `src/documents/writeTraits.js`: taking one trait off keeps every
 * other membership the server has now.
 */

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

import apiFetch from '@wordpress/api-fetch';
import { removeDocumentTrait } from '../../../src/documents/writeTraits';

describe( 'removeDocumentTrait', () => {
	it( 'writes the current memberships without the removed trait', async () => {
		apiFetch
			.mockResolvedValueOnce( {
				collections: [ { id: 1 }, { id: 3 }, { id: 5 } ],
			} )
			.mockResolvedValueOnce( { collections: [ { id: 1 }, { id: 5 } ] } );
		const invalidate = jest.fn();

		await removeDocumentTrait( 7, 3, invalidate );

		expect( apiFetch ).toHaveBeenNthCalledWith( 1, {
			path: '/cortext/v1/documents/7/traits',
		} );
		expect( apiFetch ).toHaveBeenNthCalledWith( 2, {
			path: '/cortext/v1/documents/7/traits',
			method: 'PUT',
			data: { collection_ids: [ 1, 5 ] },
		} );
		expect( invalidate ).toHaveBeenCalledWith( 'getEntityRecord', [
			'postType',
			'crtxt_document',
			7,
		] );
	} );
} );
