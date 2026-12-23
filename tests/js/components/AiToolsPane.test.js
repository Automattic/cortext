import { act, fireEvent, render, screen } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import { useCopyToClipboard } from '@wordpress/compose';

jest.mock( '@tanstack/react-router', () => ( {
	useNavigate: () => jest.fn(),
} ) );
let mockActivity;
const mockUpdateSession = jest.fn();
jest.mock( '../../../src/hooks/useAiActivity', () => ( {
	...jest.requireActual( '../../../src/hooks/useAiActivity' ),
	__esModule: true,
	default: () => mockActivity,
	updateSession: ( ...args ) => mockUpdateSession( ...args ),
} ) );

import AiToolsPane from '../../../src/components/AiToolsPane';

jest.mock( '@wordpress/api-fetch', () => jest.fn() );
jest.mock( '@wordpress/compose', () => ( {
	...jest.requireActual( '@wordpress/compose' ),
	useCopyToClipboard: jest.fn(),
} ) );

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
	apiFetch.mockResolvedValue( [] );
	mockActivity = { connections: [], sessions: [], hidden: [], now: 0 };
	global.ResizeObserver = class {
		observe() {}
		unobserve() {}
		disconnect() {}
	};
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
			command: '"php" "relay.php" "site"',
			others: [],
		} );

		expect( screen.getByLabelText( 'Command' ) ).toHaveValue(
			'claude mcp add --scope user cortext -- "php" "relay.php" "site"'
		);
		expect(
			screen.queryByText( 'Also on this connection' )
		).not.toBeInTheDocument();
	} );

	it( 'answers the session that asks, not another of the same tool', async () => {
		const session = {
			connection: 'abc',
			isRunning: true,
			isStopped: false,
			opened: [],
			searches: [],
			found: 0,
			collections: 0,
			last: 0,
		};
		mockActivity.connections = [
			{
				id: 'abc',
				client: 'claude-code',
				signer: 'Anthropic PBC',
				state: 'waiting',
				isKnown: true,
				isLimited: false,
				roots: [],
			},
		];
		mockActivity.sessions = [
			{ ...session, id: 's1', folder: 'shop', isOnce: true },
			{ ...session, id: 's2', folder: 'blog', isOnce: false },
		];
		await renderPane( {
			...CONNECTED,
			address: null,
			command: '"php" "relay.php" "site"',
			others: [],
		} );

		expect( screen.getByText( /in the folder “blog”/ ) ).toBeVisible();
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Only this time' } )
		);
		expect( mockUpdateSession ).toHaveBeenCalledWith( 's2', {
			once: true,
		} );
	} );

	it( 'copies the configuration for Claude Desktop in one piece', async () => {
		await renderPane( {
			...CONNECTED,
			address: null,
			command: '"/My Apps/php" "/My Apps/relay.php" "/My Data/site"',
			others: [],
		} );
		fireEvent.click(
			screen.getByRole( 'radio', { name: 'Claude Desktop' } )
		);

		expect(
			screen.getByRole( 'button', { name: 'Copy for Claude Desktop' } )
		).toBeVisible();
		const [ configuration ] = useCopyToClipboard.mock.calls.at( -1 );
		expect( JSON.parse( configuration ) ).toEqual( {
			mcpServers: {
				cortext: {
					command: '/My Apps/php',
					args: [ '/My Apps/relay.php', '/My Data/site' ],
				},
			},
		} );
	} );
} );
