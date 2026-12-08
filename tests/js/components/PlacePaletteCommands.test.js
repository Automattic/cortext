import { render } from '@testing-library/react';

import PlacePaletteCommands from '../../../src/components/PlacePaletteCommands';

const mockUseCommand = jest.fn();
const mockNavigate = jest.fn();

jest.mock( '@wordpress/commands', () => ( {
	useCommand: ( command ) => mockUseCommand( command ),
} ) );

jest.mock( '@tanstack/react-router', () => ( {
	useNavigate: () => mockNavigate,
} ) );

function registered( name ) {
	const calls = mockUseCommand.mock.calls.filter(
		( [ command ] ) => command.name === name
	);
	return calls.at( -1 )?.[ 0 ];
}

function renderPlaces( props = {} ) {
	return render(
		<PlacePaletteCommands setSidebarCollapsed={ jest.fn() } { ...props } />
	);
}

beforeEach( () => {
	mockUseCommand.mockReset();
	mockNavigate.mockReset();
} );

afterEach( () => {
	delete window.cortextSettings;
} );

describe( 'PlacePaletteCommands', () => {
	it( 'registers each place for search only and opens it', () => {
		renderPlaces();
		const uris = {
			trash: 'trash',
			archived: 'archived',
			published: 'settings/published',
			settings: 'settings',
		};
		for ( const [ name, uri ] of Object.entries( uris ) ) {
			const command = registered( `cortext/place/${ name }` );
			expect( command.context ).toBeUndefined();
			const close = jest.fn();
			command.callback( { close } );
			expect( mockNavigate ).toHaveBeenLastCalledWith( {
				to: '/$',
				params: { _splat: uri },
			} );
			expect( close ).toHaveBeenCalled();
		}
	} );

	it( 'expands the sidebar for Trash and Archived only', () => {
		const setSidebarCollapsed = jest.fn();
		renderPlaces( { setSidebarCollapsed } );

		registered( 'cortext/place/settings' ).callback( { close() {} } );
		expect( setSidebarCollapsed ).not.toHaveBeenCalled();

		registered( 'cortext/place/trash' ).callback( { close() {} } );
		registered( 'cortext/place/archived' ).callback( { close() {} } );
		expect( setSidebarCollapsed ).toHaveBeenCalledTimes( 2 );
		expect( setSidebarCollapsed ).toHaveBeenCalledWith( false );
	} );

	it( 'offers Settings for importing too', () => {
		renderPlaces();
		expect( registered( 'cortext/place/import' ) ).toBeUndefined();
		expect( registered( 'cortext/place/settings' ).keywords ).toEqual( [
			'import',
			'Notion',
			'preferences',
		] );
	} );

	it( 'leaves out Published without public web affordances', () => {
		window.cortextSettings = {
			features: { publicWebAffordances: false },
		};
		renderPlaces();
		expect( registered( 'cortext/place/published' ) ).toBeUndefined();
	} );
} );
