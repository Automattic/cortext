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
