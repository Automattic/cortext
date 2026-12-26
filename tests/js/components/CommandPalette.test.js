import { act, fireEvent, render, screen } from '@testing-library/react';
import { speak } from '@wordpress/a11y';
import apiFetch from '@wordpress/api-fetch';
import { createRegistry, RegistryProvider } from '@wordpress/data';

const mockNavigate = jest.fn();
const mockUseDocuments = jest.fn();
const mockCreateDocument = jest.fn();
let mockRecents = [];
let mockRelated = [];
let mockOpenId = null;
let mockRecord;
let mockIsShort = false;

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );
jest.mock( '@wordpress/a11y', () => ( { speak: jest.fn() } ) );
jest.mock( '../../../src/tour/TourContext', () => ( {
	useTour: () => ( { restart: jest.fn() } ),
} ) );
jest.mock( '@tanstack/react-router', () => ( {
	useNavigate: () => mockNavigate,
} ) );
jest.mock( '../../../src/hooks/useWorkspaceHomePath', () => ( {
	useWorkspaceHomePath: () => ( { homePath: 'home-1' } ),
} ) );
jest.mock( '../../../src/hooks/useRecents', () => ( {
	useRecents: () => ( { recents: mockRecents } ),
} ) );
jest.mock( '../../../src/hooks/useRelatedDocuments', () => ( {
	__esModule: true,
	default: ( id ) => ( id ? mockRelated : [] ),
} ) );
jest.mock( '../../../src/hooks/useMediaQuery', () => ( {
	__esModule: true,
	default: ( query ) =>
		query.includes( 'max-height' ) ? mockIsShort : true,
} ) );
jest.mock( '../../../src/hooks/useDocuments', () => ( {
	__esModule: true,
	default: ( args ) => mockUseDocuments( args ),
} ) );
jest.mock( '../../../src/documents', () => ( {
	documentTitle: ( document ) => document?.title?.raw ?? document?.title,
	listIconForRecord: () => null,
	useCreateDocument: () => mockCreateDocument,
} ) );
jest.mock( '../../../src/components/paletteCommandUtils', () => ( {
	ACTIVE_STATUSES: [ 'draft', 'private', 'publish' ],
	useCopyToClipboard: () => jest.fn(),
	useDocumentAccess: () => ( { record: mockRecord } ),
	useOpenDocumentId: () => mockOpenId,
	useRunFromPalette: () => async ( close, action ) => {
		close();
		await action();
	},
} ) );
// Each file's commands are covered on their own and end to end. These stand
// in for the ones the list opens with.
jest.mock( '../../../src/components/DocumentPaletteCommands', () => {
	const { useCommand } = require( '@wordpress/commands' );
	const Command = ( { name, label, category, openPrompt } ) => {
		useCommand( {
			name: `cortext/action/${ name }`,
			label,
			category,
			context: 'root',
			callback: ( { close } ) =>
				name === 'rename'
					? openPrompt( {
							placeholder: 'New title',
							renderItems: () => null,
					  } )
					: close(),
		} );
		return null;
	};
	return {
		__esModule: true,
		default: ( { openPrompt } ) =>
			[
				[ 'new-document', 'New document…', 'action' ],
				[ 'new-collection', 'New collection…', 'action' ],
				[ 'new-row', 'New Album…', 'action' ],
				[ 'visibility', 'Who can see this document?', 'edit' ],
				[ 'show-in-graph', 'Show in the graph', 'edit' ],
				[ 'rename', 'Rename…', 'edit' ],
			].map( ( [ name, label, category ] ) => (
				<Command
					key={ name }
					{ ...{ name, label, category, openPrompt } }
				/>
			) ),
	};
} );
jest.mock( '../../../src/components/CollectionPaletteCommands', () => ( {
	__esModule: true,
	default: () => null,
} ) );
jest.mock( '../../../src/components/CommandPalettePreview', () => ( {
	__esModule: true,
	default: ( { doc, documents } ) => (
		<div
			data-testid="preview"
			data-documents={ documents.map( ( { id } ) => id ).join( ',' ) }
		>
			{ doc?.id ?? '' }
		</div>
	),
} ) );
jest.mock( '../../../src/hooks/useAppearance', () => ( {
	__esModule: true,
	default: () => ( { preference: 'auto', setPreference: jest.fn() } ),
} ) );

import CommandPalette, {
	openCommandPalette,
} from '../../../src/components/CommandPalette';

const PLACEHOLDER = 'Search or run a command';
const notes = { id: 7, title: 'Notes', path: 'notes-7', parent_title: 'Team' };
const people = { id: 12, title: 'People', path: 'people-12' };
const ada = {
	id: 30,
	title: 'Ada',
	path: 'ada-30',
	collection: { id: 12, title: 'People' },
};

const resolved =
	( documents, error = null ) =>
	( args ) => ( {
		documents,
		total: documents.length,
		resolvedSearch: args.search,
		resolvedFilterQuery: args.filterQuery,
		hasResolved: true,
		error,
	} );
// Only `search` finds something.
const found = ( search, documents ) => {
	const nothing = [];
	return ( args ) =>
		resolved( args.search === search ? documents : nothing )( args );
};
const pending = () => ( {
	documents: [],
	total: 0,
	resolvedSearch: null,
	resolvedFilterQuery: null,
	hasResolved: false,
	error: null,
} );

function renderPalette() {
	const registry = createRegistry();
	registry.registerStore( 'core', {
		reducer: ( state = {} ) => state,
		selectors: { canUser: () => true },
	} );
	registry.registerStore( 'core/keyboard-shortcuts-parent', {
		reducer: ( state = {} ) => state,
	} );
	const palette = (
		<RegistryProvider value={ registry }>
			<CommandPalette
				canvasRef={ { current: null } }
				setSidebarCollapsed={ jest.fn() }
			/>
		</RegistryProvider>
	);
	const view = render( palette );
	act( openCommandPalette );
	return { rerender: () => view.rerender( palette ) };
}

const input = () => screen.getByPlaceholderText( PLACEHOLDER );
const type = ( value, wait = 150 ) => {
	act( () => {
		fireEvent.change( input(), { target: { value } } );
	} );
	act( () => {
		jest.advanceTimersByTime( wait );
	} );
};
const press = ( key, init ) =>
	act( () => {
		fireEvent.keyDown( input(), { key, ...init } );
	} );
const options = () =>
	screen.getAllByRole( 'option' ).map( ( option ) => option.textContent );
const highlighted = () =>
	screen
		.getAllByRole( 'option' )
		.find( ( option ) => option.getAttribute( 'aria-selected' ) === 'true' )
		?.textContent;
const opened = () => mockNavigate.mock.calls.at( -1 )?.[ 0 ].params._splat;

beforeEach( () => {
	jest.useFakeTimers();
	global.ResizeObserver = class {
		observe() {}
		unobserve() {}
		disconnect() {}
	};
	window.Element.prototype.scrollIntoView = jest.fn();
	mockNavigate.mockReset();
	mockCreateDocument.mockReset();
	mockUseDocuments.mockReset();
	mockUseDocuments.mockImplementation( resolved( [] ) );
	mockRecents = [];
	mockRelated = [];
	mockOpenId = null;
	mockRecord = undefined;
	mockIsShort = false;
	// Answers when a test asks it to.
	apiFetch.mockReset();
	apiFetch.mockReturnValue( new Promise( () => {} ) );
} );

afterEach( () => {
	jest.useRealTimers();
} );

describe( 'CommandPalette opening list', () => {
	const row = { id: 9, status: 'private', cortext_in_tree: false };

	it( 'lists recents without the open document, then three actions', () => {
		mockOpenId = 9;
		mockRecord = row;
		mockRecents = [ { id: 9, title: 'Open', path: 'open-9' }, notes, ada ];
		renderPalette();

		expect( options() ).toEqual( [
			'NotesTeam',
			'AdaPeople',
			'New Album…',
			'Who can see this document?Private',
			'Show in the graph',
		] );
		expect( mockUseDocuments ).not.toHaveBeenCalled();
	} );

	it( 'goes to the previous document on Enter', () => {
		mockOpenId = 9;
		mockRecents = [ { id: 9, title: 'Open', path: 'open-9' }, notes ];
		renderPalette();

		press( 'Enter' );

		expect( opened() ).toBe( 'notes-7' );
		expect( screen.queryByPlaceholderText( PLACEHOLDER ) ).toBeNull();
	} );

	it( 'shows fewer documents in a short window', () => {
		mockRecents = [ 1, 2, 3, 4, 5 ].map( ( id ) => ( {
			id,
			title: `Doc ${ id }`,
			path: `doc-${ id }`,
		} ) );
		mockIsShort = true;
		renderPalette();

		expect( options() ).toEqual( [
			'Doc 1',
			'Doc 2',
			'Doc 3',
			'New document…',
			'New collection…',
		] );
	} );

	it( 'lists the documents linked to the open one and what joins them', () => {
		mockOpenId = 9;
		mockRecord = { ...row, title: 'Kind of Blue' };
		mockRecents = [ notes ];
		mockRelated = [
			{ ...ada, link: 'Artist' },
			// Already in recents.
			{ ...notes, link: 'Mentions this' },
			{ id: 41, title: 'So What', path: 'so-what-41', link: 'Tracks' },
			{ id: 42, title: 'Columbia', path: 'columbia-42', link: 'Label' },
			{ id: 43, title: 'Fourth', path: 'fourth-43', link: 'Tracks' },
		];
		renderPalette();

		expect( screen.getByText( 'Linked to Kind of Blue' ) ).toBeVisible();
		expect( options().slice( 0, 4 ) ).toEqual( [
			'NotesTeam',
			'AdaArtist',
			'So WhatTracks',
			'ColumbiaLabel',
		] );
		expect( options() ).toHaveLength( 7 );
	} );

	it( 'lists the last edited rows of the open collection', () => {
		mockOpenId = 12;
		mockRecord = {
			id: 12,
			title: 'People',
			status: 'private',
			cortext_defines_trait: true,
		};
		mockRelated = [ ada ];
		renderPalette();

		expect( screen.getByText( 'Last edited in People' ) ).toBeVisible();
		expect( options()[ 0 ] ).toBe( 'Ada' );
	} );

	it( 'offers ways to start when there is nothing to go back to', () => {
		renderPalette();

		expect(
			screen.getByText( 'Documents you open will show up here.' )
		).toBeInTheDocument();
		expect( options() ).toEqual( [
			'New document…',
			'New collection…',
			'Import documents',
			'Take the tour',
		] );
	} );

	it( 'keeps the highlight the user moved when recents change', () => {
		mockRecents = [ notes, people ];
		const { rerender } = renderPalette();
		press( 'ArrowDown' );
		expect( highlighted() ).toBe( 'People' );

		mockRecents = [ ada, notes, people ];
		rerender();

		expect( screen.getByTestId( 'preview' ) ).toHaveTextContent( '12' );
	} );
} );

describe( 'CommandPalette search', () => {
	it( 'opens the trash by its initials', () => {
		renderPalette();
		type( 'gt' );

		expect( highlighted() ).toBe( 'Go to Trash' );
		press( 'Enter' );
		expect( opened() ).toBe( 'trash' );
	} );

	it( 'puts a document with that very name before the initials', () => {
		mockUseDocuments.mockImplementation(
			resolved( [ notes, { id: 5, title: 'GT', path: 'gt-5' } ] )
		);
		renderPalette();
		type( 'gt' );

		expect( options() ).toEqual( [ 'GT', 'Go to Trash', 'NotesTeam' ] );
		expect( highlighted() ).toBe( 'GT' );
	} );

	it( 'waits for the documents when Enter follows the initials right away', () => {
		mockUseDocuments.mockImplementation(
			resolved( [ { id: 5, title: 'GT', path: 'gt-5' } ] )
		);
		renderPalette();
		type( 'gt', 0 );
		press( 'Enter' );
		expect( mockNavigate ).not.toHaveBeenCalled();

		act( () => {
			jest.advanceTimersByTime( 150 );
		} );

		expect( opened() ).toBe( 'gt-5' );
	} );

	it( 'runs the held command when the search fails', () => {
		mockUseDocuments.mockImplementation(
			resolved( [ notes ], new Error( 'network' ) )
		);
		renderPalette();
		type( 'gt', 0 );
		press( 'Enter' );
		act( () => {
			jest.advanceTimersByTime( 150 );
		} );

		expect( opened() ).toBe( 'trash' );
	} );

	it( 'forgets the held Enter when the search changes', () => {
		renderPalette();
		type( 'gt', 0 );
		press( 'Enter' );
		type( 'gta' );

		expect( mockNavigate ).not.toHaveBeenCalled();
	} );

	it( 'lists titles that start with the search, then commands, then the rest', () => {
		mockUseDocuments.mockImplementation(
			resolved( [ { id: 1, title: 'Renaissance', path: 'r-1' }, notes ] )
		);
		mockOpenId = 9;
		mockRecord = { id: 9, status: 'private', title: { raw: 'Open' } };
		renderPalette();
		type( 'rena' );

		expect( options() ).toEqual( [
			'Renaissance',
			'Rename…Open',
			'NotesTeam',
			'New document “rena”',
		] );
	} );

	it( 'creates what it did not find, only once it has looked', async () => {
		mockUseDocuments.mockImplementation( pending );
		mockCreateDocument.mockResolvedValue( { id: 3, slug: 'zebra' } );
		renderPalette();
		type( 'zebra' );
		expect( screen.queryAllByRole( 'option' ) ).toEqual( [] );

		mockUseDocuments.mockImplementation( resolved( [] ) );
		type( 'zebras' );
		expect( options() ).toEqual( [ 'New document “zebras”' ] );
		expect( screen.getByText( 'Nothing matches.' ) ).toBeInTheDocument();
		expect( highlighted() ).toBeUndefined();
		press( 'Enter' );
		expect( mockCreateDocument ).not.toHaveBeenCalled();

		press( 'ArrowDown' );
		expect( highlighted() ).toBe( 'New document “zebras”' );
		await act( async () => {
			fireEvent.keyDown( input(), { key: 'Enter' } );
		} );

		expect( mockCreateDocument ).toHaveBeenCalledWith( {
			title: 'zebras',
		} );
		expect( opened() ).toBe( 'zebra-3' );
	} );

	it( 'keeps the previous results while the next search loads, and drops them if it fails', () => {
		mockUseDocuments.mockImplementation( resolved( [ notes ] ) );
		renderPalette();
		type( 'note' );
		mockUseDocuments.mockImplementation( pending );
		type( 'notes' );
		expect( options() ).toEqual( [ 'NotesTeam' ] );

		mockUseDocuments.mockImplementation(
			resolved( [ notes ], new Error( 'network' ) )
		);
		type( 'notesx' );
		expect( screen.queryAllByRole( 'option' ) ).toEqual( [] );
		expect(
			screen.getByText( "Couldn't search your documents." )
		).toBeInTheDocument();
		expect( screen.queryByText( 'Nothing matches.' ) ).toBeNull();
	} );

	it( 'opens the match when Enter comes before it', () => {
		mockUseDocuments.mockImplementation( resolved( [ notes ] ) );
		renderPalette();
		type( 'notes', 0 );
		press( 'Enter' );
		expect( mockNavigate ).not.toHaveBeenCalled();

		act( () => {
			jest.advanceTimersByTime( 150 );
		} );
		expect( opened() ).toBe( 'notes-7' );
	} );

	it( 'opens a listed match right away while the search loads', () => {
		mockUseDocuments.mockImplementation( resolved( [ notes ] ) );
		renderPalette();
		type( 'note' );
		mockUseDocuments.mockImplementation( pending );
		type( 'notes', 0 );
		press( 'Enter' );

		expect( opened() ).toBe( 'notes-7' );
	} );

	it( 'neither opens an old result nor creates when Enter comes before finding nothing', () => {
		mockUseDocuments.mockImplementation( found( 'notes', [ notes ] ) );
		renderPalette();
		type( 'notes' );
		type( 'notesx', 0 );
		press( 'Enter' );
		act( () => {
			jest.advanceTimersByTime( 150 );
		} );

		expect( options() ).toEqual( [ 'New document “notesx”' ] );
		expect( highlighted() ).toBeUndefined();
		expect( mockNavigate ).not.toHaveBeenCalled();
		expect( mockCreateDocument ).not.toHaveBeenCalled();
	} );

	it( 'does not highlight creating when the highlighted result goes away', () => {
		mockUseDocuments.mockImplementation( found( 'e', [ notes, people ] ) );
		renderPalette();
		type( 'e' );
		type( 'ex', 0 );
		press( 'ArrowDown' );
		expect( highlighted() ).toBe( 'People' );
		act( () => {
			jest.advanceTimersByTime( 150 );
		} );

		expect( options() ).toEqual( [ 'New document “ex”' ] );
		expect( highlighted() ).toBeUndefined();
	} );

	it( 'previews the highlighted document and prefetches the listed ones', () => {
		mockUseDocuments.mockImplementation( resolved( [ notes, people ] ) );
		renderPalette();
		type( 'e' );

		const preview = screen.getByTestId( 'preview' );
		expect( preview ).toHaveTextContent( '7' );
		expect( preview ).toHaveAttribute( 'data-documents', '7,12' );
	} );

	it( 'opens the highlighted document in a new tab', () => {
		mockRecents = [ notes ];
		const open = jest.spyOn( window, 'open' ).mockReturnValue( null );
		renderPalette();
		press( 'Enter', { ctrlKey: true } );

		expect( open.mock.calls[ 0 ][ 0 ] ).toContain( 'p=%2Fnotes-7' );
		expect( mockNavigate ).not.toHaveBeenCalled();
		open.mockRestore();
	} );
} );

it( 'keeps what is typed in a prompt when Backspace has nothing before it', () => {
	renderPalette();
	type( 'rename' );
	press( 'Enter' );
	const title = screen.getByPlaceholderText( 'New title' );
	const backspace = () =>
		act( () => {
			fireEvent.keyDown( title, { key: 'Backspace' } );
		} );
	act( () => {
		fireEvent.change( title, { target: { value: 'abc' } } );
	} );
	title.setSelectionRange( 0, 0 );

	backspace();
	expect( title ).toHaveValue( 'abc' );

	act( () => {
		fireEvent.change( title, { target: { value: '' } } );
	} );
	backspace();
	expect( input() ).toBeVisible();
} );

describe( 'CommandPalette filters', () => {
	const values = {
		people: [
			{ id: 1, name: 'Ada', is_you: true },
			{ id: 3, name: 'Leo Martins', is_you: false },
		],
		places: [ people ],
	};
	const chip = ( name ) => screen.getByRole( 'button', { name } );
	const click = async ( element ) =>
		act( async () => {
			fireEvent.click( element );
		} );
	const lastQuery = () =>
		mockUseDocuments.mock.calls.at( -1 )?.[ 0 ].filterQuery;
	// The same document with what a search says about it.
	const matched = {
		...ada,
		author: { id: 3, name: 'Leo Martins' },
		matches: {
			title: [ { text: 'Ada', match: false } ],
			lines: [
				{
					label: 'Link',
					pieces: [
						{ text: 'bread', match: true },
						{ text: '.example', match: false },
					],
				},
			],
		},
	};

	beforeEach( () => {
		apiFetch.mockResolvedValue( values );
		window.cortextSettings = { hasOtherPeople: true };
	} );
	afterEach( () => {
		delete window.cortextSettings;
	} );

	it( 'asks for nothing until they are used', async () => {
		renderPalette();
		expect( apiFetch ).not.toHaveBeenCalled();

		await act( async () => chip( 'In' ).focus() );
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'leaves out people when there is only one', () => {
		window.cortextSettings = { hasOtherPeople: false };
		renderPalette();

		expect( screen.queryByRole( 'button', { name: 'By' } ) ).toBeNull();
		expect( chip( 'Edited' ) ).toBeVisible();
	} );

	it( 'filters without words, and Backspace brings the opening list back', async () => {
		mockUseDocuments.mockImplementation( resolved( [ matched ] ) );
		mockRecents = [ notes ];
		renderPalette();
		await click( chip( 'By' ) );
		await click( screen.getByRole( 'option', { name: 'Leo Martins' } ) );

		expect( lastQuery() ).toBe( 'author=3' );
		expect( options() ).toEqual( [
			'AdaPeople · Leo MartinsLink: bread.example',
		] );
		expect( screen.getByText( 'Documents · 1' ) ).toBeVisible();
		expect( speak ).toHaveBeenLastCalledWith( '1 document found.' );
		expect( input() ).toHaveFocus();

		press( 'Backspace' );
		expect( options()[ 0 ] ).toBe( 'NotesTeam' );
	} );

	it( 'stops at the start of the text when Backspace is held', async () => {
		renderPalette();
		await click( chip( 'Edited' ) );
		await click( screen.getByRole( 'option', { name: 'Today' } ) );

		press( 'Backspace', { repeat: true } );
		expect( chip( 'Edited today' ) ).toBeVisible();
		press( 'Backspace' );
		expect( chip( 'Edited' ) ).toBeVisible();
	} );

	it( 'asks for the people and places again after failing', async () => {
		apiFetch.mockRejectedValueOnce( new Error() );
		renderPalette();
		await click( chip( 'In' ) );
		expect(
			screen.getByText(
				'Couldn’t load the pages and collections. Open the list again to retry.'
			)
		).toBeVisible();

		await act( async () => chip( 'Edited' ).focus() );
		await click( chip( 'In' ) );
		expect(
			screen.getByRole( 'option', { name: /People/ } )
		).toBeVisible();
	} );

	it( 'does not open what is listed when the filter’s search is on its way', async () => {
		mockUseDocuments.mockImplementation( resolved( [ matched ] ) );
		renderPalette();
		type( 'ada' );
		mockUseDocuments.mockImplementation( pending );
		await click( chip( 'Titles only' ) );
		press( 'Enter' );
		expect( mockNavigate ).not.toHaveBeenCalled();

		mockUseDocuments.mockImplementation( resolved( [] ) );
		type( 'ada', 0 );
		expect( chip( 'Titles only' ) ).toBeVisible();
		expect( mockNavigate ).not.toHaveBeenCalled();
	} );

	it( 'keeps “Titles only” off until there are words', async () => {
		renderPalette();
		await click( chip( 'Titles only' ) );
		expect( chip( 'Titles only' ) ).toHaveAttribute(
			'aria-pressed',
			'false'
		);

		type( 'ada' );
		await click( chip( 'Titles only' ) );
		expect( lastQuery() ).toBe( 'titles_only=1' );
	} );

	it( 'offers the person typed, while Enter still opens the best result', async () => {
		mockUseDocuments.mockImplementation( resolved( [ matched ] ) );
		renderPalette();
		await act( async () => type( 'bread leo' ) );

		expect( options()[ 0 ] ).toBe( 'By Leo Martinsand “bread”' );
		expect( highlighted() ).toContain( 'Ada' );

		await click( screen.getAllByRole( 'option' )[ 0 ] );
		expect( input() ).toHaveValue( 'bread' );
		expect( chip( 'By Leo Martins' ) ).toBeVisible();
	} );

	it( 'Escape goes from the list to its filter and then to the search', async () => {
		renderPalette();
		await click( chip( 'Edited' ) );
		const escape = () =>
			act( () => {
				fireEvent.keyDown( document.activeElement, { key: 'Escape' } );
			} );

		escape();
		expect( chip( 'Edited' ) ).toHaveFocus();
		escape();
		expect( input() ).toHaveFocus();
	} );

	it( 'says when nothing matches and removes the filters', async () => {
		renderPalette();
		await click( chip( 'More' ) );
		await click( screen.getByRole( 'option', { name: /^Public/ } ) );

		expect( screen.getByText( 'No documents match.' ) ).toBeVisible();
		press( 'Enter' );
		expect( screen.queryByRole( 'button', { name: 'Public' } ) ).toBeNull();
	} );
} );
