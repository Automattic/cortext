import { render } from '@testing-library/react';

import PublishPaletteCommands from '../../../src/components/PublishPaletteCommands';

const mockUseCommand = jest.fn();
const mockActions = { publish: jest.fn(), unpublish: jest.fn() };
const mockCreateSuccessNotice = jest.fn();

jest.mock( '@wordpress/commands', () => ( {
	useCommand: ( command ) => mockUseCommand( command ),
} ) );

let mockIsVersionOpen = false;
jest.mock( '@wordpress/data', () => {
	const actual = jest.requireActual( '@wordpress/data' );
	const mocks = {
		useDispatch: () => ( { createSuccessNotice: mockCreateSuccessNotice } ),
		useSelect: ( callback ) =>
			callback( () => ( { isRevisionsMode: () => mockIsVersionOpen } ) ),
	};
	return new Proxy( actual, {
		get: ( target, key ) => mocks[ key ] ?? target[ key ],
	} );
} );
jest.mock( '@wordpress/editor', () => ( { store: {} } ) );
jest.mock( '../../../src/lock-unlock', () => ( {
	unlock: ( value ) => value,
} ) );

jest.mock( '../../../src/documents', () => ( {
	useDocumentActions: () => mockActions,
} ) );

const PUBLISHER_LINKS = { 'wp:action-publish': [ { href: '#' } ] };

function registered( name ) {
	const calls = mockUseCommand.mock.calls.filter(
		( [ command ] ) => command.name === name
	);
	return calls.at( -1 )?.[ 0 ];
}

function renderCommands( record, { canUpdate = true, run } = {} ) {
	render(
		<PublishPaletteCommands
			record={ {
				id: 7,
				status: 'private',
				link: 'https://example.test/plan/',
				title: { raw: 'Plan' },
				cortext_in_tree: true,
				_links: PUBLISHER_LINKS,
				...record,
			} }
			canUpdate={ canUpdate }
			run={ run ?? ( ( close, action ) => action() ) }
		/>
	);
}

function isShown( name ) {
	return ! registered( name ).disabled;
}

beforeEach( () => {
	mockIsVersionOpen = false;
	mockUseCommand.mockReset();
	mockActions.publish.mockReset();
	mockActions.unpublish.mockReset();
	mockCreateSuccessNotice.mockReset();
} );

afterEach( () => {
	delete window.cortextSettings;
} );

describe( 'PublishPaletteCommands', () => {
	it( 'waits until an open version closes', () => {
		window.cortextSettings = { publicWebAffordances: true };
		mockIsVersionOpen = true;
		renderCommands( {} );
		expect( isShown( 'cortext/action/publish' ) ).toBe( false );
		renderCommands( { status: 'publish' } );
		expect( isShown( 'cortext/action/unpublish' ) ).toBe( false );
	} );

	it( 'offers Publish for a private page and runs the document action', () => {
		renderCommands();

		expect( isShown( 'cortext/action/publish' ) ).toBe( true );
		expect( isShown( 'cortext/action/unpublish' ) ).toBe( false );
		expect( isShown( 'cortext/action/copy-public-link' ) ).toBe( false );

		const close = jest.fn();
		const run = jest.fn( ( closePalette, action ) => action() );
		mockUseCommand.mockReset();
		renderCommands( {}, { run } );
		registered( 'cortext/action/publish' ).callback( { close } );
		expect( run ).toHaveBeenCalledWith( close, expect.any( Function ) );
		expect( mockActions.publish ).toHaveBeenCalledWith(
			expect.objectContaining( { id: 7 } )
		);
	} );

	it( 'offers Publish and no link for a collection public only in pages', () => {
		window.cortextSettings = { publicWebAffordances: true };
		renderCommands( {
			status: 'publish',
			cortext_defines_trait: true,
			cortext_published_on_pages: true,
		} );

		expect( isShown( 'cortext/action/publish' ) ).toBe( true );
		expect( isShown( 'cortext/action/unpublish' ) ).toBe( false );
		expect( isShown( 'cortext/action/copy-public-link' ) ).toBe( false );
	} );

	it( 'offers Unpublish and the public link for a published page', async () => {
		const writeText = jest.fn().mockResolvedValue( undefined );
		Object.defineProperty( window.navigator, 'clipboard', {
			value: { writeText },
			configurable: true,
		} );
		renderCommands( { status: 'publish' } );

		expect( isShown( 'cortext/action/publish' ) ).toBe( false );
		expect( isShown( 'cortext/action/unpublish' ) ).toBe( true );
		expect( isShown( 'cortext/action/copy-public-link' ) ).toBe( true );

		registered( 'cortext/action/unpublish' ).callback( { close() {} } );
		expect( mockActions.unpublish ).toHaveBeenCalledWith(
			expect.objectContaining( { id: 7 } )
		);

		await registered( 'cortext/action/copy-public-link' ).callback( {
			close() {},
		} );
		expect( writeText ).toHaveBeenCalledWith(
			'https://example.test/plan/'
		);
		expect( mockCreateSuccessNotice ).toHaveBeenCalledWith(
			'Public link copied.',
			{ id: 'cortext-link-copied', type: 'snackbar' }
		);
	} );

	it( 'hides publishing from users who cannot publish', () => {
		renderCommands( { _links: {} } );
		expect( isShown( 'cortext/action/publish' ) ).toBe( false );

		mockUseCommand.mockReset();
		renderCommands( { status: 'publish' }, { canUpdate: false } );
		expect( isShown( 'cortext/action/unpublish' ) ).toBe( false );
	} );

	it( 'offers publishing for a document that lives only in collections', () => {
		renderCommands( { cortext_in_tree: false } );
		expect( isShown( 'cortext/action/publish' ) ).toBe( true );
	} );

	it( 'publishes a document without a title', () => {
		renderCommands( { status: 'draft', title: { raw: '' } } );
		expect( isShown( 'cortext/action/publish' ) ).toBe( true );
	} );

	it( 'hides publishing for locked and archived documents', () => {
		const records = [
			{ cortext_frozen: true },
			{ status: 'crtxt_archived' },
		];
		for ( const record of records ) {
			mockUseCommand.mockReset();
			renderCommands( record );
			expect( isShown( 'cortext/action/publish' ) ).toBe( false );
		}

		mockUseCommand.mockReset();
		renderCommands( { status: 'publish', cortext_frozen: true } );
		expect( isShown( 'cortext/action/unpublish' ) ).toBe( false );
	} );

	it( 'leaves unpublishing a collection to the status button', () => {
		renderCommands( { status: 'publish', cortext_defines_trait: true } );

		expect( isShown( 'cortext/action/unpublish' ) ).toBe( false );
		expect( isShown( 'cortext/action/copy-public-link' ) ).toBe( true );
	} );

	it( 'only offers to unpublish without public web affordances', () => {
		window.cortextSettings = {
			features: { publicWebAffordances: false },
		};
		renderCommands( { status: 'publish' } );

		expect( isShown( 'cortext/action/unpublish' ) ).toBe( true );
		expect( isShown( 'cortext/action/copy-public-link' ) ).toBe( false );

		renderCommands( { status: 'private' } );

		expect( isShown( 'cortext/action/publish' ) ).toBe( false );
	} );
} );
