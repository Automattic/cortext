import { parsePlaceCoords, placeCoordsKey } from '../../../src/utils/place';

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
