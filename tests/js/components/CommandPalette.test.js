import { act, render, screen } from '@testing-library/react';

const mockUseCommand = jest.fn();
const mockCreateRegistry = jest.fn( () => ( { register: jest.fn() } ) );
const mockOpen = jest.fn();
const mockNavigate = jest.fn();
const mockParentRegistry = {
	parent: true,
	select: () => ( {
		getCommands: () =>
			mockUseCommand.mock.calls.map( ( [ command ] ) => command ),
	} ),
};
const mockUseDocuments = jest.fn();
let mockRecents = [];
let mockIsPaletteOpen = false;

jest.mock( '../../../src/tour/TourContext', () => ( {
	useTour: () => ( { restart: jest.fn() } ),
} ) );

jest.mock( '@wordpress/commands', () => ( {
	store: { name: 'core/commands' },
	useCommand: ( command ) => mockUseCommand( command ),
} ) );

jest.mock( '@wordpress/keyboard-shortcuts', () => ( {
	store: { name: 'core/keyboard-shortcuts' },
} ) );

jest.mock( '@wordpress/preferences', () => ( {
	store: { name: 'core/preferences' },
} ) );

jest.mock( '@wordpress/data', () => {
	const fakeIsOpenSelector = () => mockIsPaletteOpen;
	return {
		createRegistry: ( ...args ) => mockCreateRegistry( ...args ),
		RegistryProvider: ( { children } ) => children,
		useDispatch: () => ( { open: mockOpen } ),
		useRegistry: () => mockParentRegistry,
		useSelect: ( mapSelect ) =>
			mapSelect( () => ( { isOpen: fakeIsOpenSelector } ) ),
	};
} );

jest.mock( '@tanstack/react-router', () => ( {
	useNavigate: () => mockNavigate,
	useParams: () => ( {} ),
} ) );

jest.mock( '../../../src/hooks/useWorkspaceHomePath', () => ( {
	useWorkspaceHomePath: () => ( {
		homePath: 'page/home-1',
		isResolvingHomePath: false,
	} ),
} ) );

jest.mock( '../../../src/hooks/useRecents', () => ( {
	useRecents: () => ( { recents: mockRecents } ),
} ) );

jest.mock( '../../../src/hooks/useDocuments', () => ( {
	__esModule: true,
	default: ( args ) => mockUseDocuments( args ),
} ) );

const mockMenu = {
	search: '',
	setSearch: () => {},
	isDocumentSearchPending: false,
	descriptions: new Map(),
	selectedValue: undefined,
	onSelectedValueChange: () => {},
	previewPane: null,
};

// Mock the preview so these tests only track which document it receives.
// Document actions are covered end to end in palette-actions.spec.js.
jest.mock( '../../../src/components/DocumentPaletteCommands', () => ( {
	__esModule: true,
	default: () => null,
} ) );

jest.mock( '../../../src/components/CollectionPaletteCommands', () => ( {
	__esModule: true,
	default: () => null,
} ) );

jest.mock( '../../../src/components/PlacePaletteCommands', () => ( {
	__esModule: true,
	default: () => null,
} ) );

jest.mock( '../../../src/components/AppPaletteCommands', () => ( {
	__esModule: true,
	default: () => null,
} ) );

jest.mock( '../../../src/components/CommandPalettePreview', () => ( {
	__esModule: true,
	default: ( { doc, documents } ) => (
		<div
			data-testid="preview"
			data-documents={ ( documents ?? [] )
				.map( ( entry ) => entry.id )
				.join( ',' ) }
		>
			{ doc?.id ?? '' }
		</div>
	),
} ) );

jest.mock( '../../../src/components/CortextCommandMenu', () => {
	const { createContext, useContext } = require( '@wordpress/element' );
	const CommandDescriptionContext = createContext( new Map() );
	const MockCortextCommandMenu = ( props ) => {
		mockMenu.search = props.search;
		mockMenu.setSearch = props.setSearch;
		mockMenu.isDocumentSearchPending = props.isDocumentSearchPending;
		mockMenu.descriptions = useContext( CommandDescriptionContext );
		mockMenu.selectedValue = props.selectedValue;
		mockMenu.onSelectedValueChange = props.onSelectedValueChange;
		mockMenu.previewPane = props.previewPane;
		return props.previewPane ?? null;
	};
	return {
		__esModule: true,
		default: MockCortextCommandMenu,
		CommandDescriptionContext,
	};
} );

jest.mock( '../../../src/components/DocumentIcon', () => () => null );
jest.mock( '../../../src/components/DocumentVisibilityHost', () => ( {
	openDocumentVisibility: jest.fn(),
} ) );

import CommandPalette from '../../../src/components/CommandPalette';

beforeEach( () => {
	jest.useFakeTimers();
	mockUseCommand.mockReset();
	mockCreateRegistry.mockClear();
	mockOpen.mockReset();
	mockNavigate.mockReset();
	mockUseDocuments.mockReset();
	mockUseDocuments.mockReturnValue( {
		documents: [],
		total: 0,
		isLoading: false,
		hasResolved: true,
		error: null,
		refresh: jest.fn(),
	} );
	mockRecents = [];
	mockIsPaletteOpen = false;
	mockMenu.descriptions = new Map();
	mockMenu.previewPane = null;
} );

function previewDocId() {
	const pane = screen.queryByTestId( 'preview' );
	return pane?.textContent ? Number( pane.textContent ) : null;
}

afterEach( () => {
	jest.useRealTimers();
} );

describe( 'CommandPalette recents', () => {
	it( 'registers a command for each recent item', () => {
		mockRecents = [
			{
				id: 7,
				title: 'Notes',
				path: 'notes-7',
			},
			{
				id: 12,
				title: 'Ada Lovelace',
				path: 'people-9',
				collection: { title: 'People' },
			},
		];

		render( <CommandPalette canvasRef={ { current: null } } /> );

		expect( mockCreateRegistry ).toHaveBeenCalledWith(
			{},
			mockParentRegistry
		);

		const commands = mockUseCommand.mock.calls.map(
			( [ command ] ) => command
		);
		expect( commands ).toEqual(
			expect.arrayContaining( [
				expect.objectContaining( {
					name: 'cortext/recent/7',
					label: 'Notes',
					searchLabel: 'Open recent: Notes',
				} ),
				expect.objectContaining( {
					name: 'cortext/recent/12',
					label: 'Ada Lovelace in People',
					searchLabel: 'Open recent: Ada Lovelace in People',
				} ),
			] )
		);
	} );

	it( 'navigates to the recent path when a recent command runs', () => {
		const close = jest.fn();
		const focus = jest.fn();
		mockRecents = [
			{
				id: 9,
				title: 'People',
				path: 'people-9',
			},
		];

		render( <CommandPalette canvasRef={ { current: { focus } } } /> );

		const command = mockUseCommand.mock.calls
			.map( ( [ registered ] ) => registered )
			.find( ( registered ) => registered.name === 'cortext/recent/9' );

		command.callback( { close } );

		expect( mockNavigate ).toHaveBeenCalledWith( {
			to: '/$',
			params: { _splat: 'people-9' },
		} );
		expect( close ).toHaveBeenCalled();
		jest.runOnlyPendingTimers();
		expect( focus ).toHaveBeenCalledWith( { preventScroll: true } );
	} );
} );

describe( 'CommandPalette document search', () => {
	it( 'does not fetch documents while the palette is closed', () => {
		mockIsPaletteOpen = false;
		render( <CommandPalette canvasRef={ { current: null } } /> );

		expect( mockUseDocuments ).not.toHaveBeenCalled();
	} );

	it( 'does not fetch documents when the palette is open but the input is empty', () => {
		mockIsPaletteOpen = true;
		render( <CommandPalette canvasRef={ { current: null } } /> );

		expect( mockUseDocuments ).not.toHaveBeenCalled();
	} );

	it( 'registers document results and opens the selected path', () => {
		const close = jest.fn();
		mockIsPaletteOpen = true;
		mockUseDocuments.mockReturnValue( {
			documents: [
				{
					id: 42,
					title: 'Roadmap',
					path: 'roadmap-42',
					excerpt: 'Quarterly themes for next half.',
				},
				{
					id: 77,
					title: 'Ship the thing',
					path: 'ship-the-thing-77',
					collection: {
						id: 9,
						title: 'Projects',
						path: 'collection/projects-9',
					},
				},
			],
			total: 2,
			isLoading: false,
			hasResolved: true,
			error: null,
			refresh: jest.fn(),
		} );

		render( <CommandPalette canvasRef={ { current: null } } /> );

		act( () => {
			mockMenu.setSearch( 'quarterly' );
		} );
		act( () => {
			jest.advanceTimersByTime( 150 );
		} );

		expect( mockUseDocuments ).toHaveBeenCalledWith(
			expect.objectContaining( { search: 'quarterly', perPage: 10 } )
		);

		const commands = mockUseCommand.mock.calls.map(
			( [ command ] ) => command
		);
		const pageCommand = commands.find(
			( c ) => c.name === 'cortext/document/42'
		);
		const rowCommand = commands.find(
			( c ) => c.name === 'cortext/document/77'
		);

		expect( pageCommand ).toMatchObject( {
			label: 'Roadmap',
		} );
		expect( rowCommand ).toMatchObject( {
			label: 'Ship the thing',
		} );
		expect( mockMenu.descriptions.get( 'cortext/document/42' ) ).toBe(
			'Quarterly themes for next half.'
		);
		expect( mockMenu.descriptions.get( 'cortext/document/77' ) ).toBe(
			'in Projects'
		);

		pageCommand.callback( { close } );
		expect( mockNavigate ).toHaveBeenCalledWith( {
			to: '/$',
			params: { _splat: 'roadmap-42' },
		} );
		expect( close ).toHaveBeenCalled();
	} );

	it( 'keeps the menu pending while document search resolves', () => {
		mockIsPaletteOpen = true;
		mockUseDocuments.mockReturnValue( {
			documents: [],
			total: 0,
			isLoading: true,
			hasResolved: false,
			error: null,
			refresh: jest.fn(),
		} );

		render( <CommandPalette canvasRef={ { current: null } } /> );

		act( () => {
			mockMenu.setSearch( 'pending' );
		} );

		// The menu should stay pending during the debounce so it does not flash
		// "No results".
		expect( mockMenu.isDocumentSearchPending ).toBe( true );

		act( () => {
			jest.advanceTimersByTime( 150 );
		} );

		expect( mockMenu.isDocumentSearchPending ).toBe( true );

		// Resolve the fetch. A new search makes the parent re-render, which lets
		// DocumentResultsRegistration read the mocked hook value again.
		mockUseDocuments.mockReturnValue( {
			documents: [],
			total: 0,
			isLoading: false,
			hasResolved: true,
			error: null,
			refresh: jest.fn(),
		} );
		act( () => {
			mockMenu.setSearch( 'resolved' );
		} );
		act( () => {
			jest.advanceTimersByTime( 150 );
		} );

		expect( mockMenu.isDocumentSearchPending ).toBe( false );
	} );

	it( 'keeps stale documents visible while the next query is in flight', () => {
		mockIsPaletteOpen = true;
		const staleDocs = [
			{
				id: 1,
				title: 'Stale',
				path: 'stale-1',
				excerpt: 'old content',
			},
		];
		mockUseDocuments.mockReturnValue( {
			documents: staleDocs,
			total: 1,
			isLoading: false,
			hasResolved: true,
			error: null,
			refresh: jest.fn(),
		} );

		render( <CommandPalette canvasRef={ { current: null } } /> );

		act( () => {
			mockMenu.setSearch( 'first' );
		} );
		act( () => {
			jest.advanceTimersByTime( 150 );
		} );

		// Sanity check: the resolved doc is registered.
		expect(
			mockUseCommand.mock.calls
				.map( ( [ c ] ) => c )
				.some( ( c ) => c.name === 'cortext/document/1' )
		).toBe( true );

		mockUseCommand.mockClear();

		// New query is in flight: useDocuments keeps the previous documents
		// but flips hasResolved to false. The stale doc stays registered so
		// the user does not see a flicker between keystrokes.
		mockUseDocuments.mockReturnValue( {
			documents: staleDocs,
			total: 1,
			isLoading: true,
			hasResolved: false,
			error: null,
			refresh: jest.fn(),
		} );

		act( () => {
			mockMenu.setSearch( 'second' );
		} );
		act( () => {
			jest.advanceTimersByTime( 150 );
		} );

		expect(
			mockUseCommand.mock.calls
				.map( ( [ c ] ) => c )
				.some( ( c ) => c.name === 'cortext/document/1' )
		).toBe( true );

		// Descriptions stay populated so the second line does not flicker.
		expect(
			mockMenu.descriptions.get( 'cortext/document/1' )
		).toBeTruthy();
	} );

	it( 'anchors the selection to the first document on first arrival, leaves later fetches alone, and clears on empty input', () => {
		mockIsPaletteOpen = true;
		mockUseDocuments.mockReturnValue( {
			documents: [
				{ id: 42, title: 'Alice', path: 'alice-42' },
				{ id: 77, title: 'Bob', path: 'bob-77' },
			],
			total: 2,
			isLoading: false,
			hasResolved: true,
			error: null,
			refresh: jest.fn(),
		} );

		render( <CommandPalette canvasRef={ { current: null } } /> );

		act( () => {
			mockMenu.setSearch( 'ali' );
		} );
		act( () => {
			jest.advanceTimersByTime( 150 );
		} );

		expect( mockMenu.selectedValue ).toBe( 'document-cortext/document/42' );

		// User (or cmdk) moves the selection. The next refinement must not
		// jump back to the new first doc; cmdk owns the value from here.
		act( () => {
			mockMenu.onSelectedValueChange( 'document-cortext/document/77' );
		} );
		mockUseDocuments.mockReturnValue( {
			documents: [
				{ id: 99, title: 'Alicia', path: 'alicia-99' },
				{ id: 42, title: 'Alice', path: 'alice-42' },
				{ id: 77, title: 'Bob', path: 'bob-77' },
			],
			total: 3,
			isLoading: false,
			hasResolved: true,
			error: null,
			refresh: jest.fn(),
		} );
		act( () => {
			mockMenu.setSearch( 'alic' );
		} );
		act( () => {
			jest.advanceTimersByTime( 150 );
		} );
		expect( mockMenu.selectedValue ).toBe( 'document-cortext/document/77' );

		// Clearing the input drops the anchor so cmdk picks fresh next time.
		act( () => {
			mockMenu.setSearch( '' );
		} );
		expect( mockMenu.selectedValue ).toBeUndefined();
	} );

	it( 'moves the selection to the new first document when the previous pick is no longer in the results', () => {
		mockIsPaletteOpen = true;
		mockUseDocuments.mockReturnValue( {
			documents: [
				{ id: 42, title: 'Alice', path: 'alice-42' },
				{ id: 77, title: 'Bob', path: 'bob-77' },
			],
			total: 2,
			isLoading: false,
			hasResolved: true,
			error: null,
			refresh: jest.fn(),
		} );

		render( <CommandPalette canvasRef={ { current: null } } /> );

		act( () => {
			mockMenu.setSearch( 'ali' );
		} );
		act( () => {
			jest.advanceTimersByTime( 150 );
		} );

		// User arrows to the second doc.
		act( () => {
			mockMenu.onSelectedValueChange( 'document-cortext/document/77' );
		} );
		expect( mockMenu.selectedValue ).toBe( 'document-cortext/document/77' );

		// Refinement returns a set that no longer contains 77. The
		// selection has to jump to the new first doc so cmdk does not show
		// a frame with nothing highlighted.
		mockUseDocuments.mockReturnValue( {
			documents: [
				{ id: 99, title: 'Alicia', path: 'alicia-99' },
				{ id: 42, title: 'Alice', path: 'alice-42' },
			],
			total: 2,
			isLoading: false,
			hasResolved: true,
			error: null,
			refresh: jest.fn(),
		} );
		act( () => {
			mockMenu.setSearch( 'alic' );
		} );
		act( () => {
			jest.advanceTimersByTime( 150 );
		} );

		expect( mockMenu.selectedValue ).toBe( 'document-cortext/document/99' );
	} );

	it( 'moves the selection from a loosely matching action to the first document', () => {
		mockIsPaletteOpen = true;
		mockUseDocuments.mockReturnValue( {
			documents: [ { id: 42, title: 'Alice', path: 'alice-42' } ],
			total: 1,
			isLoading: false,
			hasResolved: true,
			error: null,
			refresh: jest.fn(),
		} );

		render( <CommandPalette canvasRef={ { current: null } } /> );

		act( () => {
			mockMenu.setSearch( 'ome' );
			mockMenu.onSelectedValueChange( 'Go to home' );
		} );
		act( () => {
			jest.advanceTimersByTime( 150 );
		} );

		expect( mockMenu.selectedValue ).toBe( 'document-cortext/document/42' );
	} );

	it( 'keeps the selection on an action the search names', () => {
		mockIsPaletteOpen = true;
		mockUseDocuments.mockReturnValue( {
			documents: [ { id: 42, title: 'Tour notes', path: 'tour-42' } ],
			total: 1,
			isLoading: false,
			hasResolved: true,
			error: null,
			refresh: jest.fn(),
		} );

		render( <CommandPalette canvasRef={ { current: null } } /> );

		act( () => {
			mockMenu.setSearch( 'tour' );
			mockMenu.onSelectedValueChange( 'Take the tour' );
		} );
		act( () => {
			jest.advanceTimersByTime( 150 );
		} );

		expect( mockMenu.selectedValue ).toBe( 'Take the tour' );
	} );

	it( 'clears the input and the controlled selection when the palette closes', () => {
		mockIsPaletteOpen = true;
		mockUseDocuments.mockReturnValue( {
			documents: [ { id: 1, title: 'Foo', path: 'foo-1' } ],
			total: 1,
			isLoading: false,
			hasResolved: true,
			error: null,
			refresh: jest.fn(),
		} );

		const { rerender } = render(
			<CommandPalette canvasRef={ { current: null } } />
		);

		act( () => {
			mockMenu.setSearch( 'foo' );
		} );
		act( () => {
			jest.advanceTimersByTime( 150 );
		} );
		expect( mockMenu.search ).toBe( 'foo' );
		expect( mockMenu.selectedValue ).toBe( 'document-cortext/document/1' );

		// Simulate the palette closing after the user picked a result.
		// `close()` from the command callback bypasses `closeAndReset`, so
		// without the new cleanup the next open would start with the old
		// search prepopulated.
		mockIsPaletteOpen = false;
		rerender( <CommandPalette canvasRef={ { current: null } } /> );

		expect( mockMenu.search ).toBe( '' );
		expect( mockMenu.selectedValue ).toBeUndefined();
	} );

	it( 'drops stale documents when the next query fails', () => {
		mockIsPaletteOpen = true;
		const staleDocs = [
			{
				id: 1,
				title: 'Stale',
				path: 'stale-1',
				excerpt: 'old content',
			},
		];
		mockUseDocuments.mockReturnValue( {
			documents: staleDocs,
			total: 1,
			isLoading: false,
			hasResolved: true,
			error: null,
			refresh: jest.fn(),
		} );

		render( <CommandPalette canvasRef={ { current: null } } /> );

		act( () => {
			mockMenu.setSearch( 'first' );
		} );
		act( () => {
			jest.advanceTimersByTime( 150 );
		} );

		mockUseCommand.mockClear();

		// Failed fetch: useDocuments resolves with hasResolved=true,
		// keeps the previous documents, and exposes the error. The
		// palette must hide the stale list so the user does not navigate
		// to a document that no longer matches their query.
		mockUseDocuments.mockReturnValue( {
			documents: staleDocs,
			total: 1,
			isLoading: false,
			hasResolved: true,
			error: new Error( 'network' ),
			refresh: jest.fn(),
		} );

		act( () => {
			mockMenu.setSearch( 'second' );
		} );
		act( () => {
			jest.advanceTimersByTime( 150 );
		} );

		expect(
			mockUseCommand.mock.calls
				.map( ( [ c ] ) => c )
				.some( ( c ) => c.name === 'cortext/document/1' )
		).toBe( false );
	} );
} );

describe( 'CommandPalette preview pane', () => {
	const results = [
		{ id: 42, title: 'Alice', path: 'alice-42' },
		{ id: 77, title: 'Bob', path: 'bob-77' },
	];

	function resolveWith( documents, error = null ) {
		mockUseDocuments.mockReturnValue( {
			documents,
			total: documents.length,
			isLoading: false,
			hasResolved: true,
			error,
			refresh: jest.fn(),
		} );
	}

	it( 'updates the preview when the selected result changes', () => {
		mockIsPaletteOpen = true;
		resolveWith( results );

		render( <CommandPalette canvasRef={ { current: null } } /> );

		// With no search and no recents, there is nothing to preview.
		expect( previewDocId() ).toBeNull();

		act( () => {
			mockMenu.setSearch( 'ali' );
		} );
		act( () => {
			jest.advanceTimersByTime( 150 );
		} );

		expect( previewDocId() ).toBe( 42 );

		act( () => {
			mockMenu.onSelectedValueChange( 'document-cortext/document/77' );
		} );

		expect( previewDocId() ).toBe( 77 );

		act( () => {
			mockMenu.setSearch( '' );
		} );

		expect( previewDocId() ).toBeNull();
	} );

	it( 'previews the highlighted recent while the input is empty', () => {
		mockIsPaletteOpen = true;
		mockRecents = [
			{ id: 7, title: 'Notes', path: 'notes-7' },
			{ id: 12, title: 'People', path: 'people-12' },
		];

		render( <CommandPalette canvasRef={ { current: null } } /> );

		// Simulate cmdk highlighting the first item.
		act( () => {
			mockMenu.onSelectedValueChange( 'recent-cortext/recent/7' );
		} );

		expect( previewDocId() ).toBe( 7 );

		// A command clears the document preview but keeps the pane mounted.
		act( () => {
			mockMenu.onSelectedValueChange( 'Go to home' );
		} );

		expect( previewDocId() ).toBeNull();
		expect( mockMenu.previewPane ).not.toBeNull();
	} );

	it( 'previews the first recent again after closing and reopening', () => {
		mockIsPaletteOpen = true;
		mockRecents = [
			{ id: 7, title: 'Notes', path: 'notes-7' },
			{ id: 12, title: 'People', path: 'people-12' },
		];
		const canvasRef = { current: null };

		const { rerender } = render(
			<CommandPalette canvasRef={ canvasRef } />
		);

		expect( previewDocId() ).toBe( 7 );

		// Closing with an empty input changes neither the search nor the
		// recents.
		mockIsPaletteOpen = false;
		rerender( <CommandPalette canvasRef={ canvasRef } /> );

		expect( mockMenu.selectedValue ).toBeUndefined();

		mockIsPaletteOpen = true;
		rerender( <CommandPalette canvasRef={ canvasRef } /> );

		expect( mockMenu.selectedValue ).toBe( 'recent-cortext/recent/7' );
		expect( previewDocId() ).toBe( 7 );
	} );

	it( 'keeps the highlight when recents change while the palette is open', () => {
		mockIsPaletteOpen = true;
		const notes = { id: 7, title: 'Notes', path: 'notes-7' };
		const people = { id: 12, title: 'People', path: 'people-12' };
		const roadmap = { id: 30, title: 'Roadmap', path: 'roadmap-30' };
		mockRecents = [ notes, people ];
		const canvasRef = { current: null };

		const { rerender } = render(
			<CommandPalette canvasRef={ canvasRef } />
		);

		act( () => {
			mockMenu.onSelectedValueChange( 'recent-cortext/recent/12' );
		} );

		// A recents refresh reorders the list but keeps the highlighted one.
		mockRecents = [ roadmap, notes, people ];
		rerender( <CommandPalette canvasRef={ canvasRef } /> );

		expect( mockMenu.selectedValue ).toBe( 'recent-cortext/recent/12' );
		expect( previewDocId() ).toBe( 12 );

		// A highlighted command survives a refresh too.
		act( () => {
			mockMenu.onSelectedValueChange( 'Go to home' );
		} );
		mockRecents = [ notes, roadmap ];
		rerender( <CommandPalette canvasRef={ canvasRef } /> );

		expect( mockMenu.selectedValue ).toBe( 'Go to home' );

		// A highlighted recent that drops out of the list falls back to the
		// first one.
		act( () => {
			mockMenu.onSelectedValueChange( 'recent-cortext/recent/30' );
		} );
		mockRecents = [ people, notes ];
		rerender( <CommandPalette canvasRef={ canvasRef } /> );

		expect( mockMenu.selectedValue ).toBe( 'recent-cortext/recent/12' );
	} );

	it( 'hands the listed documents to the preview for prefetching', () => {
		mockIsPaletteOpen = true;
		mockRecents = [
			{ id: 7, title: 'Notes', path: 'notes-7' },
			{ id: 12, title: 'People', path: 'people-12' },
		];
		resolveWith( results );

		render( <CommandPalette canvasRef={ { current: null } } /> );

		const listed = () =>
			screen.getByTestId( 'preview' ).getAttribute( 'data-documents' );
		expect( listed() ).toBe( '7,12' );

		act( () => {
			mockMenu.setSearch( 'ali' );
		} );
		act( () => {
			jest.advanceTimersByTime( 150 );
		} );

		expect( listed() ).toBe( '42,77' );
	} );

	it( 'waits for search results before showing a preview', () => {
		mockIsPaletteOpen = true;
		mockUseDocuments.mockReturnValue( {
			documents: [],
			total: 0,
			isLoading: true,
			hasResolved: false,
			error: null,
			refresh: jest.fn(),
		} );

		render( <CommandPalette canvasRef={ { current: null } } /> );

		act( () => {
			mockMenu.setSearch( 'ali' );
		} );
		act( () => {
			jest.advanceTimersByTime( 150 );
		} );

		expect( previewDocId() ).toBeNull();
	} );

	it( 'clears the preview when the next query fails', () => {
		mockIsPaletteOpen = true;
		resolveWith( results );

		render( <CommandPalette canvasRef={ { current: null } } /> );

		act( () => {
			mockMenu.setSearch( 'first' );
		} );
		act( () => {
			jest.advanceTimersByTime( 150 );
		} );
		expect( previewDocId() ).toBe( 42 );

		// A failed query clears the stale results and their preview.
		resolveWith( results, new Error( 'network' ) );

		act( () => {
			mockMenu.setSearch( 'second' );
		} );
		act( () => {
			jest.advanceTimersByTime( 150 );
		} );

		expect( previewDocId() ).toBeNull();
	} );
} );
