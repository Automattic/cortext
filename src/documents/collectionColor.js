import { __ } from '@wordpress/i18n';

// A collection's color is one of the palette's six hues, by index, so it
// follows the palette. Palettes without hues don't set them; what reads the
// variable falls back to its neutral look then.
export const COLLECTION_COLORS = 6;

export function collectionHueNames() {
	return [
		__( 'Pink', 'cortext' ),
		__( 'Amber', 'cortext' ),
		__( 'Green', 'cortext' ),
		__( 'Cyan', 'cortext' ),
		__( 'Blue', 'cortext' ),
		__( 'Violet', 'cortext' ),
	];
}

// The CSS color of a hue, or undefined for no color.
export function collectionColorVar( index ) {
	return Number.isInteger( index ) && index >= 0 && index < COLLECTION_COLORS
		? `var(--cortext-collection-${ index })`
		: undefined;
}

// A collection's hue from its stored meta: the one stored, or, for a
// collection from before colors, one its id picks, as on the server
// (Document::collection_color()).
export function collectionColorOf( id, stored ) {
	return Number.isInteger( stored ) &&
		stored >= 0 &&
		stored < COLLECTION_COLORS
		? stored
		: id % COLLECTION_COLORS;
}

// Inline style that hands a hue to a chip's `--cortext-ref-color`.
export function collectionColorStyle( index ) {
	const color = collectionColorVar( index );
	return color ? { '--cortext-ref-color': color } : undefined;
}
