import { act, renderHook, waitFor } from '@testing-library/react';

import usePublicRows, {
	isPublicSortSupported,
} from '../../../src/hooks/usePublicRows';
import { fetchRemainingRows } from '../../../src/hooks/fetchRemainingRows';

const supportedFields = [
	[ 11, 'text' ],
	[ 12, 'email' ],
	[ 13, 'url' ],
	[ 14, 'number' ],
	[ 15, 'date' ],
	[ 16, 'datetime' ],
	[ 17, 'checkbox' ],
	[ 18, 'select' ],
	[ 22, 'relation' ],
];

const unsupportedFields = [
	[ 21, 'multiselect' ],
	[ 23, 'rollup' ],
	[ 24, 'files' ],
];

const fieldDefs = [
	...supportedFields.map( ( [ id, type ] ) => ( {
		id,
		type,
		sortable: true,
	} ) ),
	...unsupportedFields.map( ( [ id, type ] ) => ( {
		id,
		type,
		sortable: false,
	} ) ),
];

const ROWS_URL = 'https://example.test/wp-json/cortext/v1/rows';

function rowsInit( overrides = {} ) {
	return {
		url: ROWS_URL,
		mode: 'pages',
		query: {
			trait: 7,
			context: 'view',
			per_page: 2,
			published_view: 'token',
		},
		firstPage: null,
		...overrides,
	};
}

function pageBody( page, totalPages = 2 ) {
	return {
		rows: [ { id: page } ],
		fields: fieldDefs,
		total: totalPages,
		totalPages,
	};
}

function mockFetchPages( totalPages = 2 ) {
	window.fetch = jest.fn( ( url ) =>
		Promise.resolve( {
			ok: true,
			json: () =>
				Promise.resolve(
					pageBody(
						Number( new URL( url ).searchParams.get( 'page' ) ),
						totalPages
					)
				),
		} )
	);
}

function requestParams( callIndex ) {
	return new URL( window.fetch.mock.calls[ callIndex ][ 0 ] ).searchParams;
}

afterEach( () => {
	delete window.fetch;
} );

describe( 'isPublicSortSupported', () => {
	it.each( supportedFields )( 'supports field-%s sorts', ( fieldId ) => {
		expect(
			isPublicSortSupported( { field: `field-${ fieldId }` }, fieldDefs )
		).toBe( true );
	} );

	it.each( unsupportedFields )(
		'does not support field-%s sorts',
		( fieldId ) => {
			expect(
				isPublicSortSupported(
					{ field: `field-${ fieldId }` },
					fieldDefs
				)
			).toBe( false );
		}
	);

	it.each( [
		'manual',
		'title',
		'created_at',
		'modified_at',
		'created_by',
		'modified_by',
	] )( 'supports the %s sort', ( field ) => {
		expect( isPublicSortSupported( { field } ) ).toBe( true );
	} );

	it( 'does not support unknown fields', () => {
		expect(
			isPublicSortSupported( { field: 'field-99' }, fieldDefs )
		).toBe( false );
	} );
} );

describe( 'usePublicRows', () => {
	it( 'paints the page that came with the HTML without a request', () => {
		mockFetchPages();
		const init = rowsInit( { firstPage: { page: 1, ...pageBody( 1 ) } } );

		const { result } = renderHook( () => usePublicRows( init, 1 ) );

		expect( window.fetch ).not.toHaveBeenCalled();
		expect( result.current ).toMatchObject( {
			data: [ { id: 1 } ],
			fields: fieldDefs,
			paginationInfo: { totalItems: 2, totalPages: 2 },
			isLoading: false,
			error: null,
			retry: expect.any( Function ),
		} );
	} );

	it( 'fetches again when the page that came with the HTML is from another day', async () => {
		mockFetchPages();
		const init = rowsInit( {
			daily: true,
			firstPage: {
				page: 1,
				...pageBody( 1 ),
				until: Date.now() / 1000 - 60,
			},
		} );
		const { result } = renderHook( () => usePublicRows( init, 1 ) );

		expect( result.current.data ).toEqual( [] );
		await waitFor( () =>
			expect( result.current.data ).toEqual( [ { id: 1 } ] )
		);
	} );

	it( 'fetches one page at a time, without a nonce or cookies', async () => {
		mockFetchPages();
		const init = rowsInit( { firstPage: { page: 1, ...pageBody( 1 ) } } );

		const { result, rerender } = renderHook(
			( { page } ) => usePublicRows( init, page ),
			{ initialProps: { page: 1 } }
		);
		rerender( { page: 2 } );

		// The rows already on screen stay while the next page loads.
		expect( result.current.data ).toEqual( [ { id: 1 } ] );
		expect( result.current.isLoading ).toBe( true );
		await waitFor( () => expect( result.current.isLoading ).toBe( false ) );

		expect( result.current.data ).toEqual( [ { id: 2 } ] );
		expect( window.fetch ).toHaveBeenCalledTimes( 1 );
		expect( window.fetch.mock.calls[ 0 ][ 0 ] ).toMatch(
			new RegExp( `^${ ROWS_URL }\\?` )
		);
		expect( window.fetch.mock.calls[ 0 ][ 1 ] ).toEqual( {
			credentials: 'omit',
		} );
		expect( Object.fromEntries( requestParams( 0 ) ) ).toEqual( {
			trait: '7',
			context: 'view',
			per_page: '2',
			published_view: 'token',
			page: '2',
		} );
	} );

	it( 'fetches the first page when none came with the HTML', async () => {
		mockFetchPages();

		const init = rowsInit();
		const { result } = renderHook( () => usePublicRows( init, 1 ) );

		await waitFor( () => expect( result.current.isLoading ).toBe( false ) );
		expect( window.fetch ).toHaveBeenCalledTimes( 1 );
		expect( requestParams( 0 ).get( 'page' ) ).toBe( '1' );
		expect( result.current.data ).toEqual( [ { id: 1 } ] );
	} );

	describe( 'by parts', () => {
		const answer = ( body ) =>
			window.fetch.mockResolvedValueOnce( {
				ok: true,
				json: () => Promise.resolve( { fields: fieldDefs, ...body } ),
			} );
		const query = { trait: 7, context: 'view', published_view: 'token' };
		beforeEach( () => {
			window.fetch = jest.fn();
		} );

		it( 'loads a part of each column of a board, and more of one', async () => {
			answer( {
				rows: [
					{ id: 1, position: 0 },
					{ id: 2, position: 3 },
				],
				columns: [
					{ key: 'option:Todo', total: 3, ids: [ 1, 2 ], tail: [] },
				],
			} );
			const init = rowsInit( { mode: 'columns', query } );
			const { result } = renderHook( () => usePublicRows( init, 1 ) );
			await waitFor( () =>
				expect( result.current.isLoading ).toBe( false )
			);

			const asked = requestParams( 0 );
			expect( asked.get( 'columns[size]' ) ).toBe( '25' );
			expect( asked.has( 'columns[field]' ) ).toBe( false );
			expect( asked.has( 'page' ) ).toBe( false );
			expect( result.current.columns[ 'option:Todo' ] ).toEqual( {
				total: 3,
				loaded: 2,
				rest: 1,
				until: 3,
			} );

			answer( {
				rows: [ { id: 3, position: 8 } ],
				columns: [
					{ key: 'option:Todo', total: 3, ids: [ 3 ], tail: [] },
				],
			} );
			await act( () => result.current.loadMore( 'option:Todo' ) );

			expect( requestParams( 1 ).get( 'columns[only]' ) ).toBe(
				'option:Todo'
			);
			expect( requestParams( 1 ).get( 'columns[from]' ) ).toBe( '2' );
			expect( result.current.data.map( ( { id } ) => id ) ).toEqual( [
				1, 2, 3,
			] );
			expect( result.current.columns[ 'option:Todo' ].rest ).toBe( 0 );
		} );

		it( 'loads the days on screen, and other ones as they show', async () => {
			answer( {
				rows: [ { id: 1, position: 0 } ],
				days: { undated: 4, more: {} },
			} );
			const init = rowsInit( { mode: 'days', query } );
			const { result, rerender } = renderHook(
				( { screen } ) => usePublicRows( init, 1, screen ),
				{
					initialProps: {
						screen: { first: '2026-11-30', last: '2027-01-03' },
					},
				}
			);
			await waitFor( () =>
				expect( result.current.isLoading ).toBe( false )
			);
			expect( requestParams( 0 ).get( 'days[from]' ) ).toBe(
				'2026-11-30'
			);
			expect( requestParams( 0 ).get( 'days[to]' ) ).toBe( '2027-01-03' );
			expect( result.current.days.undatedRest ).toBe( 4 );

			answer( {
				rows: [ { id: 2, position: 1 } ],
				days: { undated: 4, more: {} },
			} );
			rerender( {
				screen: { first: '2026-12-28', last: '2027-01-31' },
			} );
			await waitFor( () =>
				expect( result.current.data ).toEqual( [
					{ id: 2, position: 1 },
				] )
			);
		} );

		it( 'says which part failed, and loads it when asked again', async () => {
			answer( {
				rows: [ { id: 1, position: 0 } ],
				columns: [ { key: 'none', total: 2, ids: [ 1 ], tail: [] } ],
			} );
			const init = rowsInit( { mode: 'columns', query } );
			const { result } = renderHook( () => usePublicRows( init, 1 ) );
			await waitFor( () =>
				expect( result.current.isLoading ).toBe( false )
			);

			window.fetch.mockResolvedValueOnce( { ok: false, status: 500 } );
			await act( () => result.current.loadMore( 'none' ) );
			expect( result.current.partsFailed ).toEqual( [ 'none' ] );
			expect( result.current.data ).toHaveLength( 1 );

			answer( {
				rows: [ { id: 2, position: 1 } ],
				columns: [ { key: 'none', total: 2, ids: [ 2 ], tail: [] } ],
			} );
			await act( () => result.current.loadMore( 'none' ) );
			expect( result.current.partsFailed ).toEqual( [] );
			expect( result.current.data ).toHaveLength( 2 );
		} );
	} );

	it( 'reports a failed request and loads again on retry', async () => {
		window.fetch = jest.fn( () =>
			Promise.resolve( { ok: false, status: 500 } )
		);

		const init = rowsInit();
		const { result } = renderHook( () => usePublicRows( init, 1 ) );

		await waitFor( () => expect( result.current.isLoading ).toBe( false ) );
		expect( result.current.data ).toEqual( [] );
		expect( result.current.error ).toBeInstanceOf( Error );

		mockFetchPages();
		act( () => result.current.retry() );

		await waitFor( () =>
			expect( result.current.data ).toEqual( [ { id: 1 } ] )
		);
		expect( result.current.error ).toBeNull();
	} );

	it( 'keeps the rows it had when a later page fails', async () => {
		mockFetchPages();
		const init = rowsInit();
		const { result, rerender } = renderHook(
			( { page } ) => usePublicRows( init, page ),
			{ initialProps: { page: 1 } }
		);
		await waitFor( () =>
			expect( result.current.data ).toEqual( [ { id: 1 } ] )
		);

		window.fetch = jest.fn( () =>
			Promise.resolve( { ok: false, status: 500 } )
		);
		rerender( { page: 2 } );

		await waitFor( () => expect( result.current.error ).not.toBeNull() );
		expect( result.current.isLoading ).toBe( false );
		expect( result.current.data ).toEqual( [ { id: 1 } ] );
		expect( result.current.paginationInfo ).toEqual( {
			totalItems: 2,
			totalPages: 2,
		} );
	} );
} );

describe( 'fetchRemainingRows', () => {
	it( 'keeps at most four pages in flight and returns rows in page order', async () => {
		let inFlight = 0;
		let maxInFlight = 0;
		const resolvers = [];
		const fetchPage = jest.fn( ( page ) => {
			inFlight++;
			maxInFlight = Math.max( maxInFlight, inFlight );
			return new Promise( ( resolve ) => {
				resolvers.push( () => {
					inFlight--;
					resolve( { rows: [ { id: page } ] } );
				} );
			} );
		} );

		const promise = fetchRemainingRows( fetchPage, 10 );
		while ( fetchPage.mock.calls.length < 9 || resolvers.length ) {
			await act( async () => {
				// Finish the latest request first, to scramble arrival order.
				resolvers.pop()?.();
			} );
		}

		expect( maxInFlight ).toBe( 4 );
		expect( ( await promise ).map( ( row ) => row.id ) ).toEqual( [
			2, 3, 4, 5, 6, 7, 8, 9, 10,
		] );
	} );
} );
