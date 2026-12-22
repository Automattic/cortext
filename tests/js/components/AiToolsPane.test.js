import { act, fireEvent, render, screen } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';

import AiToolsPane from '../../../src/components/AiToolsPane';

const mockCreateErrorNotice = jest.fn();
jest.mock( '@wordpress/api-fetch', () => jest.fn() );
jest.mock( '@wordpress/data', () => ( {
	...jest.requireActual( '@wordpress/data' ),
	useDispatch: () => ( { createErrorNotice: mockCreateErrorNotice } ),
} ) );

const CONNECTED = {
	enabled: true,
	address: 'https://example.com/wp-json/mcp/mcp-adapter-default-server',
	command: null,
	others: [
		{ name: 'other/erase', label: 'Erase', changes: true },
		{ name: 'other/look', label: 'Look', changes: false },
	],
};

const getSwitch = () =>
	screen.getByRole( 'checkbox', { name: 'Let AI apps read your documents' } );

async function renderPane( settings ) {
	apiFetch.mockResolvedValueOnce( settings );
	await act( async () => {
		render( <AiToolsPane isActive /> );
	} );
}

beforeEach( () => {
	apiFetch.mockReset();
	mockCreateErrorNotice.mockReset();
} );

describe( 'AiToolsPane', () => {
	it( 'asks for nothing until it is open', () => {
		render( <AiToolsPane isActive={ false } /> );
		expect( apiFetch ).not.toHaveBeenCalled();
	} );

	it( 'points to the plugin when the site has no connection', async () => {
		await renderPane( { ...CONNECTED, address: null, others: [] } );

		expect(
			screen.getByRole( 'link', { name: /Find the plugin/ } )
		).toHaveAttribute(
			'href',
			expect.stringContaining( 'plugin-install.php' )
		);
	} );

	it( 'shows the address and marks what else can make changes', async () => {
		await renderPane( CONNECTED );

		expect( screen.getByLabelText( 'Connection address' ) ).toHaveValue(
			CONNECTED.address
		);
		const [ erase, look ] = screen.getAllByRole( 'listitem' );
		expect( erase ).toHaveTextContent( 'Can make changes' );
		expect( look ).not.toHaveTextContent( 'Can make changes' );
	} );

	it( 'only shows the switch and what others offer while it is off', async () => {
		await renderPane( { ...CONNECTED, enabled: false } );

		expect( getSwitch() ).not.toBeChecked();
		expect( getSwitch() ).toHaveAccessibleDescription( /No app can read/ );
		expect(
			screen.queryByLabelText( 'Connection address' )
		).not.toBeInTheDocument();
		expect( screen.getAllByRole( 'listitem' ) ).toHaveLength( 2 );
	} );

	it( 'says it is off once that is saved', async () => {
		await renderPane( CONNECTED );
		let finish;
		apiFetch.mockReturnValueOnce(
			new Promise( ( resolve ) => ( finish = resolve ) )
		);

		fireEvent.click( getSwitch() );
		fireEvent.click( getSwitch() );
		expect( getSwitch() ).toBeChecked();
		expect( apiFetch ).toHaveBeenCalledTimes( 2 );
		expect( apiFetch ).toHaveBeenLastCalledWith( {
			path: '/cortext/v1/ai-tools',
			method: 'PUT',
			data: { enabled: false },
		} );

		await act( async () => finish( { ...CONNECTED, enabled: false } ) );
		expect( getSwitch() ).not.toBeChecked();
	} );

	it( 'stays on and says so when turning it off fails', async () => {
		await renderPane( CONNECTED );
		apiFetch.mockRejectedValueOnce( new Error() );
		await act( async () => fireEvent.click( getSwitch() ) );

		expect( getSwitch() ).toBeChecked();
		expect( mockCreateErrorNotice ).toHaveBeenCalled();
	} );

	it( 'shows the command, and nothing from others, on desktop', async () => {
		await renderPane( {
			...CONNECTED,
			address: null,
			command: 'php relay.php site',
			others: [],
		} );

		expect( screen.getByLabelText( 'Connection command' ) ).toHaveValue(
			'php relay.php site'
		);
		expect(
			screen.queryByText( 'Also on this connection' )
		).not.toBeInTheDocument();
	} );
} );
