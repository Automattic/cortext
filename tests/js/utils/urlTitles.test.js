import apiFetch from '@wordpress/api-fetch';

jest.mock( '@wordpress/api-fetch', () => jest.fn() );

const answer = ( { row, field }, title = `Title ${ row }` ) => ( {
	row,
	field,
	url: `https://example.com/${ row }`,
	title,
	icon: '',
	loaded: title !== '',
} );

describe( 'url titles', () => {
	let titles;

	beforeEach( () => {
		jest.useFakeTimers();
		apiFetch.mockReset();
		jest.isolateModules( () => {
			titles = require( '../../../src/utils/urlTitles' );
		} );
	} );

	afterEach( () => {
		jest.useRealTimers();
	} );

	const ask = ( row ) =>
		titles.requestUrlTitle(
			row,
			'field-7',
			`https://example.com/${ row }`
		);
	const read = ( row ) =>
		titles.readUrlTitle( row, 'field-7', `https://example.com/${ row }` );

	it( 'asks for many links in one request, each once', async () => {
		apiFetch.mockImplementation( async ( { data } ) => ( {
			titles: data.items.map( ( item ) => answer( item ) ),
		} ) );

		for ( let row = 1; row <= 60; row++ ) {
			ask( row );
			ask( row );
		}
		await jest.runAllTimersAsync();
		ask( 1 );
		await jest.runAllTimersAsync();

		expect( apiFetch ).toHaveBeenCalledTimes( 1 );
		expect( apiFetch.mock.calls[ 0 ][ 0 ].data.items ).toHaveLength( 60 );
		expect( read( 60 ).title ).toBe( 'Title 60' );
	} );

	it( 'asks again for the links a time limit left out', async () => {
		apiFetch.mockImplementation( async ( { data } ) => ( {
			titles: [ answer( data.items[ 0 ] ) ],
		} ) );

		ask( 1 );
		ask( 2 );
		await jest.runAllTimersAsync();

		expect( apiFetch ).toHaveBeenCalledTimes( 2 );
		expect( read( 2 ).title ).toBe( 'Title 2' );
	} );

	it( 'gives no title for another address', async () => {
		apiFetch.mockImplementation( async ( { data } ) => ( {
			titles: data.items.map( ( item ) => answer( item ) ),
		} ) );
		ask( 1 );
		await jest.runAllTimersAsync();

		expect(
			titles.readUrlTitle( 1, 'field-7', 'https://example.com/other' )
		).toBeNull();
	} );

	it( 'stops after a failed request, and asks the next time', async () => {
		apiFetch.mockRejectedValue( new Error( 'offline' ) );
		ask( 1 );
		await jest.runAllTimersAsync();
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );

		ask( 1 );
		await jest.runAllTimersAsync();
		expect( apiFetch ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'keeps the title when a refresh gives none', async () => {
		apiFetch.mockResolvedValueOnce( {
			titles: [ answer( { row: 1, field: 7 } ) ],
		} );
		await expect( titles.refreshUrlTitle( 1, 'field-7' ) ).resolves.toBe(
			true
		);

		apiFetch.mockResolvedValueOnce( {
			titles: [ answer( { row: 1, field: 7 }, '' ) ],
		} );
		await expect( titles.refreshUrlTitle( 1, 'field-7' ) ).resolves.toBe(
			false
		);
		expect( read( 1 ).title ).toBe( 'Title 1' );
	} );
} );
