import '@testing-library/jest-dom';
import { act, fireEvent, render, screen } from '@testing-library/react';

let mockActivity = null;
let mockParams = {};
const mockUpdateConnection = jest.fn();
const mockUpdateSession = jest.fn();

jest.mock( '@tanstack/react-router', () => ( {
	useNavigate: () => jest.fn(),
	useParams: () => mockParams,
} ) );
jest.mock( '../../../src/router/useResolveEntity', () => ( {
	SETTINGS_AI_TOOLS_URI: 'settings/ai-tools',
} ) );
jest.mock( '../../../src/hooks/useAiActivity', () => ( {
	...jest.requireActual( '../../../src/hooks/useAiActivity' ),
	__esModule: true,
	default: () => mockActivity,
	isReadingNow: () => false,
	updateConnection: ( ...args ) => mockUpdateConnection( ...args ),
	updateSession: ( ...args ) => mockUpdateSession( ...args ),
} ) );

jest.mock( '@wordpress/a11y', () => ( { speak: jest.fn() } ) );

import { speak } from '@wordpress/a11y';
import AiActivity from '../../../src/components/aiTools/AiActivity';

const connection = {
	id: 'abc',
	client: 'claude-code',
	signer: 'Anthropic PBC',
	path: '/bin/claude',
	state: 'waiting',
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
	rows: 0,
	found: 0,
	searches: [],
};

// The popover places itself after the first render.
async function renderActivity() {
	let view;
	await act( async () => {
		view = render( <AiActivity /> );
	} );
	return view;
}

beforeEach( () => {
	jest.clearAllMocks();
	mockParams = {};
	mockActivity = {
		enabled: true,
		now: 1,
		connections: [ connection ],
		sessions: [ session ],
		hidden: [],
	};
} );

test( 'asks before a new tool reads, without taking the focus', async () => {
	await renderActivity();

	expect(
		screen.getByText( 'Claude Code wants to read your documents' )
	).toBeInTheDocument();
	expect( document.body ).toHaveFocus();
	expect( mockUpdateConnection ).not.toHaveBeenCalled();

	fireEvent.click( screen.getByRole( 'button', { name: 'Allow' } ) );
	expect( mockUpdateConnection ).toHaveBeenCalledWith( 'abc', {
		state: 'allowed',
	} );
} );

test( 'says which company the program that started the app comes from', async () => {
	await renderActivity();

	expect(
		screen.getByText( /Started by a program from Anthropic PBC/ )
	).toBeInTheDocument();
} );

test( 'tells documents seen with their properties from the ones found', async () => {
	mockActivity.connections = [ { ...connection, state: 'allowed' } ];
	mockActivity.sessions = [ { ...session, rows: 3, found: 1 } ];
	await renderActivity();

	await act( async () => {
		fireEvent.click(
			screen.getByRole( 'button', { name: /^Claude Code\./ } )
		);
	} );
	expect(
		screen.getByText( 'Saw the titles and properties of 3 more documents' )
	).toBeInTheDocument();
	expect(
		screen.getByText( 'Saw the title and a few lines of 1 more document' )
	).toBeInTheDocument();
} );

test( 'warns when the maker of a tool is unknown', async () => {
	mockActivity.connections = [
		{ ...connection, signer: '', path: '/bin/node evil.js' },
	];
	await renderActivity();

	expect( screen.getByText( /can’t confirm who made it/ ) ).toHaveTextContent(
		'/bin/node evil.js'
	);
} );

test( 'stops a session', async () => {
	mockActivity.connections = [ { ...connection, state: 'allowed' } ];
	await renderActivity();

	await act( async () => {
		fireEvent.click(
			screen.getByRole( 'button', { name: /^Claude Code\./ } )
		);
	} );
	fireEvent.click(
		screen.getByRole( 'button', { name: 'Stop Claude Code' } )
	);
	expect( mockUpdateSession ).toHaveBeenCalledWith( 's1', { stopped: true } );
} );

test( 'shows nothing while no tool is connected', async () => {
	mockActivity.sessions = [];
	const { container } = await renderActivity();
	expect( container ).toBeEmptyDOMElement();
} );

test( 'leaves the question to the settings page while it is open', async () => {
	mockParams = { _splat: 'settings/ai-tools' };
	await renderActivity();

	expect(
		screen.queryByText( 'Claude Code wants to read your documents' )
	).not.toBeInTheDocument();
} );

test( 'announces the question, and one press takes the keyboard to it', async () => {
	await renderActivity();
	expect( speak ).toHaveBeenCalledTimes( 1 );
	expect( speak ).toHaveBeenCalledWith(
		expect.stringContaining( 'Claude Code wants to read' ),
		'assertive'
	);

	const status = screen.getByRole( 'button', { name: /wants to connect/ } );
	await act( async () => {
		fireEvent.click( status );
	} );
	const panel = screen.getByRole( 'dialog', { name: 'Activity' } );
	expect(
		screen.getByText( 'Claude Code wants to read your documents' )
	).toBeInTheDocument();
	expect( panel ).toContainElement(
		screen.getByRole( 'button', { name: 'Allow' } )
	);
} );

test( 'a tool limited to no documents can not be let in', async () => {
	mockActivity.connections = [ { ...connection, isLimited: true } ];
	await renderActivity();

	fireEvent.click( screen.getByRole( 'button', { name: 'Allow' } ) );
	expect( mockUpdateConnection ).not.toHaveBeenCalled();
	fireEvent.click(
		screen.getByRole( 'button', { name: 'Let it read all of them' } )
	);
	expect( mockUpdateConnection ).toHaveBeenCalledWith( 'abc', {
		roots: null,
	} );
} );

test( 'a program that can not be recognized is only let in this time', async () => {
	mockActivity.connections = [
		{ ...connection, signer: '', path: '', isKnown: false },
	];
	await renderActivity();

	expect( screen.getByText( /has to ask each time/ ) ).toBeInTheDocument();
	expect(
		screen.getByRole( 'button', { name: 'Allow this time' } )
	).toBeInTheDocument();
	expect(
		screen.queryByRole( 'button', { name: 'Only this time' } )
	).not.toBeInTheDocument();
} );

test( 'goes away when apps are turned off, and stays closed after', async () => {
	const { container, rerender } = await renderActivity();
	expect( screen.getByRole( 'dialog', { name: 'Activity' } ) ).toBeVisible();

	const on = mockActivity;
	mockActivity = {
		...on,
		enabled: false,
		sessions: [ { ...session, isRunning: false } ],
	};
	await act( async () => rerender( <AiActivity /> ) );
	expect( container ).toBeEmptyDOMElement();
	expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();

	mockActivity = {
		...on,
		enabled: true,
		connections: [ { ...connection, state: 'allowed' } ],
	};
	await act( async () => rerender( <AiActivity /> ) );
	expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
} );
