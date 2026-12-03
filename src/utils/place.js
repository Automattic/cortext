import { addQueryArgs } from '@wordpress/url';

import { toRecordId } from '../hooks/fieldIds';

const OSM_URL = 'https://www.openstreetmap.org/';
const MAP_ZOOM = 16;

// A place's coordinates sit next to its text in the row's meta, under
// `place-coords-<id>`, as "lat,lon".
export function placeCoordsKey( fieldId ) {
	return `place-coords-${ toRecordId( fieldId ) }`;
}

// A place picked in the editor carries its text and coordinates together
// until it's saved, so both are written in one request.
export function isPlaceValue( value ) {
	return (
		value !== null &&
		typeof value === 'object' &&
		! Array.isArray( value ) &&
		'text' in value &&
		'coords' in value
	);
}

export function placeText( value ) {
	return isPlaceValue( value ) ? value.text : value ?? '';
}

export function placeMeta( fieldId, value ) {
	return {
		[ fieldId ]: value.text,
		[ placeCoordsKey( fieldId ) ]: value.coords,
	};
}

export function parsePlaceCoords( coords ) {
	const [ lat, lon ] = String( coords ?? '' )
		.split( ',' )
		.map( ( part ) => part.trim() );
	if ( ! lat || ! lon || ! isFinite( lat ) || ! isFinite( lon ) ) {
		return null;
	}
	return { lat, lon };
}

// The spot on OpenStreetMap when the place has coordinates, otherwise a
// search for its text.
export function placeMapUrl( text, coords ) {
	const point = parsePlaceCoords( coords );
	if ( point ) {
		return `${ addQueryArgs( OSM_URL, {
			mlat: point.lat,
			mlon: point.lon,
		} ) }#map=${ MAP_ZOOM }/${ point.lat }/${ point.lon }`;
	}
	return addQueryArgs( `${ OSM_URL }search`, { query: text } );
}
