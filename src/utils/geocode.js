import { addQueryArgs } from '@wordpress/url';

import { siteLocale } from './siteDate';

// OpenStreetMap's public geocoder. Its usage policy allows one search per
// action the person takes, never a search per keystroke.
// https://operations.osmfoundation.org/policies/nominatim/
const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const RESULT_LIMIT = 5;
// About 100 m.
const SAME_SPOT_DEGREES = 0.001;

export async function searchPlaces( query, { signal } = {} ) {
	const response = await fetch(
		addQueryArgs( NOMINATIM_URL, {
			q: query,
			format: 'jsonv2',
			limit: RESULT_LIMIT,
			'accept-language': siteLocale(),
		} ),
		{ signal, headers: { Accept: 'application/json' } }
	);
	if ( ! response.ok ) {
		throw new Error( `Nominatim answered ${ response.status }` );
	}
	const results = await response.json();
	// A square can come back twice, as the square and as the path around it,
	// with the same name and close together. Places with the same name less
	// than about 100 m apart show once: the first, which is the most relevant.
	const kept = [];
	for ( const result of results ) {
		const name = result.name || result.display_name;
		const isRepeat = kept.some(
			( place ) =>
				place.name === name &&
				Math.abs( place.lat - result.lat ) < SAME_SPOT_DEGREES &&
				Math.abs( place.lon - result.lon ) < SAME_SPOT_DEGREES
		);
		if ( ! isRepeat ) {
			kept.push( { name, lat: result.lat, lon: result.lon, result } );
		}
	}
	return kept.map( ( { name, result } ) => ( {
		id: result.place_id,
		name,
		address: result.display_name,
		coords: `${ result.lat },${ result.lon }`,
	} ) );
}
