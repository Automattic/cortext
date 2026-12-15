import { VARIANT_SEPARATOR } from './variants';

// A variant's palette, or a version's style or interface: `cortext-light`
// for `cortext-light--teal--gray`, `doodle` for `doodle--titles`.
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
		// still the look, and so are its interface and style in another version.
		const changed = {
			colors:
				look.palettes.light !== familyPalette( lightPalette ) ||
				look.palettes.dark !== familyPalette( darkPalette ),
			interface: look.interface !== familyPalette( shell ),
			style: look.style !== familyPalette( style ),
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

// The name of a document style or an interface: "Doodle", or
// "Doodle · Titles" for a version.
export function styleName( style ) {
	return style?.version
		? `${ style.label } · ${ style.version }`
		: style?.label ?? '';
}

// The name of the document style an id names.
export function styleLabel( id ) {
	return styleName(
		( window.cortextBootstrap?.styles ?? [] ).find(
			( style ) => style.id === id
		)
	);
}
