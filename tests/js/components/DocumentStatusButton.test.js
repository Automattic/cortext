import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import { useDispatch, useSelect } from '@wordpress/data';

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );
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

const mockOpenVisibility = jest.fn();
jest.mock( '../../../src/components/DocumentVisibilityHost', () => ( {
	__esModule: true,
	openDocumentVisibility: ( ...args ) => mockOpenVisibility( ...args ),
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

import DocumentStatusButton from '../../../src/components/DocumentStatusButton';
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

async function open( label ) {
	const view = render( <DocumentStatusButton postId={ 7 } /> );
	const button = screen.getByRole( 'button', {
		name: `Visibility: ${ label }`,
	} );
	expect( button ).toHaveTextContent( label );
	expect( button ).toHaveAttribute( 'aria-expanded', 'false' );
	await act( async () => fireEvent.click( button ) );
	expect( button ).toHaveAttribute( 'aria-expanded', 'true' );
	return view;
}
const press = ( name ) =>
	act( async () =>
		fireEvent.click( screen.getByRole( 'button', { name } ) )
	);

describe( 'DocumentStatusButton', () => {
	it( 'publishes a private document and tells who can see it', async () => {
		await open( 'Private' );
		expect( screen.getByRole( 'dialog' ) ).toHaveTextContent(
			"Visitors can't see this document."
		);

		await press( 'Publish' );
		expect( mockActions.publish ).toHaveBeenCalledWith( { id: 7 } );
		await waitFor( () =>
			expect(
				screen.getByRole( 'heading', { name: 'Private' } )
			).toHaveFocus()
		);

		await press( 'Who can see and edit it' );
		expect( mockOpenVisibility ).toHaveBeenCalledWith( 7 );
	} );

	it( 'copies, opens and unpublishes a public document', async () => {
		record.status = 'publish';
		await open( 'Public' );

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
		expect(
			screen.getByRole( 'dialog', {
				name: 'Public through the collection Gifts',
			} )
		).toHaveTextContent( 'so its text stays private' );
		expect(
			screen.getByRole( 'button', { name: 'Publish its own page' } )
		).toBeEnabled();

		await press( 'Open Gifts' );
		expect( mockNavigate ).toHaveBeenCalledWith( {
			to: '/$',
			params: { _splat: 'gifts-1' },
		} );
	} );

	it( 'asks before unpublishing a collection', async () => {
		record.status = 'publish';
		record.cortext_defines_trait = true;
		await open( 'Public' );
		await press( 'Unpublish' );
		expect( mockActions.unpublish ).not.toHaveBeenCalled();
		expect( screen.getByText( 'Shop' ) ).toBeInTheDocument();
		await press( 'Unpublish' );
		expect( mockActions.unpublish ).toHaveBeenCalledWith( { id: 7 } );
	} );

	it( 'publishes without a title, and says what happens', async () => {
		record.title = { raw: '' };
		record.slug = '';
		await open( 'Private' );
		expect( screen.getByRole( 'dialog' ) ).toHaveTextContent(
			"It has no title. If you publish it now, its page won't show one and its address will use a number."
		);
		await press( 'Publish' );
		expect( mockActions.publish ).toHaveBeenCalledWith( { id: 7 } );
	} );

	it( 'says visitors see an untitled row of a public collection', async () => {
		record.title = { raw: '' };
		record.slug = '7-2';
		record.cortext_public_places.in = [ GIFTS ];
		await open( 'Public through Gifts' );
		const dialog = screen.getByRole( 'dialog' );
		expect( dialog ).toHaveTextContent(
			'Visitors see it as “(untitled)” in Gifts'
		);
		expect( dialog ).toHaveTextContent(
			"If you publish it now, its page won't show one"
		);
		expect( dialog ).not.toHaveTextContent( 'Visitors will see it' );
		expect(
			screen.getByRole( 'button', { name: 'Publish its own page' } )
		).toBeEnabled();
	} );

	it( 'says an untitled draft shows in its public collection once it has a title', async () => {
		record.status = 'draft';
		record.title = { raw: '' };
		record.cortext_public_places.in = [ GIFTS ];
		await open( 'Private until it has a title' );
		expect( screen.getByRole( 'dialog' ) ).toHaveTextContent(
			/Once it has a title, visitors see it in Gifts\..*Visitors will see it as “\(untitled\)” in Gifts\./
		);
	} );

	it( 'says nothing about publishing a locked document without a title', async () => {
		Object.assign( record, {
			title: { raw: '' },
			cortext_frozen: { by: 1 },
		} );
		await open( 'Private' );
		expect( screen.getByRole( 'dialog' ) ).not.toHaveTextContent(
			'It has no title'
		);
	} );

	it.each( [
		[ 'locked', { cortext_frozen: { by: 1 } }, "It's locked." ],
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
		expect( screen.getByRole( 'dialog' ) ).toHaveTextContent( text );
		expect(
			screen.queryByRole( 'button', { name: 'Publish' } )
		).toBeNull();
		expect(
			screen.getByRole( 'button', { name: 'Who can see and edit it' } )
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
		const { container } = render( <DocumentStatusButton postId={ 7 } /> );
		expect( container ).toBeEmptyDOMElement();
	} );

	it( 'follows a collection published after the document loaded', async () => {
		render( <DocumentStatusButton postId={ 7 } /> );
		apiFetch.mockResolvedValue( {
			id: 7,
			cortext_public_places: { in: [ GIFTS ], shows: [] },
		} );
		await act( async () => notePublicChange() );
		expect(
			screen.getByRole( 'button', {
				name: 'Visibility: Public through Gifts',
			} )
		).toBeInTheDocument();
	} );
} );
