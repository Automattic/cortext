import { searchPlaces } from '../../../src/utils/geocode';

describe( 'searchPlaces', () => {
	afterEach( () => {
		delete global.fetch;
	} );

	it( 'asks Nominatim for five places and keeps what a place needs', async () => {
		global.fetch = jest.fn().mockResolvedValue( {
			ok: true,
			json: async () => [
				{
					place_id: 7,
					name: 'Puerta del Sol',
					display_name: 'Puerta del Sol, Madrid, España',
					lat: '40.4169',
					lon: '-3.7035',
				},
				{
					place_id: 8,
					name: '',
					display_name: 'Calle Mayor 3, Madrid, España',
					lat: '40.4155',
					lon: '-3.7074',
				},
			],
		} );

		const results = await searchPlaces( 'Sol, Madrid' );

		const url = new URL( global.fetch.mock.calls[ 0 ][ 0 ] );
		expect( url.origin + url.pathname ).toBe(
			'https://nominatim.openstreetmap.org/search'
		);
		expect( url.searchParams.get( 'q' ) ).toBe( 'Sol, Madrid' );
		expect( url.searchParams.get( 'format' ) ).toBe( 'jsonv2' );
		expect( url.searchParams.get( 'limit' ) ).toBe( '5' );
		expect( results ).toEqual( [
			{
				id: 7,
				name: 'Puerta del Sol',
				address: 'Puerta del Sol, Madrid, España',
				coords: '40.4169,-3.7035',
			},
			{
				id: 8,
				name: 'Calle Mayor 3, Madrid, España',
				address: 'Calle Mayor 3, Madrid, España',
				coords: '40.4155,-3.7074',
			},
		] );
	} );

	it( 'keeps one place when the same name comes back a few metres apart', async () => {
		global.fetch = jest.fn().mockResolvedValue( {
			ok: true,
			json: async () => [
				{
					place_id: 1,
					name: 'Plaza Mayor',
					display_name: 'Plaza Mayor, Madrid, 28012, España',
					lat: '40.4153949',
					lon: '-3.7069974',
				},
				{
					place_id: 2,
					name: 'Plaza Mayor',
					display_name: 'Plaza Mayor, Madrid, 28013, España',
					lat: '40.4152692',
					lon: '-3.7073626',
				},
				{
					place_id: 3,
					name: 'Plaza Mayor',
					display_name: 'Plaza Mayor, Salamanca, España',
					lat: '40.9650',
					lon: '-5.6640',
				},
			],
		} );

		const results = await searchPlaces( 'Plaza Mayor' );

		expect( results.map( ( result ) => result.id ) ).toEqual( [ 1, 3 ] );
	} );

	it( 'fails when Nominatim refuses the search', async () => {
		global.fetch = jest
			.fn()
			.mockResolvedValue( { ok: false, status: 429 } );

		await expect( searchPlaces( 'Madrid' ) ).rejects.toThrow( '429' );
	} );
} );
