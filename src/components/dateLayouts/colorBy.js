// Colors calendar cards and timeline bars after an option property: each
// row takes the color of its option, or of its first one in a multiselect.
//
// Kept free of editor imports: the public bundle uses it too.
import { optionColorVars, resolveDisplayColor } from '../fields/optionPalette';

const COLOR_FIELD_TYPES = [ 'select', 'multiselect' ];

export function isColorField( field ) {
	return COLOR_FIELD_TYPES.includes( field?.cortextFieldType );
}

export function resolveColorField( fields, colorFieldId ) {
	if ( ! colorFieldId ) {
		return null;
	}
	return (
		fields.find(
			( field ) => field.id === colorFieldId && isColorField( field )
		) ?? null
	);
}

// The palette color of a row's option, or null when it has none or the
// option is the neutral one.
export function rowColor( row, field ) {
	if ( ! field ) {
		return null;
	}
	const raw = field.getValue?.( { item: row } );
	const value = Array.isArray( raw ) ? raw[ 0 ] : raw;
	if ( value === null || value === undefined || value === '' ) {
		return null;
	}
	const elements = field.cortextElements ?? field.elements ?? [];
	const option = elements.find( ( element ) => element.value === value );
	const color = resolveDisplayColor(
		option?.color,
		option?.label ?? String( value )
	);
	return color === 'default' ? null : color;
}

// The custom properties a colored card or bar paints itself with.
export function colorStyle( color ) {
	const vars = optionColorVars( color );
	return vars
		? {
				'--cortext-item-bg': vars.background,
				'--cortext-item-fg': vars.foreground,
		  }
		: undefined;
}
