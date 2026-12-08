/**
 * Tests for `src/documents/preloadTraitFields.js`: a trait's collection and
 * fields load through the requests its property group makes, at once when
 * the field ids are known.
 */

const mockGetEntityRecord = jest.fn();
const mockGetEntityRecords = jest.fn();
jest.mock( '@wordpress/data', () => ( {
	__esModule: true,
	resolveSelect: () => ( {
		getEntityRecord: mockGetEntityRecord,
		getEntityRecords: mockGetEntityRecords,
	} ),
} ) );

jest.mock( '@wordpress/core-data', () => ( {
	__esModule: true,
	store: 'core',
} ) );

import preloadTraitFields from '../../../src/documents/preloadTraitFields';
import { buildFieldListQuery } from '../../../src/collections';

beforeEach( () => {
	mockGetEntityRecord
		.mockReset()
		.mockResolvedValue( { id: 3, meta: { cortext_fields: [ '11', 12 ] } } );
	mockGetEntityRecords.mockReset().mockResolvedValue( [] );
} );

describe( 'preloadTraitFields', () => {
	it( 'loads the collection, then the fields it lists', async () => {
		await preloadTraitFields( 3 );

		expect( mockGetEntityRecord ).toHaveBeenCalledWith(
			'postType',
			'crtxt_document',
			3
		);
		expect( mockGetEntityRecords ).toHaveBeenCalledWith(
			'postType',
			'crtxt_field',
			buildFieldListQuery( [ 11, 12 ] )
		);
	} );

	it( 'loads known fields without waiting for the collection', () => {
		mockGetEntityRecord.mockReturnValue( new Promise( () => {} ) );

		preloadTraitFields( 3, [ 11, 12 ] );

		expect( mockGetEntityRecords ).toHaveBeenCalledTimes( 1 );
		expect( mockGetEntityRecords ).toHaveBeenCalledWith(
			'postType',
			'crtxt_field',
			buildFieldListQuery( [ 11, 12 ] )
		);
	} );

	it( 'settles when a request fails', async () => {
		mockGetEntityRecord.mockRejectedValue( new Error( 'Nope' ) );

		await expect( preloadTraitFields( 3 ) ).resolves.toBeUndefined();
	} );
} );
