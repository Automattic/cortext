import {
	familyMatches,
	matchLook,
	paletteFamilies,
	sortFamilies,
} from '../../../src/theming/looks';

const look = ( id ) => ( {
	id,
	label: id,
	palettes: { light: `${ id }-light`, dark: `${ id }-dark` },
	interface: id,
	style: id,
} );
const LOOKS = [ look( 'cortext' ), look( 'margin' ), look( 'console' ) ];

const side = ( id, scheme, pair, extra = {} ) => ( {
	id,
	scheme,
	pair,
	family: extra.family ?? id.replace( /-(light|dark)$/, '' ),
	group: extra.group ?? 'cortext',
	official: extra.official ?? '',
} );

describe( 'matchLook', () => {
	it( 'finds the look whose layers all match', () => {
		expect(
			matchLook( LOOKS, {
				lightPalette: 'margin-light',
				darkPalette: 'margin-dark',
				shell: 'margin',
				style: 'margin',
			} )
		).toEqual( {
			look: LOOKS[ 1 ],
			isCustomized: false,
			changed: { colors: false, interface: false, style: false },
		} );
	} );

	it( 'takes another version or accent of the look’s family as the look', () => {
		const match = matchLook( LOOKS, {
			lightPalette: 'cortext-light--teal--gray',
			darkPalette: 'cortext-dark--deep',
			shell: 'cortext',
			style: 'cortext',
		} );
		expect( match.look.id ).toBe( 'cortext' );
		expect( match.isCustomized ).toBe( false );
	} );

	it( 'takes a version of the look’s style as the look', () => {
		const match = matchLook( LOOKS, {
			lightPalette: 'margin-light',
			darkPalette: 'margin-dark',
			shell: 'margin',
			style: 'margin--titles',
		} );
		expect( match.look.id ).toBe( 'margin' );
		expect( match.isCustomized ).toBe( false );
	} );

	it( 'takes a version of the look’s interface as the look', () => {
		const match = matchLook( LOOKS, {
			lightPalette: 'margin-light',
			darkPalette: 'margin-dark',
			shell: 'margin--everything',
			style: 'margin',
		} );
		expect( match.look.id ).toBe( 'margin' );
		expect( match.isCustomized ).toBe( false );
	} );

	it( 'marks the closest look customized, with the layers that differ', () => {
		const match = matchLook( LOOKS, {
			lightPalette: 'nord-light',
			darkPalette: 'nord-dark',
			shell: 'console',
			style: 'console',
		} );

		expect( match.look.id ).toBe( 'console' );
		expect( match.isCustomized ).toBe( true );
		expect( match.changed ).toEqual( {
			colors: true,
			interface: false,
			style: false,
		} );
	} );

	it( 'counts a mix of two families as changed colors', () => {
		const match = matchLook( LOOKS, {
			lightPalette: 'cortext-light',
			darkPalette: 'margin-dark',
			shell: 'cortext',
			style: 'cortext',
		} );

		expect( match.look.id ).toBe( 'cortext' );
		expect( match.changed.colors ).toBe( true );
	} );

	it( 'shows no look when nothing matches', () => {
		expect(
			matchLook( LOOKS, {
				lightPalette: 'nord-light',
				darkPalette: 'nord-dark',
				shell: 'compact',
				style: 'editorial',
			} ).look
		).toBeNull();
	} );

	it( 'counts the document style as one of the look’s layers', () => {
		const match = matchLook( LOOKS, {
			lightPalette: 'margin-light',
			darkPalette: 'margin-dark',
			shell: 'margin',
			style: 'editorial',
		} );

		expect( match.look.id ).toBe( 'margin' );
		expect( match.changed.style ).toBe( true );
		expect( match.isCustomized ).toBe( true );
	} );
} );

describe( 'palette families', () => {
	const palettes = [
		side( 'cortext-light', 'light', 'cortext-dark' ),
		side( 'cortext-dark', 'dark', 'cortext-light' ),
		side( 'catppuccin-light', 'light', 'catppuccin-dark', {
			group: 'classic',
			family: 'Catppuccin',
			official: 'Latte',
		} ),
		side( 'catppuccin-dark', 'dark', 'catppuccin-light', {
			group: 'classic',
			family: 'Catppuccin',
			official: 'Mocha',
		} ),
		side( 'gruvbox-light', 'light', 'gruvbox-dark', {
			group: 'classic',
			family: 'Gruvbox',
			official: 'Gruvbox Light',
		} ),
		side( 'gruvbox-dark', 'dark', 'gruvbox-light', {
			group: 'classic',
			family: 'Gruvbox',
			official: 'Gruvbox Dark',
		} ),
		// One of your own: one side, no pair.
		side( 'custom-mine', 'dark', '' ),
	];
	const [ , catppuccin, gruvbox ] = paletteFamilies( palettes );

	it( 'pairs each light palette with its dark side, leaving lone ones out', () => {
		expect( paletteFamilies( palettes ) ).toHaveLength( 3 );
		expect( catppuccin.dark.id ).toBe( 'catppuccin-dark' );
	} );

	it( 'finds families by name or official name', () => {
		expect( familyMatches( catppuccin, 'moch' ) ).toBe( true );
		expect( familyMatches( catppuccin, 'GRUV' ) ).toBe( false );
		expect( familyMatches( gruvbox, '  ' ) ).toBe( true );
	} );

	it( 'puts Cortext’s families first, then the looks’, then the rest', () => {
		const margin = {
			name: 'Margin',
			light: { id: 'margin-light' },
		};
		const ink = { name: 'Ink', light: { id: 'ink-light' } };
		const gray = { name: 'Cortext Gray', light: { id: 'x-light' } };

		expect(
			sortFamilies( [ ink, margin, gray ], LOOKS ).map(
				( family ) => family.name
			)
		).toEqual( [ 'Cortext Gray', 'Margin', 'Ink' ] );
	} );
} );
