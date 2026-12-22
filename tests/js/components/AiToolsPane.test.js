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
	address: 'https://example.com/wp-json/mcp/mcp-adapter-default-server',
	command: null,
	changes: false,
	others: [
		{ name: 'other/erase', label: 'Erase', changes: true },
		{ name: 'other/look', label: 'Look', changes: false },
	],
};
const SWITCH = 'Let AI tools change your Cortext documents';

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
		expect( screen.queryByLabelText( SWITCH ) ).not.toBeInTheDocument();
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
		expect( screen.getByLabelText( SWITCH ) ).toBeInTheDocument();
		expect(
			screen.queryByText( 'Also on this connection' )
		).not.toBeInTheDocument();
	} );

	it( 'saves the switch', async () => {
		await renderPane( CONNECTED );
		apiFetch.mockResolvedValueOnce( { ...CONNECTED, changes: true } );

		await act( async () => {
			fireEvent.click( screen.getByLabelText( SWITCH ) );
		} );

		expect( apiFetch ).toHaveBeenLastCalledWith( {
			path: '/cortext/v1/ai-tools',
			method: 'PUT',
			data: { changes: true },
		} );
		expect( screen.getByLabelText( SWITCH ) ).toBeChecked();
	} );

	it( 'puts the switch back when saving fails', async () => {
		await renderPane( CONNECTED );
		apiFetch.mockRejectedValueOnce( new Error() );

		await act( async () => {
			fireEvent.click( screen.getByLabelText( SWITCH ) );
		} );

		expect( screen.getByLabelText( SWITCH ) ).not.toBeChecked();
		expect( mockCreateErrorNotice ).toHaveBeenCalled();
	} );
} );
