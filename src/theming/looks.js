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
		const changed = {
			colors:
				look.palettes.light !== lightPalette ||
				look.palettes.dark !== darkPalette,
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

// A classic family's own names for its sides, when they say something the
// family's name doesn't: "Latte · Mocha", but not "Gruvbox Light".
export function officialNames( family ) {
	return [ family.light.official, family.dark.official ]
		.filter(
			( name ) =>
				name &&
				name !== family.name &&
				! name.startsWith( `${ family.name } ` )
		)
		.join( ' · ' );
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
