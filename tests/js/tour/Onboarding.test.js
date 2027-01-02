import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';

import { getAppearanceState } from '../../../src/theming/appearanceStore';
import Onboarding from '../../../src/tour/Onboarding';

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn( () => Promise.resolve( { css: {} } ) ),
} ) );

jest.mock( '../../../src/tour/TourSettings', () => ( {
	__esModule: true,
	default: () => <p>Pick a look</p>,
} ) );

jest.mock( '../../../src/tour/WelcomeCharacter', () => ( {
	__esModule: true,
	default: () => null,
} ) );

const mockSaveUsageStats = jest.fn();

jest.mock( '../../../src/components/UsageStatsToggle', () => ( {
	__esModule: true,
	default: () => <p>Share usage statistics</p>,
	useSaveUsageStats: () => mockSaveUsageStats,
} ) );

function settings( { manageOptions = true, decided = false } = {} ) {
	window.cortextSettings = {
		capabilities: { manageOptions },
		usageStats: { enabled: false, locked: false, decided },
	};
}

// A window wide enough for the app beside the setup, or a narrow one.
function screenIs( { wide } ) {
	window.matchMedia = ( query ) => ( {
		matches: wide && query.includes( 'min-width: 960px' ),
		media: query,
		addEventListener() {},
		removeEventListener() {},
	} );
}

const { matchMedia } = window;

beforeEach( () => screenIs( { wide: true } ) );

afterEach( () => {
	window.matchMedia = matchMedia;
	delete window.cortextBootstrap;
	apiFetch.mockClear();
	delete window.cortextSettings;
	mockSaveUsageStats.mockClear();
} );

it( 'goes from the look to usage statistics, and back', async () => {
	settings();
	const onFinish = jest.fn();
	render( <Onboarding onFinish={ onFinish } /> );

	expect(
		screen.getByRole( 'dialog', { name: 'Welcome to Cortext' } )
	).toBeVisible();
	expect( screen.getByText( 'Step 1 of 2' ) ).toBeVisible();
	expect( screen.getByText( 'Pick a look' ) ).toBeVisible();
	expect(
		screen.getByText( /more palettes, or make your own/ )
	).toBeVisible();

	fireEvent.click( screen.getByRole( 'button', { name: 'Continue' } ) );
	expect(
		screen.getByRole( 'dialog', { name: 'Help make Cortext better' } )
	).toBeVisible();
	// The keyboard stays in the dialog, on the new step's title.
	expect(
		screen.getByRole( 'heading', { name: 'Help make Cortext better' } )
	).toHaveFocus();
	expect( screen.getByText( 'Share usage statistics' ) ).toBeVisible();

	fireEvent.click( screen.getByRole( 'button', { name: 'Back' } ) );
	expect( screen.getByText( 'Pick a look' ) ).toBeVisible();
	expect(
		screen.getByRole( 'heading', { name: 'Welcome to Cortext' } )
	).toHaveFocus();

	fireEvent.click( screen.getByRole( 'button', { name: 'Continue' } ) );
	fireEvent.click( screen.getByRole( 'button', { name: 'Get started' } ) );
	await waitFor( () => expect( onFinish ).toHaveBeenCalledTimes( 1 ) );
	// What the box showed counts as the site's choice.
	expect( mockSaveUsageStats ).toHaveBeenCalledWith( false );
} );

it( 'leaves usage statistics out for whoever can’t or needn’t choose', () => {
	settings( { manageOptions: false } );
	const { unmount } = render( <Onboarding onFinish={ jest.fn() } /> );
	expect( screen.queryByText( 'Step 1 of 2' ) ).toBeNull();
	expect(
		screen.getByRole( 'button', { name: 'Get started' } )
	).toBeVisible();
	unmount();

	settings( { decided: true } );
	render( <Onboarding onFinish={ jest.fn() } /> );
	expect(
		screen.getByRole( 'button', { name: 'Get started' } )
	).toBeVisible();
} );

it( 'keeps the app behind it out of reach until it closes', () => {
	settings();
	const shell = document.createElement( 'div' );
	shell.className = 'cortext-shell';
	document.body.append( shell );
	const { unmount } = render( <Onboarding onFinish={ jest.fn() } /> );
	expect( shell.inert ).toBe( true );
	unmount();
	expect( shell.inert ).toBe( false );
	shell.remove();
} );

it( 'can be left for later from any step', async () => {
	settings();
	const onFinish = jest.fn();
	render( <Onboarding onFinish={ onFinish } /> );

	fireEvent.click( screen.getByRole( 'button', { name: 'Continue' } ) );
	fireEvent.click( screen.getByRole( 'button', { name: 'Set up later' } ) );
	await waitFor( () => expect( onFinish ).toHaveBeenCalledTimes( 1 ) );
	expect( mockSaveUsageStats ).not.toHaveBeenCalled();
} );

it( 'frames the app beside it, and shows the sample while it is open', () => {
	settings();
	const root = document.createElement( 'div' );
	root.id = 'cortext-root';
	document.body.append( root );
	const { unmount } = render( <Onboarding onFinish={ jest.fn() } /> );
	expect( root ).toHaveAttribute( 'data-onboarding', 'beside' );
	expect( getAppearanceState().isWelcoming ).toBe( true );
	unmount();
	expect( root ).not.toHaveAttribute( 'data-onboarding' );
	expect( getAppearanceState().isWelcoming ).toBe( false );
	root.remove();
} );

it( 'asks for the colors of every look at once as it opens', () => {
	settings();
	window.cortextBootstrap = {
		printedPalettes: [ 'cortext-light' ],
		looks: [
			{ id: 'one', palettes: { light: 'one-light', dark: 'one-dark' } },
			{ id: 'two', palettes: { light: 'two-light', dark: 'two-dark' } },
		],
	};
	render( <Onboarding onFinish={ jest.fn() } /> );
	expect( apiFetch ).toHaveBeenCalledTimes( 1 );
	const { path } = apiFetch.mock.calls[ 0 ][ 0 ];
	[ 'one-light', 'one-dark', 'two-light', 'two-dark' ].forEach( ( id ) =>
		expect( path ).toContain( id )
	);
} );

it( 'comes up under the app on a narrow screen, without the line about Appearance', async () => {
	screenIs( { wide: false } );
	settings();
	const onFinish = jest.fn();
	render( <Onboarding onFinish={ onFinish } /> );

	expect(
		await screen.findByRole( 'dialog', { name: 'Welcome to Cortext' } )
	).toBeVisible();
	expect(
		screen.queryByText( /more palettes, or make your own/ )
	).toBeNull();

	fireEvent.click( screen.getByRole( 'button', { name: 'Continue' } ) );
	expect(
		screen.getByRole( 'heading', { name: 'Help make Cortext better' } )
	).toHaveFocus();
	fireEvent.click( screen.getByRole( 'button', { name: 'Get started' } ) );
	expect( mockSaveUsageStats ).toHaveBeenCalledWith( false );
	await waitFor( () => expect( onFinish ).toHaveBeenCalledTimes( 1 ) );
} );

it.each( [
	[ 'beside the app', true ],
	[ 'under the app', false ],
] )( 'is left for later with Escape %s', async ( label, wide ) => {
	screenIs( { wide } );
	settings();
	const onFinish = jest.fn();
	render( <Onboarding onFinish={ onFinish } /> );
	await screen.findByRole( 'dialog', { name: 'Welcome to Cortext' } );

	fireEvent.keyDown( document.activeElement, { key: 'Escape' } );
	await waitFor( () => expect( onFinish ).toHaveBeenCalledTimes( 1 ) );
	expect( mockSaveUsageStats ).not.toHaveBeenCalled();
} );

describe( 'while the app grows back', () => {
	let root, shell, endMovement;

	beforeEach( () => {
		settings( { decided: false } );
		root = document.createElement( 'div' );
		root.id = 'cortext-root';
		root.innerHTML =
			'<div class="cortext-shell"><button>New page</button></div>';
		document.body.append( root );
		shell = root.firstChild;
		const finished = new Promise( ( resolve ) => {
			endMovement = resolve;
		} );
		shell.getAnimations = () => [ { finished } ];
	} );

	afterEach( () => root.remove() );

	function leave( onFinish ) {
		const view = render( <Onboarding onFinish={ onFinish } /> );
		fireEvent.click( screen.getByRole( 'button', { name: 'Continue' } ) );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Get started' } )
		);
		return view;
	}

	it( 'goes on once it is in its place, and saves once', async () => {
		const onFinish = jest.fn();
		const { unmount } = leave( onFinish );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Get started' } )
		);
		expect( root ).toHaveAttribute( 'data-onboarding-leaving' );
		expect( shell.inert ).toBe( false );
		await Promise.resolve();
		expect( onFinish ).not.toHaveBeenCalled();

		endMovement();
		await waitFor( () => expect( onFinish ).toHaveBeenCalledTimes( 1 ) );
		expect( mockSaveUsageStats ).toHaveBeenCalledTimes( 1 );
		unmount();
		expect( root ).not.toHaveAttribute( 'data-onboarding-leaving' );
	} );

	it( 'keeps a click on a button that moves, and drops the second of a double one', () => {
		leave( jest.fn() );
		const button = shell.firstChild;
		const onClick = jest.fn();
		button.addEventListener( 'click', onClick );

		fireEvent.mouseDown( button, { detail: 1 } );
		fireEvent.mouseUp( shell, { detail: 1 } );
		fireEvent.click( shell, { detail: 1 } );
		expect( onClick ).toHaveBeenCalledTimes( 1 );

		fireEvent.mouseDown( button, { detail: 2 } );
		fireEvent.click( button, { detail: 2 } );
		expect( onClick ).toHaveBeenCalledTimes( 1 );
	} );
} );
