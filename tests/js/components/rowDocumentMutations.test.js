import { renderHook } from '@testing-library/react';

const mockSaveEntityRecord = jest.fn();
jest.mock( '@wordpress/data', () => ( {
	...jest.requireActual( '@wordpress/data' ),
	useDispatch: () => ( { saveEntityRecord: mockSaveEntityRecord } ),
} ) );
const mockTouchRecent = jest.fn();
jest.mock( '../../../src/hooks/useRecents', () => ( {
	useRecents: () => ( { touchRecent: mockTouchRecent } ),
} ) );

import {
	rowDocumentFieldPayload,
	saveRowDocumentField,
	useSaveRowDocumentField,
} from '../../../src/components/rowDocumentMutations';
import { DOCUMENT_POST_TYPE } from '../../../src/collections';

describe( 'rowDocumentMutations', () => {
	it( 'saves title as a top-level document attribute', async () => {
		const saveEntityRecord = jest.fn().mockResolvedValue( { id: 9 } );

		const saved = await saveRowDocumentField(
			saveEntityRecord,
			9,
			'title',
			'New title'
		);

		expect( saveEntityRecord ).toHaveBeenCalledWith(
			'postType',
			DOCUMENT_POST_TYPE,
			{ id: 9, title: 'New title' },
			{ throwOnError: true }
		);
		expect( saved ).toEqual( { id: 9 } );
	} );

	it( 'saves a place and its coordinates together', () => {
		expect(
			rowDocumentFieldPayload( 'field-7', {
				text: 'Madrid',
				coords: '40.4168,-3.7038',
			} )
		).toEqual( {
			meta: {
				'field-7': 'Madrid',
				'place-coords-7': '40.4168,-3.7038',
				'place-address-7': '',
			},
		} );
	} );

	it( 'saves the users and guests of a person property together', () => {
		expect(
			rowDocumentFieldPayload( 'field-7', {
				users: [ 3 ],
				guests: [ { name: 'Rosa Ortega' } ],
			} )
		).toEqual( {
			meta: {
				'field-7': [ 3 ],
				'person-guests-7': '[{"name":"Rosa Ortega"}]',
			},
		} );
		expect(
			rowDocumentFieldPayload( 'field-7', { users: [], guests: [] } )
				.meta[ 'person-guests-7' ]
		).toBeNull();
	} );

	it( 'saves only the changed collection field in meta', async () => {
		const saveEntityRecord = jest.fn().mockResolvedValue( { id: 9 } );

		expect( rowDocumentFieldPayload( 'field-7', 'Open' ) ).toEqual( {
			meta: { 'field-7': 'Open' },
		} );

		await saveRowDocumentField( saveEntityRecord, 9, 'field-7', 'Open' );

		expect( saveEntityRecord ).toHaveBeenCalledWith(
			'postType',
			DOCUMENT_POST_TYPE,
			{ id: 9, meta: { 'field-7': 'Open' } },
			{ throwOnError: true }
		);
	} );

	it( 'rejects with the original error when saving a field fails', async () => {
		const error = new Error( 'Save failed' );
		const saveEntityRecord = jest.fn().mockRejectedValue( error );

		await expect(
			saveRowDocumentField( saveEntityRecord, 9, 'field-7', 'Blocked' )
		).rejects.toBe( error );
	} );
} );

describe( 'useSaveRowDocumentField', () => {
	beforeEach( () => {
		mockSaveEntityRecord.mockReset();
		mockTouchRecent.mockReset();
	} );

	it( 'records the row in Recents once the field is saved', async () => {
		mockSaveEntityRecord.mockResolvedValue( { id: 9 } );
		const { result } = renderHook( () => useSaveRowDocumentField() );

		const save = result.current( 9, 'field-7', 'Open' );
		expect( mockTouchRecent ).not.toHaveBeenCalled();

		expect( await save ).toEqual( { id: 9 } );
		expect( mockTouchRecent ).toHaveBeenCalledTimes( 1 );
		expect( mockTouchRecent ).toHaveBeenCalledWith( { id: 9 } );
	} );

	it( 'leaves Recents alone when the caller asks for it', async () => {
		mockSaveEntityRecord.mockResolvedValue( { id: 9 } );
		const { result } = renderHook( () => useSaveRowDocumentField() );

		await result.current( 9, 'field-7', 'Open', { recordRecent: false } );

		expect( mockSaveEntityRecord ).toHaveBeenCalledTimes( 1 );
		expect( mockTouchRecent ).not.toHaveBeenCalled();
	} );

	it( 'leaves Recents alone when the save fails', async () => {
		const error = new Error( 'Save failed' );
		mockSaveEntityRecord.mockRejectedValue( error );
		const { result } = renderHook( () => useSaveRowDocumentField() );

		await expect( result.current( 9, 'field-7', 'Open' ) ).rejects.toBe(
			error
		);
		expect( mockTouchRecent ).not.toHaveBeenCalled();
	} );
} );
