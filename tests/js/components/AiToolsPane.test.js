import { act, render, screen } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';

import AiToolsPane from '../../../src/components/AiToolsPane';

jest.mock( '@wordpress/api-fetch', () => jest.fn() );

const CONNECTED = {
	address: 'https://example.com/wp-json/mcp/mcp-adapter-default-server',
	command: null,
	others: [
		{ name: 'other/erase', label: 'Erase', changes: true },
		{ name: 'other/look', label: 'Look', changes: false },
	],
};

async function renderPane( settings ) {
	apiFetch.mockResolvedValueOnce( settings );
	await act( async () => {
		render( <AiToolsPane isActive /> );
	} );
}

beforeEach( () => {
	apiFetch.mockReset();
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
