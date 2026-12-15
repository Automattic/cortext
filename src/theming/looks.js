import { VARIANT_SEPARATOR } from './variants';

// A variant's palette: `cortext-light` for `cortext-light--teal--gray`.
const familyPalette = ( id ) => id?.split( VARIANT_SEPARATOR )[ 0 ];

// A look is a palette pair, an interface and a document style made to go
// together. Only the layers are stored; the look is read back from them.
//
// The look shown is the one whose layers match. When none matches every
// layer, it's the one that matches the most, marked customized, with the
// layers that differ. When none matches any layer, there's no look.
export function matchLook(
	looks,
	{ lightPalette, darkPalette, shell, style }
) {
	let best = null;
	for ( const look of looks ) {
		// Its family in another version or accent, as Cortext's Gray, is
		// still the look.
		const changed = {
			colors:
				look.palettes.light !== familyPalette( lightPalette ) ||
				look.palettes.dark !== familyPalette( darkPalette ),
			interface: look.interface !== shell,
			style: look.style !== style,
		};
		const score = Object.values( changed ).filter(
			( isChanged ) => ! isChanged
		).length;
		if ( score > 0 && ( ! best || score > best.score ) ) {
			best = { look, changed, score };
		}
	}
	if ( ! best ) {
		return { look: null, isCustomized: false, changed: {} };
	}
	return {
		look: best.look,
		isCustomized: Object.values( best.changed ).some( Boolean ),
		changed: best.changed,
	};
}

// Families of palettes: a light and a dark side picked at once.
export function paletteFamilies( palettes ) {
	const byId = Object.fromEntries(
		palettes.map( ( palette ) => [ palette.id, palette ] )
	);
	return palettes
		.filter(
			( palette ) => palette.scheme === 'light' && byId[ palette.pair ]
		)
		.map( ( light ) => ( {
			name: light.family,
			group: light.group,
			light,
			dark: byId[ light.pair ],
		} ) );
}

// Whether a family, or one of its sides, answers a search.
export function familyMatches( family, search ) {
	const needle = search.trim().toLowerCase();
	return (
		! needle ||
		[ family.name, family.light.official, family.dark.official ].some(
			( text ) => text && text.toLowerCase().includes( needle )
		)
	);
}

// A classic family's own names for its sides, as "Latte" and "Mocha", when
// either says something the family's name doesn't; then both show, even
// one that matches it ("Alucard" and "Dracula"). Null for "Gruvbox Light"
// and "Gruvbox Dark".
export function officialNames( family ) {
	const light = family.light.official;
	const dark = family.dark.official;
	const isNew = ( name, scheme ) =>
		name &&
		! [ family.name, `${ family.name } ${ scheme }` ].includes( name );
	return isNew( light, 'Light' ) || isNew( dark, 'Dark' )
		? { light, dark }
		: null;
}

// Cortext's families first, then those of a look, in the looks' order,
// then the rest by name.
export function sortFamilies( families, looks ) {
	const lookOrder = looks.map( ( look ) => look.palettes.light );
	const rank = ( family ) => {
		if ( family.name.startsWith( 'Cortext' ) ) {
			return 0;
		}
		return lookOrder.includes( family.light.id ) ? 1 : 2;
	};
	return [ ...families ].sort(
		( a, b ) =>
			rank( a ) - rank( b ) ||
			( rank( a ) === 1
				? lookOrder.indexOf( a.light.id ) -
				  lookOrder.indexOf( b.light.id )
				: a.name.localeCompare( b.name ) )
	);
}
