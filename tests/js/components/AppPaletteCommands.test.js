import { act, render } from '@testing-library/react';

import AppPaletteCommands, {
	colorSchemeSwitches,
} from '../../../src/components/AppPaletteCommands';

const mockUseCommand = jest.fn();

jest.mock( '@wordpress/commands', () => ( {
	useCommand: ( command ) => mockUseCommand( command ),
} ) );

function registered( name ) {
	const calls = mockUseCommand.mock.calls.filter(
		( [ command ] ) => command.name === name
	);
	return calls.at( -1 )?.[ 0 ];
}

beforeEach( () => {
	mockUseCommand.mockReset();
} );

afterEach( () => {
	window.localStorage.clear();
} );

describe( 'colorSchemeSwitches', () => {
	it( 'offers the opposite of what shows and matching the system', () => {
		expect(
			colorSchemeSwitches( { preference: 'light', resolved: 'light' } )
		).toMatchObject( [
			{ value: 'dark', label: 'Switch to dark mode' },
			{ value: 'auto', label: 'Match system color scheme' },
		] );
		expect(
			colorSchemeSwitches( { preference: 'dark', resolved: 'dark' } )
		).toMatchObject( [
			{ value: 'light', label: 'Switch to light mode' },
			{ value: 'auto', label: 'Match system color scheme' },
		] );
	} );

	it( 'leaves out matching the system when that is the choice', () => {
		expect(
			colorSchemeSwitches( { preference: 'auto', resolved: 'dark' } )
		).toMatchObject( [ { value: 'light' } ] );
		expect(
			colorSchemeSwitches( { preference: 'auto', resolved: 'light' } )
		).toHaveLength( 1 );
	} );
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

	it( 'switches the color scheme and relabels the command', () => {
		render(
			<AppPaletteCommands
				isSidebarCollapsed={ false }
				setSidebarCollapsed={ jest.fn() }
			/>
		);
		expect( registered( 'cortext/app/color-scheme' ).label ).toBe(
			'Switch to dark mode'
		);

		act( () =>
			registered( 'cortext/app/color-scheme' ).callback( {
				close: jest.fn(),
			} )
		);

		expect( window.localStorage.getItem( 'cortext.colorScheme' ) ).toBe(
			'dark'
		);
		expect( registered( 'cortext/app/color-scheme' ).label ).toBe(
			'Switch to light mode'
		);
		expect(
			registered( 'cortext/app/match-system-color-scheme' )
		).toBeDefined();
	} );
} );
