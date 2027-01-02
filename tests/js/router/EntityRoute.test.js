import { act, render, screen, waitFor } from '@testing-library/react';

import EntityRoute from '../../../src/router/EntityRoute';
import TemplatesPane from '../../../src/components/TemplatesPane';

let mockSplat = '';
let mockSearch = {};
let mockResolution = null;
let mockTemplateRecord = { record: null, hasResolved: false };
let mockDocumentRecord = null;
// Hooks hand back stable values, as the real ones do, so effects keyed on
// them don't re-run on every render.
const mockNavigate = jest.fn();
const mockPages = { records: [], isResolving: false, hasResolved: true };
const mockAllPages = { records: [], isResolving: false, hasResolved: true };
const mockNotAsked = { records: null, isResolving: false, hasResolved: false };
// Which lists were asked for, by what they hold.
const mockListsAsked = new Set();
function mockUseEntityRecords( _kind, _name, query, options ) {
	if ( options?.enabled === false ) {
		return mockNotAsked;
	}
	if ( query.cortext_ancestors_of ) {
		mockListsAsked.add( `ancestors of ${ query.cortext_ancestors_of }` );
		return mockNotAsked;
	}
	mockListsAsked.add( query.per_page === 1 ? 'first page' : 'all pages' );
	return query.per_page === 1 ? mockPages : mockAllPages;
}
const mockCoreDispatch = { invalidateResolution: jest.fn() };
const mockRecents = { touchRecent: jest.fn() };
const mockHome = { home: null, isResolving: false };
const mockCollectionFields = { isResolving: false };
const mockSurfaceFocus = { request: null, consume: jest.fn() };

jest.mock( '@tanstack/react-router', () => ( {
	useParams: () => ( { _splat: mockSplat } ),
	useNavigate: () => mockNavigate,
	useSearch: () => mockSearch,
} ) );

jest.mock( '@wordpress/core-data', () => ( {
	store: 'core',
	useEntityRecords: ( ...args ) => mockUseEntityRecords( ...args ),
	useEntityRecord: ( _kind, _name, id ) =>
		id ? mockTemplateRecord : { record: null, hasResolved: false },
} ) );

jest.mock( '@wordpress/data', () => ( {
	useDispatch: () => mockCoreDispatch,
	useSelect: ( mapSelect ) =>
		mapSelect( () => ( {
			getEntityRecord: ( _kind, _name, id ) =>
				mockDocumentRecord?.id === id ? mockDocumentRecord : undefined,
		} ) ),
} ) );

jest.mock( '../../../src/router/useResolveEntity', () => ( {
	...jest.requireActual( '../../../src/router/useResolveEntity' ),
	useResolveDocument: () => mockResolution,
} ) );

const mockCanvasProps = jest.fn();
jest.mock( '../../../src/components/Canvas', () => ( {
	__esModule: true,
	default: function MockCanvas( props ) {
		const { postId, postType, onDisplayedPost } = props;
		mockCanvasProps( props );
		const { useEffect } = jest.requireActual( '@wordpress/element' );
		useEffect( () => {
			onDisplayedPost( postId, postType );
		}, [ postId, postType, onDisplayedPost ] );
		return (
			<div data-testid="canvas" data-post-type={ postType }>
				{ postId }
			</div>
		);
	},
} ) );

jest.mock( '../../../src/hooks/useRecents', () => ( {
	useRecents: () => mockRecents,
} ) );

jest.mock( '../../../src/hooks/useWorkspaceHome', () => ( {
	useWorkspaceHome: () => mockHome,
} ) );

jest.mock( '../../../src/hooks/useCollectionFields', () => ( {
	__esModule: true,
	default: () => mockCollectionFields,
} ) );

jest.mock( '../../../src/components/SurfaceFocusContext', () => ( {
	useSurfaceFocusIntent: () => mockSurfaceFocus,
} ) );

jest.mock( '../../../src/settings', () => ( {
	isPublicWebAffordancesEnabled: () => false,
} ) );

jest.mock( '../../../src/components/EditableCell', () => ( {
	RowMutationContext: jest
		.requireActual( '@wordpress/element' )
		.createContext( null ),
} ) );
jest.mock( '../../../src/components/Skeleton', () => ( {
	CanvasProgressBar: () => null,
} ) );
jest.mock( '../../../src/components/CanvasSkeleton', () => () => null );
jest.mock( '../../../src/components/PublishedDocumentsPane', () => () => null );
jest.mock( '../../../src/components/TraitsPane', () => () => null );
jest.mock( '../../../src/components/TemplatesPane', () =>
	jest.fn( () => null )
);
const mockTopBar = jest.fn( () => null );
jest.mock(
	'../../../src/components/WorkspaceTopBar',
	() =>
		( ...args ) =>
			mockTopBar( ...args )
);
jest.mock( '../../../src/components/CortextSnackbars', () => () => null );
jest.mock( '../../../src/components/AiToolsPane', () => () => null );
jest.mock( '../../../src/components/ExperimentsPane', () => () => null );
jest.mock( '../../../src/components/MapsPane', () => () => null );
jest.mock( '../../../src/components/UsageStatsPane', () => () => null );
jest.mock( '../../../src/components/ImportPane', () => () => null );
const mockLifecycleView = jest.fn( () => null );
jest.mock(
	'../../../src/components/lifecycle/LifecycleView',
	() =>
		( ...args ) =>
			mockLifecycleView( ...args )
);
jest.mock( '../../../src/components/lifecycle/lifecycleStates', () => ( {
	TRASH: { name: 'trash' },
	ARCHIVED: { name: 'archived' },
} ) );

// Whether the last render of a lifecycle pane asked it to load.
function lastLifecycleViewActive( name ) {
	const calls = mockLifecycleView.mock.calls.filter(
		( [ props ] ) => props.state.name === name
	);
	return calls[ calls.length - 1 ][ 0 ].isActive;
}
const mockEmptyStateProps = jest.fn();
jest.mock( '../../../src/router/EmptyState', () => ( props ) => {
	mockEmptyStateProps( props );
	return null;
} );
jest.mock( '../../../src/components/DocumentVisibilityHost', () => () => null );

const resolved = ( id ) => ( {
	entity: { id },
	traitIds: [],
	isResolving: false,
	notFound: false,
	id,
} );

describe( 'EntityRoute', () => {
	let heldTransitions;
	let holdTransitions;

	beforeEach( () => {
		mockSplat = '';
		mockPages.hasResolved = true;
		mockPages.records = [];
		mockAllPages.records = [];
		mockListsAsked.clear();
		mockHome.home = null;
		mockNavigate.mockClear();
		mockSearch = {};
		mockTemplateRecord = { record: null, hasResolved: false };
		mockDocumentRecord = null;
		mockCanvasProps.mockClear();
		mockRecents.touchRecent.mockClear();
		mockTopBar.mockClear();
		mockResolution = {
			entity: null,
			traitIds: [],
			isResolving: false,
			notFound: false,
			id: null,
		};
		heldTransitions = [];
		holdTransitions = true;
		// The browser runs the update callback once it has captured a frame,
		// which a slow or occluded window can put off for a long time.
		document.startViewTransition = ( callback ) => {
			if ( holdTransitions ) {
				heldTransitions.push( callback );
			} else {
				Promise.resolve().then( callback );
			}
			return {
				ready: Promise.resolve(),
				finished: Promise.resolve(),
				updateCallbackDone: Promise.resolve(),
			};
		};
	} );

	afterEach( () => {
		delete document.startViewTransition;
	} );

	it( 'says nothing about the workspace before the documents list has loaded', () => {
		mockPages.hasResolved = false;
		const { rerender } = render( <EntityRoute /> );
		expect( mockEmptyStateProps ).toHaveBeenLastCalledWith( {
			isActive: true,
			isWorkspaceEmpty: false,
			isFindingHome: true,
		} );

		mockPages.hasResolved = true;
		rerender( <EntityRoute /> );
		expect( mockEmptyStateProps ).toHaveBeenLastCalledWith( {
			isActive: true,
			isWorkspaceEmpty: true,
			isFindingHome: false,
		} );
	} );

	it( 'goes to the first document without loading the rest', async () => {
		mockPages.records = [ { id: 7, slug: 'welcome', parent: 0 } ];
		render( <EntityRoute /> );

		expect( mockNavigate ).toHaveBeenCalledWith( {
			to: '/$',
			params: { _splat: 'welcome-7' },
			replace: true,
		} );
		expect( mockListsAsked ).toEqual( new Set( [ 'first page' ] ) );
	} );

	it( 'goes from Trash to the first document without showing the empty pane', () => {
		mockPages.records = [ { id: 7, slug: 'welcome', parent: 0 } ];
		mockSplat = 'trash';
		const { rerender } = render( <EntityRoute /> );

		mockSplat = '';
		rerender( <EntityRoute /> );

		expect( mockNavigate ).toHaveBeenCalledWith( {
			to: '/$',
			params: { _splat: 'welcome-7' },
			replace: true,
		} );
		expect( heldTransitions ).toHaveLength( 0 );
	} );

	it( "looks through every document when the first one can't be read", async () => {
		mockAllPages.records = [ { id: 9, slug: 'mine', parent: 4 } ];
		render( <EntityRoute /> );

		expect( mockNavigate ).toHaveBeenCalledWith( {
			to: '/$',
			params: { _splat: 'mine-9' },
			replace: true,
		} );
	} );

	it( 'keeps the empty pane blank while it moves to that document', () => {
		mockAllPages.records = [ { id: 9, slug: 'mine', parent: 4 } ];
		const { rerender } = render( <EntityRoute /> );

		// The address changes first; the pane waits for its transition.
		mockSplat = 'mine-9';
		rerender( <EntityRoute /> );

		expect( heldTransitions ).toHaveLength( 1 );
		expect( mockEmptyStateProps ).toHaveBeenLastCalledWith( {
			isActive: true,
			isWorkspaceEmpty: false,
			isFindingHome: true,
		} );

		act( () => heldTransitions.forEach( ( callback ) => callback() ) );
		expect( mockEmptyStateProps ).toHaveBeenLastCalledWith(
			expect.objectContaining( { isActive: false } )
		);
	} );

	it( 'asks only for the ancestors of the document it opens', () => {
		mockSplat = 'notes-12';
		render( <EntityRoute /> );

		expect( mockListsAsked ).toEqual(
			new Set( [ 'first page', 'ancestors of 12' ] )
		);
	} );

	it( 'opens a template in the canvas at its own address, out of Recents', async () => {
		const lastTopBarProps = () => mockTopBar.mock.calls.at( -1 )[ 0 ];
		mockSplat = 'templates/318';
		mockTemplateRecord = {
			record: { id: 318, type: 'crtxt_template' },
			hasResolved: true,
		};
		holdTransitions = false;
		render( <EntityRoute /> );

		const canvas = await screen.findByTestId( 'canvas' );
		expect( canvas ).toHaveTextContent( '318' );
		expect( canvas ).toHaveAttribute( 'data-post-type', 'crtxt_template' );
		await waitFor( () =>
			expect( lastTopBarProps() ).toEqual(
				expect.objectContaining( {
					paintedDocumentId: 318,
					paintedPostType: 'crtxt_template',
				} )
			)
		);
		expect( mockRecents.touchRecent ).not.toHaveBeenCalled();
	} );

	it( "says a template that doesn't exist isn't there", async () => {
		mockSplat = 'templates/999';
		mockTemplateRecord = { record: null, hasResolved: true };
		holdTransitions = false;
		render( <EntityRoute /> );

		await waitFor( () =>
			expect(
				screen.getByText( "That document doesn't exist." )
			).toBeVisible()
		);
		expect( screen.queryByTestId( 'canvas' ) ).toBeNull();
	} );

	it( "stops the progress bar once it says a document isn't there", async () => {
		const progress = () =>
			document.querySelector( '.cortext-workspace__progress' );
		mockSplat = 'gone-41';
		mockResolution = { ...mockResolution, isResolving: true, id: 41 };
		holdTransitions = false;
		const { rerender } = render( <EntityRoute /> );
		await waitFor( () => expect( progress() ).toBeInTheDocument() );

		mockResolution = {
			...mockResolution,
			isResolving: false,
			notFound: true,
		};
		rerender( <EntityRoute /> );
		await waitFor( () => expect( progress() ).toBeNull() );
		expect(
			screen.getByText( "That document doesn't exist." )
		).toBeVisible();

		// The next document shows it again while it loads.
		mockSplat = 'trips-42';
		mockResolution = {
			...mockResolution,
			isResolving: true,
			notFound: false,
			id: 42,
		};
		rerender( <EntityRoute /> );
		await waitFor( () => expect( progress() ).toBeInTheDocument() );
	} );

	it( "shows a collection's templates list, with Templates in the breadcrumb", async () => {
		const lastTopBarProps = () => mockTopBar.mock.calls.at( -1 )[ 0 ];
		mockSplat = 'tasks-210/templates';
		holdTransitions = false;
		render( <EntityRoute /> );

		await waitFor( () =>
			expect( TemplatesPane.mock.calls.at( -1 )[ 0 ] ).toEqual( {
				isActive: true,
				collectionId: 210,
			} )
		);
		expect( lastTopBarProps().templatesList ).toEqual( {
			collectionId: 210,
		} );
	} );

	it( 'opens a document that resolves before the loading pane transition runs', async () => {
		const { rerender } = render( <EntityRoute /> );

		// The home redirect lands on a document whose record is already in hand,
		// so the resolution reaches the route while the switch to the loading
		// pane still waits on its view transition.
		mockSplat = 'welcome-to-cortext-284';
		mockResolution = resolved( 284 );
		rerender( <EntityRoute /> );
		expect( heldTransitions ).toHaveLength( 1 );

		holdTransitions = false;
		act( () => heldTransitions.forEach( ( callback ) => callback() ) );

		expect( await screen.findByTestId( 'canvas' ) ).toHaveTextContent(
			'284'
		);
		expect(
			document.querySelector(
				'.cortext-workspace__pane[data-active="true"] [data-testid="canvas"]'
			)
		).not.toBeNull();
	} );

	it( 'keeps the collection a painted row was opened from while the next document loads', async () => {
		const lastTopBarProps = () =>
			mockTopBar.mock.calls[ mockTopBar.mock.calls.length - 1 ][ 0 ];
		const { rerender } = render( <EntityRoute /> );

		mockSplat = 'ada-100';
		mockSearch = { collection: 2, collectionRow: 100 };
		mockResolution = { ...resolved( 100 ), traitIds: [ 1, 2 ] };
		holdTransitions = false;
		rerender( <EntityRoute /> );
		await screen.findByTestId( 'canvas' );
		await waitFor( () =>
			expect( lastTopBarProps().paintedDocumentId ).toBe( 100 )
		);
		expect( lastTopBarProps().paintedOpenedFromCollectionId ).toBe( 2 );

		// Leaving drops the hint from the URL at once, while the resolver
		// still hands back the previous row for a render.
		holdTransitions = true;
		mockSplat = 'notes-200';
		mockSearch = {};
		rerender( <EntityRoute /> );
		mockResolution = {
			entity: null,
			traitIds: [],
			isResolving: true,
			notFound: false,
			id: 200,
		};
		rerender( <EntityRoute /> );

		expect( lastTopBarProps().paintedDocumentId ).toBe( 100 );
		expect( lastTopBarProps().paintedOpenedFromCollectionId ).toBe( 2 );
	} );

	it( "gives a full-page row the editor record's formula values, not the resolver's", async () => {
		const lastRow = () => mockCanvasProps.mock.calls.at( -1 )[ 0 ].row;
		mockSplat = 'weekly-sync-251';
		mockSearch = { collection: 2, collectionRow: 251 };
		mockResolution = {
			...resolved( 251 ),
			entity: {
				id: 251,
				cortext_hydrated_meta: { 'field-8': 'Tue, Jun 9th' },
			},
			traitIds: [ 2 ],
		};
		holdTransitions = false;
		const { rerender } = render( <EntityRoute /> );
		await screen.findByTestId( 'canvas' );
		expect( lastRow().cortext_hydrated_meta ).toEqual( {
			'field-8': 'Tue, Jun 9th',
		} );

		// Saving a property updates the editor's record with the values the
		// server computed; the resolver's copy stays as it was read.
		mockDocumentRecord = {
			id: 251,
			cortext_hydrated_meta: { 'field-8': 'Thu, Jun 11th' },
		};
		rerender( <EntityRoute /> );

		await waitFor( () =>
			expect( lastRow().cortext_hydrated_meta ).toEqual( {
				'field-8': 'Thu, Jun 11th',
			} )
		);
		expect( lastRow().id ).toBe( 251 );
	} );

	it( "keeps a revisited row's fresh formula values over the editor's cached record", async () => {
		const lastRow = () => mockCanvasProps.mock.calls.at( -1 )[ 0 ].row;
		// The record was cached on an earlier visit; something else changed
		// the row's computed values since.
		mockDocumentRecord = {
			id: 251,
			cortext_hydrated_meta: { 'field-8': 'Tue, Jun 9th' },
		};
		mockSplat = 'weekly-sync-251';
		mockSearch = { collection: 2, collectionRow: 251 };
		mockResolution = {
			...resolved( 251 ),
			entity: {
				id: 251,
				cortext_hydrated_meta: { 'field-8': 'Fri, Jun 12th' },
			},
			traitIds: [ 2 ],
		};
		holdTransitions = false;
		const { rerender } = render( <EntityRoute /> );
		await screen.findByTestId( 'canvas' );
		rerender( <EntityRoute /> );

		expect( lastRow().cortext_hydrated_meta ).toEqual( {
			'field-8': 'Fri, Jun 12th',
		} );
	} );

	it( 'keeps formula values saved on an earlier visit when going back to a row', async () => {
		const lastRow = () => mockCanvasProps.mock.calls.at( -1 )[ 0 ].row;
		const read = {
			...resolved( 251 ),
			entity: {
				id: 251,
				cortext_hydrated_meta: { 'field-8': 'Tue, Jun 9th' },
			},
			traitIds: [ 2 ],
		};
		mockSplat = 'weekly-sync-251';
		mockSearch = { collection: 2, collectionRow: 251 };
		mockResolution = read;
		holdTransitions = false;
		const { rerender } = render( <EntityRoute /> );
		await screen.findByTestId( 'canvas' );
		mockDocumentRecord = {
			id: 251,
			cortext_hydrated_meta: { 'field-8': 'Thu, Jun 11th' },
		};
		rerender( <EntityRoute /> );

		mockSplat = 'trips-300';
		mockSearch = {};
		mockResolution = resolved( 300 );
		rerender( <EntityRoute /> );
		await waitFor( () =>
			expect( screen.getByTestId( 'canvas' ) ).toHaveTextContent( '300' )
		);

		// The resolver starts from what it read on the first visit.
		mockSplat = 'weekly-sync-251';
		mockSearch = { collection: 2, collectionRow: 251 };
		mockResolution = { ...read, isResolving: true };
		rerender( <EntityRoute /> );
		await waitFor( () => expect( lastRow()?.id ).toBe( 251 ) );

		expect( lastRow().cortext_hydrated_meta ).toEqual( {
			'field-8': 'Thu, Jun 11th',
		} );
	} );

	it( 'records a document shown from memory in Recents once it is checked', async () => {
		mockSplat = 'recipes-42';
		const checked = { ...resolved( 42 ), inTree: true };
		mockResolution = { ...checked, isResolving: true };
		holdTransitions = false;
		const { rerender } = render( <EntityRoute /> );
		await screen.findByTestId( 'canvas' );
		expect( mockRecents.touchRecent ).not.toHaveBeenCalled();

		mockResolution = checked;
		rerender( <EntityRoute /> );

		expect( mockRecents.touchRecent ).toHaveBeenCalledTimes( 1 );
		expect( mockRecents.touchRecent ).toHaveBeenCalledWith( { id: 42 } );
	} );

	it( 'stops the Trash pane as soon as the URL leaves Trash', () => {
		mockSplat = 'trash';
		const { rerender } = render( <EntityRoute /> );
		expect( lastLifecycleViewActive( 'trash' ) ).toBe( true );
		expect( lastLifecycleViewActive( 'archived' ) ).toBe( false );

		// Opening a document changes the URL before the Trash pane fades out.
		mockSplat = 'old-draft-722';
		mockResolution = { ...resolved( 722 ), isResolving: true };
		rerender( <EntityRoute /> );

		expect( lastLifecycleViewActive( 'trash' ) ).toBe( false );
	} );

	it( 'shows the Archived pane at `archived`', () => {
		mockSplat = 'archived';
		render( <EntityRoute /> );
		expect( lastLifecycleViewActive( 'archived' ) ).toBe( true );
		expect( lastLifecycleViewActive( 'trash' ) ).toBe( false );
	} );

	it( 'keeps documents opened from Archived out of Recents', async () => {
		mockRecents.touchRecent.mockClear();
		mockSplat = 'archived/722';
		mockResolution = resolved( 722 );
		holdTransitions = false;
		render( <EntityRoute /> );
		expect( await screen.findByTestId( 'canvas' ) ).toHaveTextContent(
			'722'
		);
		expect( mockRecents.touchRecent ).not.toHaveBeenCalled();
	} );

	it( 'opens the item Trash selects while the switch to Trash still waits on its transition', async () => {
		mockSplat = 'welcome-to-cortext-284';
		mockResolution = resolved( 284 );
		holdTransitions = false;
		const { rerender } = render( <EntityRoute /> );
		expect( await screen.findByTestId( 'canvas' ) ).toHaveTextContent(
			'284'
		);

		// Trash opens, and before its pane transition runs the sidebar selects
		// the first item, which opens that document from Trash.
		holdTransitions = true;
		mockSplat = 'trash';
		rerender( <EntityRoute /> );
		mockSplat = 'trash/722';
		mockResolution = resolved( 722 );
		rerender( <EntityRoute /> );

		holdTransitions = false;
		act( () => heldTransitions.forEach( ( callback ) => callback() ) );

		// The held switch to Trash must not win over the newer document: the
		// document pane is the one showing.
		await waitFor( () =>
			expect(
				document.querySelector(
					'.cortext-workspace__pane[data-active="true"] [data-testid="canvas"]'
				)
			).toHaveTextContent( '722' )
		);
	} );
} );
