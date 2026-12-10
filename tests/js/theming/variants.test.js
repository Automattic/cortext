import {
	baseId,
	resolvePalette,
	variantId,
} from '../../../src/theming/variants';

const dark = {
	id: 'cortext-dark',
	scheme: 'dark',
	pair: 'cortext-light',
	swatches: [ '#272a31', '#202329', '#f6f8fd', '#5ad9ff', '#f6f8fd' ],
	accents: [
		{ name: 'cyan', color: '#5ad9ff' },
		{ name: 'teal', color: '#04a3a3' },
	],
	depths: [
		{ name: 'deep', label: 'Deep', surface: '#131416', sidebar: '#0e0f10' },
	],
};
const palettes = [ dark, { id: 'ink-dark', swatches: [] } ];

describe( 'resolvePalette', () => {
	it( 'finds a palette by its id', () => {
		expect( resolvePalette( palettes, 'cortext-dark' ) ).toBe( dark );
	} );

	it( 'draws a variant with its accent and depth', () => {
		const variant = resolvePalette( palettes, 'cortext-dark--teal--deep' );

		expect( variant ).toMatchObject( {
			id: 'cortext-dark--teal--deep',
			base: 'cortext-dark',
			accent: 'teal',
			depth: 'deep',
			scheme: 'dark',
			pair: 'cortext-light',
		} );
		expect( variant.swatches ).toEqual( [
			'#131416',
			'#0e0f10',
			'#f6f8fd',
			'#04a3a3',
			'#f6f8fd',
		] );
	} );

	it( 'takes a depth alone', () => {
		expect(
			resolvePalette( palettes, 'cortext-dark--deep' )
		).toMatchObject( { accent: '', depth: 'deep' } );
	} );

	it( 'knows nothing out of order, unknown or of another palette', () => {
		expect( resolvePalette( palettes, 'cortext-dark--deep--teal' ) ).toBe(
			undefined
		);
		expect( resolvePalette( palettes, 'cortext-dark--magenta' ) ).toBe(
			undefined
		);
		expect( resolvePalette( palettes, 'ink-dark--teal' ) ).toBe(
			undefined
		);
		expect( resolvePalette( palettes, 'nord-dark--teal' ) ).toBe(
			undefined
		);
	} );
} );

describe( 'variantId', () => {
	it( 'names the accent and the depth after the palette', () => {
		expect( variantId( dark, 'teal', 'deep' ) ).toBe(
			'cortext-dark--teal--deep'
		);
		expect( variantId( dark, '', 'deep' ) ).toBe( 'cortext-dark--deep' );
	} );

	it( 'leaves out an accent that is the palette’s own or isn’t its', () => {
		expect( variantId( dark, 'cyan' ) ).toBe( 'cortext-dark' );
		expect( variantId( dark, 'mauve' ) ).toBe( 'cortext-dark' );
	} );
} );

describe( 'baseId', () => {
	it( 'is the palette a variant builds on', () => {
		expect( baseId( palettes, 'cortext-dark--teal' ) ).toBe(
			'cortext-dark'
		);
		expect( baseId( palettes, 'cortext-dark' ) ).toBe( 'cortext-dark' );
	} );
} );
