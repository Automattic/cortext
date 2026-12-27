import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from '@testing-library/react';
import { speak } from '@wordpress/a11y';
import apiFetch from '@wordpress/api-fetch';
import { useDispatch, useSelect } from '@wordpress/data';

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );
jest.mock( '@wordpress/a11y', () => ( { speak: jest.fn() } ) );
jest.mock( '@wordpress/data', () => ( {
	...jest.requireActual( '@wordpress/data' ),
	useDispatch: jest.fn(),
	useSelect: jest.fn(),
} ) );
jest.mock( '@wordpress/editor', () => ( {
	__esModule: true,
	store: { name: 'core/editor' },
} ) );
jest.mock( '@wordpress/core-data', () => ( {
	__esModule: true,
	store: { name: 'core' },
} ) );
jest.mock( '@wordpress/notices', () => ( {
	__esModule: true,
	store: { name: 'core/notices' },
} ) );

const mockNavigate = jest.fn();
jest.mock( '@tanstack/react-router', () => ( {
	__esModule: true,
	useNavigate: () => mockNavigate,
} ) );

const mockCopy = jest.fn();
jest.mock( '../../../src/components/paletteCommandUtils', () => ( {
	__esModule: true,
	useCopyToClipboard: () => mockCopy,
} ) );

let mockPublicWeb = true;
jest.mock( '../../../src/settings', () => ( {
	__esModule: true,
	isPublicWebAffordancesEnabled: () => mockPublicWeb,
} ) );

const mockActions = { publish: jest.fn(), unpublish: jest.fn() };
jest.mock( '../../../src/documents', () => ( {
	__esModule: true,
	DocumentsProvider: ( { children } ) => children,
	useDocumentActions: () => mockActions,
} ) );
jest.mock( '../../../src/documents/actions', () => ( {
	__esModule: true,
	PUBLISH_NOTICE_ID: 'publish',
} ) );
jest.mock( '../../../src/hooks/useCollectionDependentPages', () => ( {
	__esModule: true,
	default: () => ( {
		isLoading: false,
		dependentPages: [ { id: 3, title: 'Shop' } ],
		error: null,
	} ),
} ) );

import ShareButton from '../../../src/components/ShareButton';
import ShareHost, { openShare } from '../../../src/components/ShareHost';
import { notePublicChange } from '../../../src/documents/publicStatus';

const GIFTS = { id: 1, title: 'Gifts', path: 'gifts-1', public: true };
const createErrorNotice = jest.fn();
let record;

beforeEach( () => {
	jest.clearAllMocks();
	mockPublicWeb = true;
	mockActions.publish.mockResolvedValue( {} );
	mockActions.unpublish.mockResolvedValue( {} );
	record = {
		id: 7,
		status: 'private',
		link: 'https://example.test/moka-pot/',
		title: { raw: 'Moka pot' },
		_links: { 'wp:action-publish': [ {} ] },
		cortext_public_places: { in: [], shows: [] },
	};
	useDispatch.mockReturnValue( { createErrorNotice } );
	useSelect.mockImplementation( ( mapSelect ) =>
		mapSelect( () => ( {
			getEntityRecord: () => record,
			getCurrentPostId: () => 7,
			isPostLocked: () => false,
		} ) )
	);
} );

const me = {
	id: 1,
	name: 'Ana Torres',
	isCurrentUser: true,
	seesWorkspace: true,
};
const marta = { id: 2, name: 'Marta Ruiz', seesWorkspace: true };
const jon = { id: 3, name: 'Jon Bakker', seesWorkspace: false };
function mockPeople( people, more = {} ) {
	apiFetch.mockImplementation( ( { path } ) =>
		path.endsWith( '/visibility' )
			? Promise.resolve( {
					total: people.length,
					hasMore: false,
					everyone: true,
					people,
					others: [],
					...more,
			  } )
			: Promise.reject( new Error( path ) )
	);
}

async function open( state ) {
	mockPeople( [ me ] );
	return openWithPeople( state );
}
async function openWithPeople( state ) {
	const view = render( <ShareButton postId={ 7 } /> );
	const button = screen.getByRole( 'button', { name: 'Share' } );
	expect( button ).toHaveTextContent( /^Share$/ );
	expect( button ).toHaveAccessibleDescription( state );
	expect( button.classList.contains( 'is-public' ) ).toBe(
		state.startsWith( 'Public' )
	);
	expect( button ).toHaveAttribute( 'aria-expanded', 'false' );
	await act( async () => fireEvent.click( button ) );
	expect( button ).toHaveAttribute( 'aria-expanded', 'true' );
	return view;
}
const press = ( name ) =>
	act( async () =>
		fireEvent.click( screen.getByRole( 'button', { name } ) )
	);
const panel = () => screen.getByRole( 'dialog', { name: 'Share' } );
const web = () => screen.getByRole( 'group', { name: 'Anyone on the web' } );

describe( 'ShareButton', () => {
	it( 'starts away from Publish, and publishes a private document', async () => {
		await open( 'Private' );
		await waitFor( () => expect( panel() ).toHaveFocus() );
		expect( web() ).toHaveTextContent( "Can't see it" );

		await press( 'Publish' );
		expect( mockActions.publish ).toHaveBeenCalledWith( { id: 7 } );
		await waitFor( () => expect( web() ).toHaveFocus() );
	} );

	it( 'copies, opens and unpublishes a public document', async () => {
		record.status = 'publish';
		await open( 'Public' );
		expect( web() ).toHaveAccessibleDescription(
			'Public. Visitors can open and read it.'
		);

		await press( 'Copy link' );
		expect( mockCopy ).toHaveBeenCalledWith( record.link, 'Link copied.' );
		expect(
			screen.getByRole( 'link', { name: /View page/ } )
		).toHaveAttribute( 'href', record.link );
		await press( 'Unpublish' );
		expect( mockActions.unpublish ).toHaveBeenCalledWith( { id: 7 } );
	} );

	it( 'says a row shows through its public collection, and opens it', async () => {
		record.cortext_public_places.in = [ GIFTS ];
		await open( 'Public through Gifts' );
		expect( web() ).toHaveTextContent(
			'Public through the collection Gifts.'
		);
		expect(
			screen.getByRole( 'button', { name: 'Publish its own page' } )
		).toBeEnabled();

		await press( 'Open Gifts' );
		expect( mockNavigate ).toHaveBeenCalledWith( {
			to: '/$',
			params: { _splat: 'gifts-1' },
		} );
	} );

	it( 'publishes a collection that is public only in other documents', async () => {
		Object.assign( record, {
			status: 'publish',
			cortext_defines_trait: true,
			cortext_published_on_pages: true,
			cortext_public_places: {
				in: [],
				shows: [],
				pages: [ { id: 3, title: 'Shop', path: 'shop-3' } ],
			},
		} );
		await open( 'Public through Shop' );
		expect(
			screen.queryByRole( 'button', { name: 'Copy link' } )
		).toBeNull();
		expect(
			screen.queryByRole( 'button', { name: 'Unpublish' } )
		).toBeNull();
		await press( 'Publish its own page' );
		expect( mockActions.publish ).toHaveBeenCalledWith( {
			id: 7,
			cortext_published_on_pages: true,
		} );
	} );

	it( 'asks in the panel before unpublishing a collection', async () => {
		record.status = 'publish';
		record.cortext_defines_trait = true;
		await open( 'Public' );
		await press( 'Unpublish' );
		expect( mockActions.unpublish ).not.toHaveBeenCalled();
		expect( screen.getAllByRole( 'dialog' ) ).toEqual( [ panel() ] );
		expect( web() ).toHaveTextContent( /show it.*: Shop\./ );
		// Not on the button that took the place of the one pressed.
		expect( web() ).toHaveFocus();

		await press( 'Cancel' );
		expect( web() ).not.toHaveTextContent( 'Shop' );
		await press( 'Unpublish' );
		await press( 'Unpublish' );
		expect( mockActions.unpublish ).toHaveBeenCalledWith( { id: 7 } );
	} );

	it( 'publishes without a title, and says what happens', async () => {
		record.title = { raw: '' };
		record.slug = '';
		await open( 'Private' );
		expect( web() ).toHaveTextContent(
			"It has no title. If you publish it now, its page won't show one and its address will use a number."
		);
		await press( 'Publish' );
		expect( mockActions.publish ).toHaveBeenCalledWith( { id: 7 } );
	} );

	it( 'says an untitled draft shows in its public collection once it has a title', async () => {
		record.status = 'draft';
		record.title = { raw: '' };
		record.cortext_public_places.in = [ GIFTS ];
		await open( 'Private until it has a title' );
		expect( web() ).toHaveTextContent(
			/Once it has a title, visitors see it in Gifts\..*Visitors will see it as “\(untitled\)” in Gifts\./
		);
	} );

	it.each( [
		[
			'locked, without a title',
			{ cortext_frozen: { by: 1 }, title: { raw: '' } },
			"It's locked.",
		],
		[
			'not theirs to publish',
			{ _links: {} },
			"You don't have permission",
		],
		[ 'archived', { status: 'crtxt_archived' }, 'archived documents' ],
		[ 'in Trash', { status: 'trash' }, 'documents in Trash' ],
	] )( 'offers no publishing when it is %s', async ( name, data, text ) => {
		Object.assign( record, data );
		await open( 'Private' );
		expect( web() ).toHaveTextContent( text );
		expect( web() ).not.toHaveTextContent( 'It has no title' );
		expect(
			screen.queryByRole( 'button', { name: 'Publish' } )
		).toBeNull();
		expect( panel() ).toHaveTextContent( 'Only you' );
	} );

	it( 'lists the people, you first, and says who only has their own documents', async () => {
		mockPeople( [ me, marta, jon ] );
		await openWithPeople( 'Private' );
		expect(
			screen
				.getAllByRole( 'listitem' )
				.map( ( item ) => item.textContent )
		).toEqual( [
			'ATAna Torres (You)Can edit',
			'JBJon BakkerCan edit',
			'MRMarta RuizCan edit',
		] );
		expect( panel() ).toHaveTextContent(
			'Everyone except Jon Bakker has access to the whole workspace, not only this document.'
		);
	} );

	it.each( [
		[ [ me, marta ], 'They have access to the whole workspace' ],
		[
			[ { ...me, seesWorkspace: false }, marta ],
			'Everyone else has access to the whole workspace',
		],
	] )( 'says what the people can see (%#)', async ( people, text ) => {
		mockPeople( people );
		await openWithPeople( 'Private' );
		expect( panel() ).toHaveTextContent( text );
		expect( panel() ).not.toHaveTextContent( 'Only you' );
	} );

	it.each( [
		[ { total: 200 }, 'Everyone in this workspace 200 people Can edit' ],
		[
			{ total: 199, everyone: false },
			'People in this workspace 199 people Can edit',
		],
		[
			{ total: 300, everyone: false, hasMore: true },
			'People in this workspace 300+ people Can edit',
		],
	] )( 'counts many people in one row (%#)', async ( more, name ) => {
		mockPeople( [ me, marta ], more );
		await openWithPeople( 'Private' );
		expect( screen.getByRole( 'button', { name } ) ).toBeEnabled();
		expect( screen.queryByRole( 'listitem' ) ).toBeNull();
	} );

	it( 'names apart who can edit it without opening the whole workspace', async () => {
		mockPeople( [ me, marta ], { total: 41, others: [ jon ] } );
		await openWithPeople( 'Private' );
		expect(
			screen.getByRole( 'button', {
				name: 'People in this workspace 40 people Can edit',
			} )
		).toBeEnabled();
		expect( screen.getByRole( 'listitem' ) ).toHaveTextContent(
			"Jon BakkerCan't open every documentCan edit"
		);
	} );

	it( 'opens the whole list in the panel, searches it and goes back', async () => {
		const pages = {
			'?search=&offset=0': { people: [ me ], next: 20 },
			// Nobody in this page can edit it, and there are more.
			'?search=&offset=20': { people: [], next: 40 },
			'?search=&offset=40': { people: [ marta ], next: null },
			'?search=jo&offset=0': { people: [ jon ], next: null },
			'?search=zz&offset=0': { people: [], next: null },
		};
		const first = { total: 200, hasMore: false, everyone: true };
		apiFetch.mockImplementation( async ( { path } ) =>
			path.endsWith( '/visibility' )
				? { ...first, people: [ me, marta ], others: [] }
				: pages[ path.slice( path.indexOf( '?' ) ) ]
		);
		await openWithPeople( 'Private' );
		const row = screen.getByRole( 'button', { name: /^Everyone in/ } );
		await act( async () => fireEvent.click( row ) );

		const list = screen.getByRole( 'dialog', {
			name: 'Everyone in this workspace',
		} );
		expect( list ).toHaveTextContent( '200 people can edit this document' );
		expect(
			screen.getByRole( 'heading', { name: /^Everyone in/ } )
		).toHaveFocus();
		expect(
			screen.queryByRole( 'group', { name: 'Anyone on the web' } )
		).toBeNull();
		await waitFor( () =>
			expect( screen.getAllByRole( 'listitem' ) ).toHaveLength( 2 )
		);
		expect( speak ).not.toHaveBeenCalled();

		const search = screen.getByRole( 'searchbox', {
			name: 'Search people',
		} );
		fireEvent.change( search, { target: { value: 'jo' } } );
		await waitFor( () =>
			expect( screen.getByRole( 'listitem' ) ).toHaveTextContent(
				"Jon BakkerCan't open every document"
			)
		);
		expect( speak ).toHaveBeenLastCalledWith( '1 person found.' );
		fireEvent.change( search, { target: { value: 'zz' } } );
		await waitFor( () =>
			expect( list ).toHaveTextContent( 'No people found.' )
		);

		await press( 'Back' );
		expect( web() ).toBeInTheDocument();
		expect( row ).toHaveFocus();
	} );

	it( 'loads the list again after a failure', async () => {
		mockPeople( [ me, marta ], { total: 200 } );
		await openWithPeople( 'Private' );
		await press( /^Everyone in/ );
		expect( screen.getByRole( 'alert' ) ).toHaveTextContent(
			"Couldn't load the people."
		);
		apiFetch.mockResolvedValue( { people: [ me ], next: null } );
		await press( 'Try again' );
		expect( screen.getByRole( 'listitem' ) ).toHaveTextContent( 'Ana' );
	} );

	it( 'still shares when the people do not load', async () => {
		apiFetch.mockRejectedValue( new Error( 'Nope' ) );
		await openWithPeople( 'Private' );
		expect( panel() ).toHaveTextContent( "Couldn't load who can see" );
		expect(
			screen.getByRole( 'button', { name: 'Publish' } )
		).toBeEnabled();
	} );

	it( 'reports a failure', async () => {
		mockActions.publish.mockRejectedValue( new Error( 'Nope' ) );
		await open( 'Private' );
		await press( 'Publish' );
		expect( createErrorNotice ).toHaveBeenCalledWith( 'Nope', {
			id: 'publish',
			type: 'snackbar',
		} );
	} );

	it( 'stays away without public web features', () => {
		mockPublicWeb = false;
		const { container } = render( <ShareButton postId={ 7 } /> );
		expect( container ).toBeEmptyDOMElement();
	} );

	it( 'waits while a version is open', () => {
		render(
			<ShareButton
				postId={ 7 }
				unavailable={ {
					disabled: true,
					accessibleWhenDisabled: true,
					description: 'Exit the version to use this.',
				} }
			/>
		);
		const button = screen.getByRole( 'button', { name: 'Share' } );
		expect( button ).toHaveAttribute( 'aria-disabled', 'true' );
		expect( button ).toHaveAccessibleDescription(
			'Exit the version to use this.'
		);
	} );

	it( 'follows a collection published after the document loaded', async () => {
		render( <ShareButton postId={ 7 } /> );
		apiFetch.mockResolvedValue( {
			id: 7,
			cortext_public_places: { in: [ GIFTS ], shows: [] },
		} );
		await act( async () => notePublicChange() );
		expect(
			screen.getByRole( 'button', { name: 'Share' } )
		).toHaveAccessibleDescription( 'Public through Gifts' );
	} );
} );

describe( 'ShareHost', () => {
	const share = ( id ) => act( async () => openShare( id ) );

	it( 'opens the same panel from a menu, and closes it', async () => {
		mockPeople( [ me ] );
		render( <ShareHost /> );
		expect( screen.queryByRole( 'dialog' ) ).toBeNull();

		await share( undefined );
		expect( screen.queryByRole( 'dialog' ) ).toBeNull();

		await share( 7 );
		expect( web() ).toHaveTextContent( "Can't see it" );
		fireEvent.keyDown( panel(), { key: 'Escape', code: 'Escape' } );
		await waitFor( () =>
			expect( screen.queryByRole( 'dialog' ) ).toBeNull()
		);
	} );

	it( 'shows only the people without public web features', async () => {
		mockPublicWeb = false;
		mockPeople( [ me ] );
		render( <ShareHost /> );
		await share( 7 );
		expect( panel() ).toHaveTextContent( 'Only you' );
		expect( panel() ).not.toHaveTextContent( 'Anyone on the web' );
	} );
} );
