import { createRef } from '@wordpress/element';
import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from '@testing-library/react';

import Appearance from '../../../../src/components/appearance/Appearance';
import {
	getAppearanceState,
	updateAppearanceState,
} from '../../../../src/theming/appearanceStore';

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn( () => Promise.resolve( { css: {} } ) ),
} ) );

const mockNavigate = jest.fn();

jest.mock( '@tanstack/react-router', () => ( {
	useNavigate: () => mockNavigate,
} ) );

jest.mock( '../../../../src/components/appearance/AppearanceSidebar', () => ( {
	__esModule: true,
	APPEARANCE_TITLE_ID: 'title',
	default: ( { onBack } ) => (
		<>
			<h2 id="title">Appearance</h2>
			<button onClick={ onBack }>Back</button>
			<input aria-label="Palette name" />
		</>
	),
} ) );

jest.mock( '../../../../src/components/appearance/AppearancePreview', () => ( {
	__esModule: true,
	default: () => <p>This page or Sample</p>,
} ) );

function open( state = {} ) {
	const canvasRef = createRef();
	render(
		<div id="cortext-root">
			<div className="cortext-shell" data-testid="app">
				<main ref={ canvasRef } tabIndex={ -1 } />
			</div>
			<Appearance canvasRef={ canvasRef } />
		</div>
	);
	act( () => updateAppearanceState( { isOpen: true, ...state } ) );
}

const getDialog = () => screen.queryByRole( 'dialog', { name: 'Appearance' } );

describe( 'Appearance', () => {
	beforeEach( () => mockNavigate.mockClear() );
	afterEach( () =>
		act( () =>
			updateAppearanceState( { isOpen: false, isFromSettings: false } )
		)
	);

	it( 'puts the app out of reach until you go back', async () => {
		open( { asPublished: true, pickedScheme: 'dark' } );
		expect( getDialog() ).toBeInTheDocument();
		expect( screen.getByTestId( 'app' ).inert ).toBe( true );

		fireEvent.click( screen.getByRole( 'button', { name: 'Back' } ) );

		await waitFor( () => expect( getDialog() ).not.toBeInTheDocument() );
		expect( screen.getByTestId( 'app' ).inert ).toBe( false );
		expect( getAppearanceState() ).toMatchObject( {
			isOpen: false,
			asPublished: false,
			pickedScheme: null,
			previewTarget: 'page',
		} );
		expect( mockNavigate ).not.toHaveBeenCalled();
		expect( screen.getByRole( 'main' ) ).toHaveFocus();
	} );

	it( 'goes back to Settings when that is where it was opened', async () => {
		open( { isFromSettings: true } );

		fireEvent.click( screen.getByRole( 'button', { name: 'Back' } ) );

		expect( mockNavigate ).toHaveBeenCalledTimes( 1 );
		await waitFor( () => expect( getDialog() ).not.toBeInTheDocument() );
	} );

	it( 'leaves on Escape, but not from a field', async () => {
		open();
		const field = screen.getByLabelText( 'Palette name' );
		field.focus();
		fireEvent.keyDown( field, { key: 'Escape', keyCode: 27 } );
		expect( getAppearanceState().previewTarget ).toBe( 'page' );
		expect( screen.getByTestId( 'app' ).inert ).toBe( true );

		const back = screen.getByRole( 'button', { name: 'Back' } );
		back.focus();
		fireEvent.keyDown( back, { key: 'Escape', keyCode: 27 } );
		await waitFor( () => expect( getDialog() ).not.toBeInTheDocument() );
	} );
} );
