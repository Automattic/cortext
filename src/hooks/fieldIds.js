// ID converters between the three forms in play across the block:
//
// - DataViews row/meta keys: `field-<id>` for custom fields; `title`,
//   `created_at`, `created_by`, `modified_at`, `modified_by` for the
//   non-custom columns.
// - Field record IDs in REST routes: numeric post IDs.
// - Collection `meta.cortext_fields` storage: stringified post IDs (the meta
//   is `'type' => 'string', 'single' => false` server-side).
//
// `toRecordId` is the gate the management UI calls before offering rename /
// duplicate / delete — non-custom columns return null and the UI hides the
// schema action affordance for them.

const FIELD_PREFIX = 'field-';

export function toRecordId( dataViewId ) {
	if ( typeof dataViewId !== 'string' ) {
		return null;
	}
	if ( ! dataViewId.startsWith( FIELD_PREFIX ) ) {
		return null;
	}
	const tail = dataViewId.slice( FIELD_PREFIX.length );
	if ( ! /^\d+$/.test( tail ) ) {
		return null;
	}
	return Number( tail );
}

const PROPERTY_META_KEY =
	/^(?:field|place-coords|place-address|person-guests)-(\d+)$/;

/**
 * The property a document's meta key belongs to. A place and a person take
 * several keys, which only make sense together.
 *
 * @param {string} key Meta key.
 * @return {number|null} Its ID, or null for what isn't a property's value.
 */
export function propertyIdOfMetaKey( key ) {
	const match = PROPERTY_META_KEY.exec( key );
	return match ? Number( match[ 1 ] ) : null;
}

/**
 * The entries of `meta` that changed. All of a property's keys come when one
 * of them did.
 *
 * @param {Object}   meta      Meta values.
 * @param {Function} isChanged Called with the key and the value.
 * @return {Array[]} Entries.
 */
export function changedMetaEntries( meta, isChanged ) {
	const owner = ( key ) => propertyIdOfMetaKey( key ) ?? key;
	const entries = Object.entries( meta ?? {} );
	const changed = new Set(
		entries
			.filter( ( entry ) => isChanged( ...entry ) )
			.map( ( [ key ] ) => owner( key ) )
	);
	return entries.filter( ( [ key ] ) => changed.has( owner( key ) ) );
}

export function toDataViewId( recordId ) {
	const id = Number( recordId );
	if ( ! Number.isFinite( id ) || id <= 0 ) {
		return null;
	}
	return `${ FIELD_PREFIX }${ id }`;
}

export function toMetaFieldsString( recordId ) {
	const id = Number( recordId );
	if ( ! Number.isFinite( id ) || id <= 0 ) {
		return null;
	}
	return String( id );
}

const PROPERTY_META_PREFIXES = [
	FIELD_PREFIX,
	'place-coords-',
	'place-address-',
	'person-guests-',
];

/**
 * Whether a document's meta key holds a property's value, or part of it.
 *
 * @param {string} key Meta key.
 * @return {boolean} False for what the document itself has, such as its icon.
 */
export function isPropertyMetaKey( key ) {
	return PROPERTY_META_PREFIXES.some( ( prefix ) =>
		key.startsWith( prefix )
	);
}
