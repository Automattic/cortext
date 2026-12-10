// A palette with another of its accents or a deeper background is a variant
// with an id of its own: the palette's id, then the accent and the depth,
// each after `--`, as in `cortext-dark--teal--deep`. Everything that takes a
// palette id takes a variant's too; the server derives its CSS
// (Themes::palette()).
export const VARIANT_SEPARATOR = '--';

// The palette an id names, a variant included, or undefined. A variant is
// its palette with the accent and depth applied to its swatches, plus the
// `base` id and the `accent` and `depth` names.
export function resolvePalette( palettes, id ) {
	const exact = palettes.find( ( palette ) => palette.id === id );
	if ( exact || typeof id !== 'string' ) {
		return exact;
	}

	const [ baseOf, ...parts ] = id.split( VARIANT_SEPARATOR );
	const base = palettes.find( ( palette ) => palette.id === baseOf );
	if ( ! base || ! parts.length ) {
		return undefined;
	}
	const accent = base.accents?.find( ( entry ) => entry.name === parts[ 0 ] );
	if ( accent ) {
		parts.shift();
	}
	const depth = base.depths?.find( ( entry ) => entry.name === parts[ 0 ] );
	if ( depth ) {
		parts.shift();
	}
	if ( parts.length ) {
		return undefined;
	}

	const [ surface, sidebar, ink, color, sidebarInk ] = base.swatches;
	return {
		...base,
		id,
		base: baseOf,
		accent: accent?.name ?? '',
		depth: depth?.name ?? '',
		swatches: [
			depth?.surface ?? surface,
			depth?.sidebar ?? sidebar,
			ink,
			accent?.color ?? color,
			sidebarInk,
		],
	};
}

// The id of a palette with an accent and a depth, either left out when
// empty. An accent that is the palette's own is no variant.
export function variantId( base, accent = '', depth = '' ) {
	const own = base.swatches?.[ 3 ];
	const picked = base.accents?.find( ( entry ) => entry.name === accent );
	const keepsAccent = picked && picked.color !== own;
	return [ base.id, keepsAccent ? accent : '', depth ]
		.filter( Boolean )
		.join( VARIANT_SEPARATOR );
}

// The palette an id builds on: itself, or a variant's palette.
export function baseId( palettes, id ) {
	return resolvePalette( palettes, id )?.base ?? id;
}
