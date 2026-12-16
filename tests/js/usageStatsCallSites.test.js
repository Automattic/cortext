import { act, renderHook } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';

import { changeDocumentTraits } from '../../src/documents/writeTraits';
import { useCreateField } from '../../src/hooks/useFieldMutations';

const mockCountFeature = jest.fn();

jest.mock( '../../src/usageStats', () => ( {
	countFeature: ( ...args ) => mockCountFeature( ...args ),
} ) );

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

jest.mock( '@wordpress/data', () => ( {
	select: jest.fn(),
	useDispatch: () => ( { invalidateResolution: jest.fn() } ),
} ) );

jest.mock( '../../src/documents/preloadTraitFields', () => ( {
	__esModule: true,
	default: () => Promise.resolve(),
} ) );

jest.mock( '../../src/hooks/documentLocatorInvalidation', () => ( {
	notifyDocumentLocatorChanged: jest.fn(),
} ) );

jest.mock( '../../src/hooks/documentTraitsInvalidation', () => ( {
	notifyDocumentTraitsChanged: jest.fn(),
} ) );

jest.mock( '../../src/hooks/rowInvalidation', () => ( {
	notifyCollectionRowsChanged: jest.fn(),
} ) );

// The names sent here must be in the server's `UsageStats::FEATURES`.
describe( 'feature counts at their call sites', () => {
	beforeEach( () => {
		mockCountFeature.mockClear();
		apiFetch.mockReset();
	} );

	it( 'counts adding a trait, not removing one', async () => {
		apiFetch.mockResolvedValue( { added: [], removed: [ 5 ] } );
		await changeDocumentTraits( 1, { remove: [ 5 ] }, jest.fn() );
		expect( mockCountFeature ).not.toHaveBeenCalled();

		apiFetch.mockResolvedValue( { added: [ 5 ], removed: [] } );
		await changeDocumentTraits( 1, { add: [ 5 ] }, jest.fn() );
		expect( mockCountFeature ).toHaveBeenCalledWith( 'trait' );
	} );

	it( 'counts new formula and relation properties only', async () => {
		apiFetch.mockResolvedValue( { id: 9 } );
		const { result } = renderHook( () => useCreateField( 3 ) );

		await act( () =>
			result.current.run( { title: 'Price', type: 'number' } )
		);
		await act( () =>
			result.current.run( { title: 'Total', type: 'formula' } )
		);
		await act( () =>
			result.current.run( { title: 'Author', type: 'relation' } )
		);

		expect( mockCountFeature.mock.calls ).toEqual( [
			[ 'formula' ],
			[ 'relation' ],
		] );
	} );
} );
