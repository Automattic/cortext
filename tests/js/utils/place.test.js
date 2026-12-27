import {
	parsePlaceCoords,
	placeCoordsKey,
	readCoordinates,
} from '../../../src/utils/place';

describe( 'placeCoordsKey', () => {
	it( "names the coordinates' meta key after the field", () => {
		expect( placeCoordsKey( 'field-12' ) ).toBe( 'place-coords-12' );
	} );
} );

describe( 'parsePlaceCoords', () => {
	it( 'reads a stored "lat,lon"', () => {
		expect( parsePlaceCoords( '40.4168,-3.7038' ) ).toEqual( {
			lat: '40.4168',
			lon: '-3.7038',
		} );
	} );

	it.each( [ undefined, '', '40.4168', 'Madrid,Spain', ',' ] )(
		'has no point for %p',
		( coords ) => {
			expect( parsePlaceCoords( coords ) ).toBeNull();
		}
	);
} );

describe( 'readCoordinates', () => {
	it.each( [
		[ '38.7223, -9.1393', '38.7223,-9.1393' ],
		[ '(38.7223 -9.1393)', '38.7223,-9.1393' ],
		[ '33.86° S, 151.2° E', '-33.86,151.2' ],
		[ '38°43′20″N 9°8′21″W', '38.7222222,-9.1391667' ],
		[ '38°43\'20"N, 9°8\'21"O', '38.7222222,-9.1391667' ],
	] )( 'reads %s', ( typed, expected ) => {
		expect( readCoordinates( typed ) ).toBe( expected );
	} );

	it.each( [
		'',
		undefined,
		'38.7',
		'91, 0',
		'0, 181',
		'Calle Mayor 5, 28',
	] )( 'does not read %p', ( typed ) => {
		expect( readCoordinates( typed ) ).toBe( '' );
	} );
} );
