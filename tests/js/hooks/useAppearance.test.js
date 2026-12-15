import apiFetch from '@wordpress/api-fetch';
import { act, renderHook } from '@testing-library/react';

import useAppearance, {
	canvasAppearance,
} from '../../../src/hooks/useAppearance';
import {
	getAppearanceState,
	updateAppearanceState,
} from '../../../src/theming/appearanceStore';

jest.mock( '@wordpress/api-fetch', () => jest.fn( () => Promise.resolve() ) );

// Lets requests in flight finish.
const settle = () =>
	act( () => new Promise( ( resolve ) => setTimeout( resolve ) ) );

// Saves to the account, as opposed to fetching palette CSS.
const saves = () =>
	apiFetch.mock.calls.filter( ( [ options ] ) => options.method === 'POST' );

// Answers a palette CSS request with a rule per palette asked for.
function answerPaletteCss() {
	apiFetch.mockImplementation( ( { path } ) => {
		if ( ! path.startsWith( '/cortext/v1/palette-css' ) ) {
			return Promise.resolve();
		}
		const ids = [
			...new URLSearchParams( path.split( '?' )[ 1 ] ).values(),
		];
		return Promise.resolve( {
			css: Object.fromEntries(
				ids.map( ( id ) => [ id, `/* ${ id } */` ] )
			),
		} );
	} );
}

const PALETTES = [
	{ id: 'cortext', scheme: 'light' },
	{ id: 'nord-light', scheme: 'light' },
	{ id: 'cortext-dark', scheme: 'dark' },
	{ id: 'nord', scheme: 'dark' },
];

const html = () => document.documentElement.dataset;

beforeEach( () => {
	apiFetch.mockReset();
	answerPaletteCss();
	window.localStorage.clear();
	window.cortextBootstrap = {
		appearance: {
			lightPalette: 'cortext',
			darkPalette: 'cortext-dark',
			colorScheme: 'light',
			stored: true,
		},
		printedPalettes: [ 'cortext', 'cortext-dark' ],
	};
	updateAppearanceState( {
		palettes: PALETTES,
		previewScheme: null,
		pickedScheme: null,
		previewPalettes: {},
		paletteCss: {},
		asPublished: false,
		published: { mode: 'site' },
	} );
	window.matchMedia = jest.fn( () => ( {
		matches: false,
		addEventListener: jest.fn(),
		removeEventListener: jest.fn(),
	} ) );
} );

it( 'stamps the palette for the scheme shown, the scheme and the style', () => {
	renderHook( () => useAppearance() );

	expect( html().cortextPalette ).toBe( 'cortext' );
	expect( html().cortextScheme ).toBe( 'light' );
	expect( html().cortextStyle ).toBe( 'cortext' );
} );

it( 'moves every picker when one of them changes the scheme', () => {
	const sidebar = renderHook( () => useAppearance() );
	const welcome = renderHook( () => useAppearance() );

	act( () => welcome.result.current.setPreference( 'dark' ) );

	expect( sidebar.result.current.preference ).toBe( 'dark' );
	expect( html().cortextPalette ).toBe( 'cortext-dark' );
	expect( html().cortextScheme ).toBe( 'dark' );
} );

it( 'picks a palette for the scheme it is made for and saves it', async () => {
	const { result } = renderHook( () => useAppearance() );

	act( () => result.current.setPalette( 'nord' ) );
	await settle();

	expect( result.current.darkPalette ).toBe( 'nord' );
	expect( result.current.lightPalette ).toBe( 'cortext' );
	expect( apiFetch ).toHaveBeenCalledWith( {
		path: '/wp/v2/users/me',
		method: 'POST',
		data: {
			meta: {
				cortext_appearance: {
					lightPalette: 'cortext',
					darkPalette: 'nord',
					interface: 'cortext',
					style: 'cortext',
					colorScheme: 'light',
				},
			},
		},
	} );
} );

it( 'picks an interface style and stamps it', () => {
	window.cortextBootstrap.interfaces = [
		{ id: 'cortext' },
		{ id: 'compact' },
	];
	const { result } = renderHook( () => useAppearance() );

	act( () => result.current.setInterface( 'compact' ) );
	act( () => result.current.setInterface( 'gone' ) );

	expect( result.current.interface ).toBe( 'compact' );
	expect( html().cortextInterface ).toBe( 'compact' );
	expect( saves() ).toHaveLength( 1 );
} );

it( 'shows a previewed scheme without saving it', () => {
	const { result } = renderHook( () => useAppearance() );

	act( () => updateAppearanceState( { previewScheme: 'dark' } ) );

	expect( html().cortextScheme ).toBe( 'dark' );
	expect( html().cortextPalette ).toBe( 'cortext-dark' );
	expect( result.current.preference ).toBe( 'light' );
	expect( apiFetch ).not.toHaveBeenCalled();
} );

it( 'shows the side the preview bar picks until the mode changes', () => {
	const { result } = renderHook( () => useAppearance() );

	act( () => updateAppearanceState( { pickedScheme: 'dark' } ) );
	expect( html().cortextScheme ).toBe( 'dark' );
	expect( result.current.preference ).toBe( 'light' );

	// A side someone works on wins over the picked one.
	act( () => updateAppearanceState( { previewScheme: 'light' } ) );
	expect( html().cortextScheme ).toBe( 'light' );
	act( () => updateAppearanceState( { previewScheme: null } ) );
	expect( html().cortextScheme ).toBe( 'dark' );

	// Picking a mode shows it at once.
	act( () => result.current.setPreference( 'light' ) );
	expect( getAppearanceState().pickedScheme ).toBeNull();
	expect( html().cortextScheme ).toBe( 'light' );
} );

it( 'ignores palettes and schemes it does not know', () => {
	const { result } = renderHook( () => useAppearance() );

	act( () => result.current.setPalette( 'gone' ) );
	act( () => result.current.setPreference( 'sepia' ) );

	expect( result.current.lightPalette ).toBe( 'cortext' );
	expect( result.current.preference ).toBe( 'light' );
	expect( apiFetch ).not.toHaveBeenCalled();
} );

it( 'moves a scheme saved in this browser to the account once', async () => {
	window.localStorage.setItem( 'cortext.colorScheme', 'dark' );
	window.cortextBootstrap.appearance = {
		lightPalette: 'cortext',
		darkPalette: 'cortext-dark',
		colorScheme: 'dark',
		stored: false,
		legacy: true,
	};

	renderHook( () => useAppearance() );
	renderHook( () => useAppearance() );
	await act( () => Promise.resolve() );

	expect( apiFetch ).toHaveBeenCalledTimes( 1 );
	expect(
		apiFetch.mock.calls[ 0 ][ 0 ].data.meta.cortext_appearance.colorScheme
	).toBe( 'dark' );
	expect( window.localStorage.getItem( 'cortext.colorScheme' ) ).toBeNull();
} );

it( 'picks a family’s light and dark palettes in one save', async () => {
	const { result } = renderHook( () => useAppearance() );

	act( () => result.current.setPalettes( 'nord-light', 'nord' ) );
	await settle();

	expect( result.current.lightPalette ).toBe( 'nord-light' );
	expect( result.current.darkPalette ).toBe( 'nord' );
	expect( saves() ).toHaveLength( 1 );
} );

it( 'keeps showing the palette before until the picked one’s CSS arrives', async () => {
	const { result } = renderHook( () => useAppearance() );

	act( () => result.current.setPalettes( 'nord-light', 'nord' ) );

	// Not in the page yet: the default stays on.
	expect( html().cortextPalette ).toBe( 'cortext' );

	await settle();

	expect( html().cortextPalette ).toBe( 'nord-light' );
	expect( getAppearanceState().paletteCss ).toEqual( {
		'nord-light': '/* nord-light */',
		nord: '/* nord */',
	} );
} );

it( 'asks once for both sides of a family, and never for printed ones', async () => {
	const { result } = renderHook( () => useAppearance() );

	act( () => result.current.setPalettes( 'nord-light', 'nord' ) );
	act( () => result.current.setPalettes( 'cortext', 'cortext-dark' ) );
	await settle();

	const requests = apiFetch.mock.calls.filter( ( [ { path } ] ) =>
		path.startsWith( '/cortext/v1/palette-css' )
	);
	expect( requests ).toHaveLength( 1 );
	expect( requests[ 0 ][ 0 ].path ).toBe(
		'/cortext/v1/palette-css?ids%5B0%5D=nord-light&ids%5B1%5D=nord'
	);
} );

it( 'picks a look’s palettes and interface in one save', async () => {
	window.cortextBootstrap.interfaces = [
		{ id: 'cortext' },
		{ id: 'margin' },
	];
	const { result } = renderHook( () => useAppearance() );

	act( () =>
		result.current.setLook( {
			palettes: { light: 'nord-light', dark: 'nord' },
			interface: 'margin',
			style: 'editorial',
		} )
	);
	await settle();

	expect( result.current.lightPalette ).toBe( 'nord-light' );
	expect( result.current.darkPalette ).toBe( 'nord' );
	expect( result.current.interface ).toBe( 'margin' );
	expect( result.current.style ).toBe( 'editorial' );
	expect( html().cortextStyle ).toBe( 'editorial' );
	expect( saves() ).toHaveLength( 1 );
} );

it( 'writes in each person’s own document style', () => {
	window.cortextBootstrap.styles = [ { id: 'cortext' }, { id: 'gazette' } ];
	const { result } = renderHook( () => useAppearance() );

	act( () => result.current.setStyle( 'gazette' ) );
	act( () => result.current.setStyle( 'gone' ) );

	expect( html().cortextStyle ).toBe( 'gazette' );
	expect( saves()[ 0 ][ 0 ].data.meta.cortext_appearance.style ).toBe(
		'gazette'
	);
	expect( saves() ).toHaveLength( 1 );
} );

it( 'shows the document as published only with the Cortext look', () => {
	const shown = {
		scheme: 'dark',
		palette: 'cortext-dark',
		style: 'gazette',
		interface: 'doodle',
	};
	const published = {
		mode: 'cortext',
		style: 'editorial',
		light: 'nord-light',
		dark: 'nord',
	};

	updateAppearanceState( { asPublished: true, published } );
	expect( canvasAppearance( shown ) ).toEqual( {
		scheme: 'dark',
		palette: 'nord',
		style: 'editorial',
		interface: 'doodle',
	} );

	updateAppearanceState( { published: { ...published, mode: 'site' } } );
	expect( canvasAppearance( shown ) ).toBe( shown );

	updateAppearanceState( { asPublished: false, published } );
	expect( canvasAppearance( shown ) ).toBe( shown );
} );
