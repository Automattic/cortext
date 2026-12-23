import { act, render } from '@testing-library/react';

import AppPaletteCommands from '../../../src/components/AppPaletteCommands';
import { outranksDocuments } from '../../../src/components/paletteRanking';

const mockUseCommand = jest.fn();

jest.mock( '@wordpress/commands', () => ( {
	useCommand: ( command ) => mockUseCommand( command ),
} ) );

const mockSetPreference = jest.fn();

// The account's appearance, kept in state so a pick shows at once.
jest.mock( '../../../src/hooks/useAppearance', () => {
	const { useState } = jest.requireActual( '@wordpress/element' );
	return () => {
		const [ preference, setPreference ] = useState( 'light' );
		return {
			preference,
			setPreference: ( value ) => {
				mockSetPreference( value );
				setPreference( value );
			},
		};
	};
} );

function registered( name ) {
	const calls = mockUseCommand.mock.calls.filter(
		( [ command ] ) => command.name === name
	);
	return calls.at( -1 )?.[ 0 ];
}

beforeEach( () => {
	mockUseCommand.mockReset();
	mockSetPreference.mockReset();
} );

describe( 'AppPaletteCommands', () => {
	it( 'says what the sidebar command will do and does it', () => {
		const setSidebarCollapsed = jest.fn();
		const close = jest.fn();
		const { rerender } = render(
			<AppPaletteCommands
				isSidebarCollapsed={ false }
				setSidebarCollapsed={ setSidebarCollapsed }
			/>
		);
		expect( registered( 'cortext/app/sidebar' ).label ).toBe(
			'Collapse sidebar'
		);
		registered( 'cortext/app/sidebar' ).callback( { close } );
		expect( setSidebarCollapsed ).toHaveBeenCalledWith( true );
		expect( close ).toHaveBeenCalled();

		rerender(
			<AppPaletteCommands
				isSidebarCollapsed
				setSidebarCollapsed={ setSidebarCollapsed }
			/>
		);
		expect( registered( 'cortext/app/sidebar' ).label ).toBe(
			'Expand sidebar'
		);
	} );

	function renderCommands() {
		render(
			<AppPaletteCommands
				isSidebarCollapsed={ false }
				setSidebarCollapsed={ jest.fn() }
			/>
		);
	}

	const schemeLabels = () =>
		[ 'light', 'dark', 'auto' ].map(
			( value ) =>
				registered( `cortext/app/color-scheme-${ value }` ).label
		);

	it( 'offers the three color schemes and says which one is in use', () => {
		renderCommands();
		expect( schemeLabels() ).toEqual( [
			'Color scheme: Light (current)',
			'Color scheme: Dark',
			'Color scheme: Match system',
		] );

		act( () =>
			registered( 'cortext/app/color-scheme-auto' ).callback( {
				close: jest.fn(),
			} )
		);

		expect( mockSetPreference ).toHaveBeenCalledWith( 'auto' );
		expect( schemeLabels() ).toEqual( [
			'Color scheme: Light',
			'Color scheme: Dark',
			'Color scheme: Match system (current)',
		] );
	} );

	it.each( [
		'system',
		'mode',
		'theme',
		'auto',
		'system mode',
		'switch to system mode',
	] )( 'finds matching the system by "%s", above documents', ( search ) => {
		renderCommands();
		const { label, keywords } = registered(
			'cortext/app/color-scheme-auto'
		);
		expect( outranksDocuments( label, search, keywords ) ).toBe( true );
	} );
} );
