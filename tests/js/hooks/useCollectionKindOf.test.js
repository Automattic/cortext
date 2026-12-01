/**
 * Tests for `src/hooks/useCollectionKindOf.js`: reads what a collection is a
 * kind of and repeats the write while the server still has documents to bring
 * along. `@wordpress/api-fetch` is mocked so each case controls the responses,
 * and `canUser` answers whether the current user can edit the collection.
 */

import { act, renderHook, waitFor } from '@testing-library/react';

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );
jest.mock( '@wordpress/core-data', () => ( {
	__esModule: true,
	store: 'core',
} ) );
const mockCanEdit = { current: true };
jest.mock( '@wordpress/data', () => ( {
	useSelect: ( selector ) =>
		selector( () => ( {
			canUser: () => mockCanEdit.current,
		} ) ),
} ) );
jest.mock( '../../../src/hooks/rowInvalidation', () => ( {
	notifyCollectionRowsChanged: jest.fn(),
} ) );

import apiFetch from '@wordpress/api-fetch';
import useCollectionKindOf from '../../../src/hooks/useCollectionKindOf';
import { notifyCollectionRowsChanged } from '../../../src/hooks/rowInvalidation';

const PEOPLE = { id: 2, title: 'People' };
const PATH = '/cortext/v1/documents/7/kind-of';

beforeEach( () => {
	mockCanEdit.current = true;
	apiFetch.mockReset();
	notifyCollectionRowsChanged.mockReset();
} );

describe( 'useCollectionKindOf', () => {
	it( 'loads what the collection is a kind of', async () => {
		apiFetch.mockResolvedValue( { collections: [ PEOPLE ], remaining: 0 } );

		const { result } = renderHook( () => useCollectionKindOf( 7 ) );

		expect( result.current.isResolving ).toBe( true );
		await waitFor( () =>
			expect( result.current.isResolving ).toBe( false )
		);
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );
		expect( apiFetch ).toHaveBeenCalledWith( { path: PATH } );
		expect( result.current.collections ).toEqual( [ PEOPLE ] );
		expect( result.current.remaining ).toBe( 0 );
	} );

	it( 'repeats the write while documents are left, then refreshes the views', async () => {
		apiFetch
			.mockResolvedValueOnce( { collections: [], remaining: 0 } )
			.mockResolvedValueOnce( {
				collections: [ PEOPLE ],
				remaining: 150,
			} )
			.mockResolvedValueOnce( { collections: [ PEOPLE ], remaining: 50 } )
			.mockResolvedValueOnce( { collections: [ PEOPLE ], remaining: 0 } );
		const { result } = renderHook( () => useCollectionKindOf( 7 ) );
		await waitFor( () =>
			expect( result.current.isResolving ).toBe( false )
		);

		await act( () => result.current.setKindOf( [ 2 ] ) );

		expect( apiFetch ).toHaveBeenCalledTimes( 4 );
		expect( apiFetch ).toHaveBeenLastCalledWith( {
			path: PATH,
			method: 'PUT',
			data: { collection_ids: [ 2 ] },
		} );
		expect( result.current.collections ).toEqual( [ PEOPLE ] );
		expect( result.current.remaining ).toBe( 0 );
		expect( result.current.isSaving ).toBe( false );
		expect( notifyCollectionRowsChanged ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'carries on with documents that were left behind', async () => {
		apiFetch
			.mockResolvedValueOnce( { collections: [ PEOPLE ], remaining: 30 } )
			.mockResolvedValueOnce( { collections: [ PEOPLE ], remaining: 0 } );

		const { result } = renderHook( () => useCollectionKindOf( 7 ) );

		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 2 ) );
		expect( apiFetch ).toHaveBeenLastCalledWith( {
			path: PATH,
			method: 'PUT',
			data: { collection_ids: [ 2 ] },
		} );
		await waitFor( () => expect( result.current.remaining ).toBe( 0 ) );
	} );

	it( 'leaves documents left behind alone when the user can only read the collection', async () => {
		mockCanEdit.current = false;
		apiFetch
			.mockResolvedValueOnce( { collections: [ PEOPLE ], remaining: 30 } )
			.mockRejectedValueOnce( new Error( 'Forbidden' ) );

		const { result } = renderHook( () => useCollectionKindOf( 7 ) );

		await waitFor( () =>
			expect( result.current.isResolving ).toBe( false )
		);
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );
		expect( apiFetch ).toHaveBeenCalledWith( { path: PATH } );
		expect( result.current.remaining ).toBe( 30 );
		expect( result.current.isSaving ).toBe( false );
		expect( result.current.error ).toBeNull();
	} );

	it( 'refreshes the views when a later batch fails', async () => {
		apiFetch
			.mockResolvedValueOnce( { collections: [], remaining: 0 } )
			.mockResolvedValueOnce( { collections: [ PEOPLE ], remaining: 50 } )
			.mockRejectedValueOnce( new Error( 'Offline' ) );
		const { result } = renderHook( () => useCollectionKindOf( 7 ) );
		await waitFor( () =>
			expect( result.current.isResolving ).toBe( false )
		);

		await act( () => result.current.setKindOf( [ 2 ] ) );

		expect( result.current.remaining ).toBe( 50 );
		expect( result.current.error ).toEqual( new Error( 'Offline' ) );
		expect( notifyCollectionRowsChanged ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'keeps the link and the error when a write fails', async () => {
		const error = new Error( "Couldn't set what this is a kind of." );
		apiFetch
			.mockResolvedValueOnce( { collections: [ PEOPLE ], remaining: 0 } )
			.mockRejectedValueOnce( error );
		const { result } = renderHook( () => useCollectionKindOf( 7 ) );
		await waitFor( () =>
			expect( result.current.isResolving ).toBe( false )
		);

		await act( () => result.current.setKindOf( [ 9 ] ) );

		expect( result.current.error ).toBe( error );
		expect( result.current.collections ).toEqual( [ PEOPLE ] );
		expect( result.current.isSaving ).toBe( false );
		expect( notifyCollectionRowsChanged ).not.toHaveBeenCalled();
	} );
} );
