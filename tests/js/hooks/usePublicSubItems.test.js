import { act, renderHook, waitFor } from '@testing-library/react';
import { speak } from '@wordpress/a11y';

import usePublicSubItems, {
	SUB_ITEMS_ERROR,
} from '../../../src/hooks/usePublicSubItems';

jest.mock( '@wordpress/a11y', () => ( { speak: jest.fn() } ) );

const ROWS = [
	{ id: 1, child_count: 2 },
	{ id: 2, child_count: 0 },
];
const ROWS_INIT = {
	url: 'https://example.com/rows',
	mode: 'pages',
	nested: true,
	query: { trait: 5, source: '9.signed', parent: '0', per_page: 25 },
};

const answer = ( rows, totalPages = 1 ) => ( {
	ok: true,
	json: async () => ( { rows, totalPages } ),
} );
const requested = () =>
	window.fetch.mock.calls.map( ( [ url ] ) =>
		Object.fromEntries( new URL( url ).searchParams )
	);
const shownIds = ( result ) => result.current.rows.map( ( { id } ) => id );

describe( 'usePublicSubItems', () => {
	beforeEach( () => {
		window.fetch = jest.fn();
		speak.mockClear();
	} );

	afterEach( () => {
		delete window.fetch;
	} );

	it( 'leaves a view on one level as it is', () => {
		const { result } = renderHook( () =>
			usePublicSubItems( { ...ROWS_INIT, nested: false }, ROWS )
		);

		expect( result.current ).toEqual( { rows: ROWS, subItems: null } );
	} );

	it( 'reads sub-items the first time a row opens, with the signed query', async () => {
		window.fetch.mockResolvedValue( answer( [ { id: 11 }, { id: 12 } ] ) );
		const { result } = renderHook( () =>
			usePublicSubItems( ROWS_INIT, ROWS )
		);
		expect( shownIds( result ) ).toEqual( [ 1, 2 ] );
		expect( window.fetch ).not.toHaveBeenCalled();

		act( () => result.current.subItems.toggleRow( 1 ) );
		expect( result.current.subItems.loadingIds.has( 1 ) ).toBe( true );
		await waitFor( () =>
			expect( shownIds( result ) ).toEqual( [ 1, 11, 12, 2 ] )
		);
		expect( result.current.subItems.loadingIds.has( 1 ) ).toBe( false );
		expect( result.current.subItems.depths.get( 11 ) ).toBe( 1 );
		expect( requested() ).toEqual( [
			{
				trait: '5',
				source: '9.signed',
				parent: '1',
				per_page: '100',
				page: '1',
			},
		] );

		act( () => result.current.subItems.toggleRow( 1 ) );
		expect( shownIds( result ) ).toEqual( [ 1, 2 ] );
		act( () => result.current.subItems.toggleRow( 1 ) );
		expect( shownIds( result ) ).toEqual( [ 1, 11, 12, 2 ] );
		expect( window.fetch ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'reads every page of a row with many sub-items', async () => {
		window.fetch.mockImplementation( async ( url ) =>
			answer(
				[
					{
						id:
							10 +
							Number( new URL( url ).searchParams.get( 'page' ) ),
					},
				],
				2
			)
		);
		const { result } = renderHook( () =>
			usePublicSubItems( ROWS_INIT, ROWS )
		);

		act( () => result.current.subItems.toggleRow( 1 ) );

		await waitFor( () =>
			expect( shownIds( result ) ).toEqual( [ 1, 11, 12, 2 ] )
		);
	} );

	it( 'closes a row whose sub-items fail, says so, and tries again', async () => {
		window.fetch.mockResolvedValueOnce( { ok: false, status: 500 } );
		const { result } = renderHook( () =>
			usePublicSubItems( ROWS_INIT, ROWS )
		);

		act( () => result.current.subItems.toggleRow( 1 ) );
		await waitFor( () =>
			expect( result.current.subItems.failedIds.has( 1 ) ).toBe( true )
		);
		expect( result.current.subItems.expandedIds.has( 1 ) ).toBe( false );
		expect( speak ).toHaveBeenCalledWith( SUB_ITEMS_ERROR, 'assertive' );

		window.fetch.mockResolvedValueOnce( answer( [ { id: 11 } ] ) );
		act( () => result.current.subItems.toggleRow( 1 ) );
		await waitFor( () =>
			expect( shownIds( result ) ).toEqual( [ 1, 11, 2 ] )
		);
		expect( result.current.subItems.failedIds.has( 1 ) ).toBe( false );
	} );
} );
