import { addQueryArgs } from '@wordpress/url';

import { toRecordId } from '../hooks/fieldIds';

const OSM_URL = 'https://www.openstreetmap.org/';
const MAP_ZOOM = 16;

// A place's coordinates and address sit next to its text in the row's meta,
// under `place-coords-<id>`, as "lat,lon", and `place-address-<id>`.
export function placeCoordsKey( fieldId ) {
	return `place-coords-${ toRecordId( fieldId ) }`;
}

export function placeAddressKey( fieldId ) {
	return `place-address-${ toRecordId( fieldId ) }`;
}

// What goes with a place's text, from its row's meta.
export function placeDetails( meta, fieldId ) {
	return {
		coords: meta?.[ placeCoordsKey( fieldId ) ],
		address: meta?.[ placeAddressKey( fieldId ) ],
	};
}

// A place saved from the editor carries its text, coordinates and address
// together until it's saved, so they are written in one request.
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
		[ placeAddressKey( fieldId ) ]: value.address ?? '',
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

const COORDINATE = String.raw`([+-]?\d+(?:\.\d+)?)\s*°?(?:\s*(\d+(?:\.\d+)?)\s*['′’])?(?:\s*(\d+(?:\.\d+)?)\s*(?:["″”]|''))?\s*`;
const COORDINATES_PATTERN = new RegExp(
	`^\\(?\\s*${ COORDINATE }([NS]?)\\s*[,;\\s]\\s*${ COORDINATE }([EWO]?)\\s*\\)?$`,
	'i'
);
// Decimal places kept, about 1 cm, like PlaceValue in PHP.
const PRECISION = 7;

function degrees( whole, minutes = 0, seconds = 0, side = '' ) {
	const size =
		Math.abs( whole ) + Number( minutes ) / 60 + Number( seconds ) / 3600;
	// West is O in Spanish, French and Portuguese.
	const isNegative = whole.startsWith( '-' ) || /[SWO]/i.test( side );
	return Number( ( isNegative ? -size : size ).toFixed( PRECISION ) );
}

/**
 * Reads coordinates as someone types them or copies them from a map: in
 * decimal degrees ("38.7223, -9.1393") or in degrees, minutes and seconds
 * ("38°43′20″N 9°8′21″W"), latitude first.
 *
 * @param {string} text Typed text.
 * @return {string} The coordinates as `"lat,lon"`, or '' when they aren't any.
 */
export function readCoordinates( text ) {
	const match = COORDINATES_PATTERN.exec( String( text ?? '' ).trim() );
	if ( ! match ) {
		return '';
	}
	const lat = degrees( ...match.slice( 1, 5 ) );
	const lon = degrees( ...match.slice( 5, 9 ) );
	return Math.abs( lat ) <= 90 && Math.abs( lon ) <= 180
		? `${ lat },${ lon }`
		: '';
}
