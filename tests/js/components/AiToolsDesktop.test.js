import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useCopyToClipboard } from '@wordpress/compose';

let mockActivity;
const mockCreateErrorNotice = jest.fn();
const mockActions = {
	turnAi: jest.fn(),
	updateConnection: jest.fn(),
	updateSession: jest.fn(),
	removeConnection: jest.fn(),
	hideFromAi: jest.fn(),
};
jest.mock( '@tanstack/react-router', () => ( {
	useNavigate: () => jest.fn(),
} ) );
jest.mock( '@wordpress/api-fetch', () =>
	jest.fn( () => Promise.resolve( { documents: [] } ) )
);
jest.mock( '@wordpress/data', () => ( {
	...jest.requireActual( '@wordpress/data' ),
	useDispatch: () => ( { createErrorNotice: mockCreateErrorNotice } ),
} ) );
jest.mock( '@wordpress/compose', () => ( {
	...jest.requireActual( '@wordpress/compose' ),
	useCopyToClipboard: jest.fn(),
} ) );
jest.mock( '../../../src/hooks/useAiActivity', () => ( {
	...jest.requireActual( '../../../src/hooks/useAiActivity' ),
	__esModule: true,
	default: () => mockActivity,
	turnAi: ( ...args ) => mockActions.turnAi( ...args ),
	updateConnection: ( ...args ) => mockActions.updateConnection( ...args ),
	updateSession: ( ...args ) => mockActions.updateSession( ...args ),
	removeConnection: ( ...args ) => mockActions.removeConnection( ...args ),
	hideFromAi: ( ...args ) => mockActions.hideFromAi( ...args ),
} ) );

import AiToolsDesktop from '../../../src/components/aiTools/AiToolsDesktop';

const claude = {
	id: 'abc',
	client: 'claude-code',
	signer: 'Anthropic PBC',
	path: '/bin/claude',
	state: 'allowed',
	isKnown: true,
	isLimited: false,
	roots: [],
};
const session = {
	id: 's1',
	connection: 'abc',
	folder: 'shop',
	since: 1,
	last: 1,
	isRunning: true,
	isStopped: false,
	opened: [],
	searches: [],
	rows: 0,
	found: 0,
	collections: 0,
};
const hidden = [ { id: 7, title: 'Salaries', at: 0 } ];

const getSwitch = () =>
	screen.getByRole( 'checkbox', { name: 'Let AI apps read your documents' } );
const press = ( name ) =>
	act( async () =>
		fireEvent.click( screen.getByRole( 'button', { name } ) )
	);

async function renderScreen( activity ) {
	mockActivity = {
		enabled: true,
		command: '"/My Apps/php" "/My Apps/relay.php" "/My Data/site"',
		connections: [],
		sessions: [],
		hidden: [],
		now: 100,
		...activity,
	};
	let view;
	await act( async () => {
		view = render( <AiToolsDesktop /> );
	} );
	return ( changes ) =>
		act( async () => {
			mockActivity = { ...mockActivity, ...changes };
			view.rerender( <AiToolsDesktop /> );
		} );
}

beforeEach( () => {
	jest.clearAllMocks();
	mockActions.turnAi.mockResolvedValue();
	global.ResizeObserver = class {
		observe() {}
		unobserve() {}
		disconnect() {}
	};
} );

describe( 'AiToolsDesktop', () => {
	it( 'offers only the switch until it is turned on', async () => {
		await renderScreen( { enabled: false } );

		expect( getSwitch() ).not.toBeChecked();
		expect(
			screen.getByText( /Nothing can connect until you turn this on/ )
		).toBeVisible();
		expect( screen.queryByRole( 'button' ) ).not.toBeInTheDocument();

		await act( async () => fireEvent.click( getSwitch() ) );
		expect( mockActions.turnAi ).toHaveBeenCalledWith( true );
	} );

	it( 'stays on and says so when turning it off fails', async () => {
		await renderScreen();
		mockActions.turnAi.mockRejectedValueOnce( new Error() );
		await act( async () => fireEvent.click( getSwitch() ) );

		expect( getSwitch() ).toBeChecked();
		expect( mockCreateErrorNotice ).toHaveBeenCalled();
	} );

	it( 'keeps the apps while off, without letting any of them read', async () => {
		await renderScreen( {
			enabled: false,
			connections: [
				claude,
				{ ...claude, id: 'def', client: 'codex', state: 'paused' },
				{ ...claude, id: 'ghi', client: 'other', state: 'waiting' },
			],
			hidden,
		} );

		const [ first, second ] = screen.getAllByRole( 'listitem' );
		expect( first ).toHaveTextContent( 'Can’t read while this is off' );
		expect( second ).toHaveTextContent(
			'Stays paused when you turn it on'
		);
		expect( screen.queryByText( 'other' ) ).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: /^(Pause|Resume|Allow)/ } )
		).not.toBeInTheDocument();
		expect(
			screen.getByText( /Your apps and hidden documents stay saved/ )
		).toBeVisible();
	} );

	it( 'says what each app is doing and can reach', async () => {
		await renderScreen( {
			connections: [
				claude,
				{
					...claude,
					id: 'def',
					client: 'codex',
					state: 'paused',
					isLimited: true,
					roots: [ { id: 1, title: 'Trips' } ],
				},
			],
			sessions: [
				{
					...session,
					last: 99,
					opened: [ { id: 3, title: 'Recipes', at: 99 } ],
				},
				// Paused right after it read something.
				{ ...session, id: 's2', connection: 'def', last: 99 },
			],
			hidden,
		} );

		const first = screen.getByRole( 'listitem', { name: 'Claude Code' } );
		expect( first ).toHaveTextContent(
			'Reading “Recipes”· Everything except hidden documents'
		);
		expect(
			screen.getByRole( 'listitem', { name: 'Codex' } )
		).toHaveTextContent( 'Paused· Only 1 document' );

		await press( 'Pause Claude Code' );
		expect( mockActions.updateConnection ).toHaveBeenCalledWith( 'abc', {
			state: 'paused',
		} );
		await press( 'Resume Codex' );
		expect( mockActions.updateConnection ).toHaveBeenCalledWith( 'def', {
			state: 'allowed',
		} );
	} );

	it( 'always warns about an app that nobody confirms', async () => {
		await renderScreen( { connections: [ { ...claude, signer: '' } ] } );
		expect( screen.getByText( /can’t confirm who made it/ ) ).toBeVisible();
	} );

	it( 'gives each app its way to connect', async () => {
		await renderScreen();
		await press( 'Connect an app' );
		const copied = () => useCopyToClipboard.mock.calls.at( -1 )[ 0 ];

		expect(
			screen.getByRole( 'radio', { name: 'Claude Code' } )
		).toBeChecked();
		expect( copied() ).toBe(
			`claude mcp add --scope user cortext -- ${ mockActivity.command }`
		);
		expect( screen.getByRole( 'status' ) ).toHaveTextContent(
			'Waiting for Claude Code'
		);

		fireEvent.click( screen.getByRole( 'radio', { name: 'Another app' } ) );
		expect( JSON.parse( copied() ) ).toEqual( {
			mcpServers: {
				cortext: {
					command: '/My Apps/php',
					args: [ '/My Apps/relay.php', '/My Data/site' ],
				},
			},
		} );
	} );

	it( 'shows what it copies when asked', async () => {
		await renderScreen();
		await press( 'Connect an app' );
		const code = screen.getByText( /^claude mcp add/ );
		expect( code ).not.toBeVisible();

		await press( 'Show command' );
		expect( code ).toBeVisible();
	} );

	it( 'goes back to the list once an app connecting gets its answer', async () => {
		const update = await renderScreen();
		await press( 'Connect an app' );
		await update( {
			connections: [ { ...claude, state: 'waiting' } ],
			sessions: [ session ],
		} );
		await press( 'Allow' );

		expect( mockActions.updateConnection ).toHaveBeenCalledWith( 'abc', {
			state: 'allowed',
		} );
		expect(
			screen.getByRole( 'heading', { name: 'Connected apps' } )
		).toBeVisible();
	} );

	it( 'answers the session that asks, not another of the same app', async () => {
		await renderScreen( {
			connections: [ { ...claude, state: 'waiting' } ],
			sessions: [
				{ ...session, isOnce: true },
				{ ...session, id: 's2', folder: 'blog', isOnce: false },
			],
		} );

		expect( screen.getByText( /in the folder “blog”/ ) ).toBeVisible();
		await press( 'Only this time' );
		expect( mockActions.updateSession ).toHaveBeenCalledWith( 's2', {
			once: true,
		} );
	} );

	it( 'keeps the keyboard in place when what had it goes away', async () => {
		const update = await renderScreen( { hidden } );
		screen.getByRole( 'button', { name: /^Hidden documents/ } ).focus();
		await press( /^Hidden documents/ );
		expect(
			screen.getByRole( 'heading', { name: 'Hidden documents' } )
		).toHaveFocus();

		screen
			.getByRole( 'button', { name: 'Stop hiding “Salaries”' } )
			.focus();
		await press( 'Stop hiding “Salaries”' );
		expect( mockActions.hideFromAi ).toHaveBeenCalledWith( 7, false );
		await update( { hidden: [] } );
		expect(
			screen.getByRole( 'heading', { name: 'Hidden documents' } )
		).toHaveFocus();
	} );

	it( 'lists by day what was read, without the sessions that read nothing', async () => {
		const today = Date.now() / 1000;
		await renderScreen( {
			connections: [ claude ],
			sessions: [
				{ ...session, last: today },
				{
					...session,
					id: 's2',
					isRunning: false,
					last: today - 86400,
					searches: [ 'rice' ],
				},
				{
					...session,
					id: 's3',
					isRunning: false,
					last: today,
					opened: [ { id: 3, title: 'Recipes', at: today } ],
				},
			],
		} );
		await press( /^Activity/ );

		expect(
			screen
				.getAllByRole( 'heading', { level: 3 } )
				.map( ( { textContent } ) => textContent )
		).toEqual( [ 'Today', 'Yesterday' ] );
		const articles = screen.getAllByRole( 'article' );
		expect( articles ).toHaveLength( 2 );
		expect(
			within( articles[ 0 ] ).getByRole( 'button', { name: 'Recipes' } )
		).toBeVisible();
	} );
} );
