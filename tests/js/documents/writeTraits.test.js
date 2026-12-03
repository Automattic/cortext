/**
 * Tests for `src/documents/writeTraits.js`: trait writes send what changed,
 * one after the other, an added trait's fields load before the app hears of
 * it, and an Undo sends the change back the other way.
 */

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

jest.mock( '../../../src/documents/preloadTraitFields', () => ( {
	__esModule: true,
	default: jest.fn( () => Promise.resolve() ),
} ) );

import apiFetch from '@wordpress/api-fetch';
import preloadTraitFields from '../../../src/documents/preloadTraitFields';
import { DOCUMENT_TRAITS_CHANGED_EVENT } from '../../../src/hooks/documentTraitsInvalidation';
import {
	addDocumentTrait,
	removeDocumentTrait,
	undoTraitChange,
} from '../../../src/documents/writeTraits';

beforeEach( () => {
	apiFetch.mockReset();
	preloadTraitFields.mockReset().mockResolvedValue();
} );

describe( 'removeDocumentTrait', () => {
	it( 'asks the server to take the trait off, without reading the set first', async () => {
		apiFetch.mockResolvedValueOnce( {
			collections: [ { id: 1 }, { id: 5 } ],
			added: [],
			removed: [ 3 ],
		} );
		const invalidate = jest.fn();

		await removeDocumentTrait( 7, 3, invalidate );

		expect( apiFetch ).toHaveBeenCalledTimes( 1 );
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/documents/7/traits',
			method: 'PATCH',
			data: { add: [], remove: [ 3 ] },
		} );
		expect( invalidate ).toHaveBeenCalledWith( 'getEntityRecord', [
			'postType',
			'crtxt_document',
			7,
		] );
	} );
} );

describe( 'addDocumentTrait', () => {
	it( 'asks the server to add the trait', async () => {
		apiFetch.mockResolvedValueOnce( { collections: [] } );

		await addDocumentTrait( 7, 3, jest.fn() );

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/documents/7/traits',
			method: 'PATCH',
			data: { add: [ 3 ], remove: [] },
		} );
	} );

	it( 'loads the fields alongside the write and announces the trait once they are in', async () => {
		let finishPatch;
		apiFetch.mockReturnValueOnce(
			new Promise( ( resolve ) => ( finishPatch = resolve ) )
		);
		let finishFields;
		preloadTraitFields.mockImplementation(
			( id ) =>
				new Promise( ( resolve ) => {
					if ( id === 3 ) {
						finishFields = resolve;
					} else {
						resolve();
					}
				} )
		);
		const announced = jest.fn();
		window.addEventListener( DOCUMENT_TRAITS_CHANGED_EVENT, announced );

		const write = addDocumentTrait( 7, 3, jest.fn(), [ 11, 12 ] );

		expect( preloadTraitFields ).toHaveBeenCalledWith( 3, [ 11, 12 ] );
		finishPatch( {
			collections: [ { id: 3 }, { id: 4 } ],
			added: [ 3, 4 ],
			removed: [],
		} );
		await new Promise( ( resolve ) => setTimeout( resolve, 0 ) );
		// The trait a Kind of link brought along loads too.
		expect( preloadTraitFields ).toHaveBeenCalledWith( 4 );
		expect( announced ).not.toHaveBeenCalled();

		finishFields();
		await write;

		expect( announced ).toHaveBeenCalledTimes( 1 );
		window.removeEventListener( DOCUMENT_TRAITS_CHANGED_EVENT, announced );
	} );

	it( 'loads nothing for a removal', async () => {
		apiFetch.mockResolvedValueOnce( { collections: [], removed: [ 3 ] } );

		await removeDocumentTrait( 7, 3, jest.fn() );

		expect( preloadTraitFields ).not.toHaveBeenCalled();
	} );

	it( 'sends two changes on the same document in the order they were made', async () => {
		const sent = [];
		let finishFirst;
		apiFetch.mockImplementation( ( { data } ) => {
			sent.push( data );
			if ( sent.length === 1 ) {
				return new Promise( ( resolve ) => {
					finishFirst = () => resolve( { collections: [] } );
				} );
			}
			return Promise.resolve( { collections: [] } );
		} );

		const first = addDocumentTrait( 7, 3, jest.fn() );
		const second = removeDocumentTrait( 7, 3, jest.fn() );
		await Promise.resolve();
		await Promise.resolve();
		expect( sent ).toHaveLength( 1 );
		finishFirst();
		await Promise.all( [ first, second ] );

		expect( sent ).toEqual( [
			{ add: [ 3 ], remove: [] },
			{ add: [], remove: [ 3 ] },
		] );
	} );
} );

describe( 'undoTraitChange', () => {
	it( 'takes off everything the change added and brings back what it removed', async () => {
		apiFetch.mockResolvedValueOnce( { collections: [] } );

		await undoTraitChange(
			7,
			{ collections: [], added: [ 3, 4 ], removed: [ 9 ] },
			jest.fn()
		);

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/documents/7/traits',
			method: 'PATCH',
			data: { add: [ 9 ], remove: [ 3, 4 ] },
		} );
	} );
} );
