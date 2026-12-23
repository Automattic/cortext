import { fireEvent, render, screen } from '@testing-library/react';

import Onboarding from '../../../src/tour/Onboarding';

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

afterEach( () => {
	delete window.cortextSettings;
	mockSaveUsageStats.mockClear();
} );

it( 'goes from the look to usage statistics, and back', () => {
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
	expect( onFinish ).toHaveBeenCalledTimes( 1 );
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

it( 'can be left for later from any step', () => {
	settings();
	const onFinish = jest.fn();
	render( <Onboarding onFinish={ onFinish } /> );

	fireEvent.click( screen.getByRole( 'button', { name: 'Continue' } ) );
	fireEvent.click( screen.getByRole( 'button', { name: 'Set up later' } ) );
	expect( onFinish ).toHaveBeenCalledTimes( 1 );
	expect( mockSaveUsageStats ).not.toHaveBeenCalled();
} );
