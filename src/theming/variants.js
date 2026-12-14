// A palette with another of its accents or versions (a deeper background,
// Cortext's Gray) is a variant with an id of its own: the palette's id, then
// the accent and the version, each after `--`, as in
// `cortext-dark--teal--deep`. Everything that takes a
// palette id takes a variant's too; the server derives its CSS
// (Themes::palette()).
export const VARIANT_SEPARATOR = '--';

// The palette an id names, a variant included, or undefined. A variant is
// its palette with the version's swatches and the accent applied, plus the
// `base` id and the `accent` and `version` names.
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
	const version = base.versions?.find(
		( entry ) => entry.name === parts[ 0 ]
	);
	if ( version ) {
		parts.shift();
	}
	if ( parts.length ) {
		return undefined;
	}

	// The version's swatches, then the accent picked over them.
	const [ surface, sidebar, ink, color, sidebarInk ] =
		version?.swatches ?? base.swatches;
	return {
		...base,
		id,
		base: baseOf,
		accent: accent?.name ?? '',
		version: version?.name ?? '',
		swatches: [ surface, sidebar, ink, accent?.color ?? color, sidebarInk ],
	};
}

// The id of a palette with an accent and a version, either left out when
// empty. An accent that is the palette's own is no variant.
export function variantId( base, accent = '', version = '' ) {
	const own = base.swatches?.[ 3 ];
	const picked = base.accents?.find( ( entry ) => entry.name === accent );
	const keepsAccent = picked && picked.color !== own;
	return [ base.id, keepsAccent ? accent : '', version ]
		.filter( Boolean )
		.join( VARIANT_SEPARATOR );
}

// The palette an id builds on: itself, or a variant's palette.
export function baseId( palettes, id ) {
	return resolvePalette( palettes, id )?.base ?? id;
}
