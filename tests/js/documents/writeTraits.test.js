/**
 * Tests for `src/documents/writeTraits.js`: taking one trait off keeps every
 * other membership the server has now.
 */

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

import apiFetch from '@wordpress/api-fetch';
import {
	addDocumentTrait,
	removeDocumentTrait,
} from '../../../src/documents/writeTraits';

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

describe( 'addDocumentTrait', () => {
	beforeEach( () => apiFetch.mockReset() );

	it( 'adds the trait to the memberships the server has now', async () => {
		apiFetch
			.mockResolvedValueOnce( { collections: [ { id: 1 }, { id: 4 } ] } )
			.mockResolvedValueOnce( { collections: [] } );

		await addDocumentTrait( 7, 3, jest.fn() );

		expect( apiFetch ).toHaveBeenNthCalledWith( 2, {
			path: '/cortext/v1/documents/7/traits',
			method: 'PUT',
			data: { collection_ids: [ 1, 4, 3 ] },
		} );
	} );

	it( 'keeps two adds made at once on the same document', async () => {
		let serverIds = [];
		apiFetch.mockImplementation( async ( { method, data } ) => {
			if ( method === 'PUT' ) {
				serverIds = data.collection_ids;
			}
			return { collections: serverIds.map( ( id ) => ( { id } ) ) };
		} );

		await Promise.all( [
			addDocumentTrait( 7, 3, jest.fn() ),
			addDocumentTrait( 7, 5, jest.fn() ),
		] );

		expect( serverIds ).toEqual( [ 3, 5 ] );
	} );

	it( 'keeps an add and a removal made at once', async () => {
		let serverIds = [ 1, 2 ];
		apiFetch.mockImplementation( async ( { method, data } ) => {
			if ( method === 'PUT' ) {
				serverIds = data.collection_ids;
			}
			return { collections: serverIds.map( ( id ) => ( { id } ) ) };
		} );

		await Promise.all( [
			addDocumentTrait( 7, 3, jest.fn() ),
			removeDocumentTrait( 7, 1, jest.fn() ),
		] );

		expect( serverIds ).toEqual( [ 2, 3 ] );
	} );

	it( 'writes nothing when the document already has the trait, but refreshes what shows it', async () => {
		apiFetch.mockResolvedValueOnce( { collections: [ { id: 3 } ] } );
		const invalidate = jest.fn();

		await addDocumentTrait( 7, 3, invalidate );

		expect( apiFetch ).toHaveBeenCalledTimes( 1 );
		expect( invalidate ).toHaveBeenCalledWith( 'getEntityRecord', [
			'postType',
			'crtxt_document',
			7,
		] );
	} );
} );
