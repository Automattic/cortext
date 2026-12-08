// Compares the property values two revisions stored.

export function metaValues( meta, key ) {
	if ( ! meta || ! Object.prototype.hasOwnProperty.call( meta, key ) ) {
		return [];
	}
	const value = meta[ key ];
	return Array.isArray( value ) ? value : [ value ];
}

export function valuesEqual( a, b ) {
	return JSON.stringify( a ?? [] ) === JSON.stringify( b ?? [] );
}

// The REST API reports an unset single-value key as its type's default, and
// the oldest revision has no predecessor to read values from. Both describe a
// property that holds nothing.
export function isBlank( values ) {
	return values.every(
		( value ) =>
			value === '' ||
			value === null ||
			value === undefined ||
			value === 0 ||
			value === false
	);
}

// Computed properties: neither a revision nor a restore owns their value.
// Mirrors `FieldTypeRegistry::is_computed()` on the server.
const COMPUTED_FIELD_TYPES = new Set( [ 'rollup', 'formula', 'unique_id' ] );

// Properties whose stored value differs between two meta maps.
export function changedProperties( fields, beforeMeta, afterMeta ) {
	return fields
		.filter(
			( field ) => ! COMPUTED_FIELD_TYPES.has( field?.cortextFieldType )
		)
		.map( ( field ) => ( {
			field,
			before: metaValues( beforeMeta, field.id ),
			after: metaValues( afterMeta, field.id ),
		} ) )
		.filter(
			( { before, after } ) =>
				! valuesEqual( before, after ) &&
				! ( isBlank( before ) && isBlank( after ) )
		);
}
