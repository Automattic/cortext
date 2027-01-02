/**
 * Tests for `src/components/MarkdownImport.js` with its hook: choosing files,
 * seeing what's in them, and the result.
 */

import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from '@testing-library/react';
import { createReduxStore, register } from '@wordpress/data';

const mockServer = {
	currentImport: jest.fn(),
	discardImport: jest.fn(),
	uploadMarkdown: jest.fn(),
	runMarkdownImport: jest.fn(),
};
jest.mock( '../../../src/components/markdownUpload', () => ( {
	...jest.requireActual( '../../../src/components/markdownUpload' ),
	currentImport: ( ...args ) => mockServer.currentImport( ...args ),
	discardImport: ( ...args ) => mockServer.discardImport( ...args ),
	uploadMarkdown: ( ...args ) => mockServer.uploadMarkdown( ...args ),
	runMarkdownImport: ( ...args ) => mockServer.runMarkdownImport( ...args ),
} ) );

const mockFetchImports = jest.fn();
jest.mock( '../../../src/components/importReport', () => ( {
	...jest.requireActual( '../../../src/components/importReport' ),
	fetchImports: () => mockFetchImports(),
} ) );

const mockNavigate = jest.fn();
jest.mock( '@tanstack/react-router', () => ( {
	useNavigate: () => mockNavigate,
} ) );
jest.mock( '../../../src/documents', () => ( {
	listIconForRecord: () => null,
	documentTitle: ( { title } ) => title,
} ) );

import MarkdownImport from '../../../src/components/MarkdownImport';
import useMarkdownImport from '../../../src/components/useMarkdownImport';
import { SIDEBAR_TREE_CHANGED_EVENT } from '../../../src/hooks/sidebarTreeInvalidation';

register( createReduxStore( 'core', { reducer: ( state = {} ) => state } ) );

const SUMMARY = {
	title: 'mem-export',
	documents: 3,
	pages: 0,
	collections: 1,
	files: 2,
	dated: 3,
	properties: [ 'tags', 'status' ],
	with_properties: 2,
	collection: 'mem-export',
	remote_images: 1,
	unreadable: [ { path: 'notes/huge.md', why: 'too_large' } ],
	skipped: [ { path: 'notes/secret.md', why: 'locked' } ],
};
const DONE = {
	phase: 'done',
	title: 'mem-export',
	at: 4,
	total: 4,
	created: 4,
	already: 0,
	properties: {
		names: [ 'tags', 'status' ],
		left_out: 0,
		kept: 0,
		added: 0,
	},
	document_id: 7,
};
const ITEM = {
	id: 'md-1',
	source: 'markdown',
	document: { id: 7, path: 'mem-export-7', title: 'mem-export' },
	processed: 4,
	skipped: [],
};

const activity = { track: jest.fn(), update: jest.fn() };
const onStop = jest.fn();
function Screen() {
	return (
		<MarkdownImport markdown={ useMarkdownImport( activity, onStop ) } />
	);
}
const button = ( name ) => screen.findByRole( 'button', { name } );

// What it starts goes on after the click, so wait for that too.
async function press( name ) {
	const target = await button( name );
	await act( async () => fireEvent.click( target ) );
}

async function chooseFile() {
	await button( 'Choose files' );
	await act( async () =>
		fireEvent.change( document.querySelector( 'input[type="file"]' ), {
			target: { files: [ new window.File( [ '' ], 'mem-export.zip' ) ] },
		} )
	);
}

describe( 'MarkdownImport', () => {
	beforeEach( () => {
		jest.clearAllMocks();
		mockServer.currentImport.mockResolvedValue( null );
		mockServer.discardImport.mockResolvedValue();
		mockServer.uploadMarkdown.mockResolvedValue( {
			id: 'md-1',
			summary: SUMMARY,
		} );
		mockServer.runMarkdownImport.mockImplementation(
			async ( id, withProperties, onProgress ) => onProgress( DONE )
		);
		mockFetchImports.mockResolvedValue( [ ITEM ] );
	} );

	it( 'goes from a ZIP to its documents', async () => {
		render( <Screen /> );
		await chooseFile();

		expect(
			await screen.findByRole( 'heading', {
				name: '“mem-export” is ready to import',
			} )
		).toHaveFocus();
		const left = screen.getByText(
			'“notes/secret.md”: locked with a password'
		);
		expect( left ).not.toBeVisible();
		await press( 'See which' );
		expect( left ).toBeVisible();
		expect(
			screen.getByText(
				'3 documents take their created and last edited dates from their files.'
			)
		).toBeVisible();

		await press( 'Import 4 documents' );
		expect(
			await screen.findByRole( 'heading', {
				name: '4 documents are in Cortext',
			} )
		).toHaveFocus();
		expect( activity.update ).toHaveBeenLastCalledWith( 'md-1', {
			status: 'done',
		} );
		const onTreeChange = jest.fn();
		window.addEventListener( SIDEBAR_TREE_CHANGED_EVENT, onTreeChange );
		await press( 'Open “mem-export”' );
		window.removeEventListener( SIDEBAR_TREE_CHANGED_EVENT, onTreeChange );
		expect( mockNavigate ).toHaveBeenCalledWith( {
			to: '/$',
			params: { _splat: 'mem-export-7' },
		} );
		// Its page is blank, so the sidebar shows what's inside.
		expect( onTreeChange.mock.lastCall[ 0 ].detail ).toEqual( {
			parentId: 0,
			expandId: 7,
		} );
	} );

	it( 'leaves the properties out when asked, and says so', async () => {
		mockServer.runMarkdownImport.mockImplementation(
			async ( id, withProperties, onProgress ) =>
				onProgress( {
					...DONE,
					properties: { ...DONE.properties, left_out: 2 },
				} )
		);
		render( <Screen /> );
		await chooseFile();
		const choice = await screen.findByRole( 'checkbox', {
			name: 'Keep the properties of 2 documents in a collection called “mem-export”',
		} );
		expect( choice ).toBeChecked();
		expect( choice ).toHaveAccessibleDescription( 'tags and status' );
		fireEvent.click( choice );
		await press( 'Import 4 documents' );

		expect( mockServer.runMarkdownImport.mock.lastCall[ 1 ] ).toBe( false );
		expect(
			await screen.findByText(
				/^Properties were left out of 2 documents: tags and status\./
			)
		).toBeVisible();
	} );

	it( 'asks nothing when no file has properties', async () => {
		mockServer.uploadMarkdown.mockResolvedValue( {
			id: 'md-1',
			summary: {
				...SUMMARY,
				dated: 0,
				properties: [],
				with_properties: 0,
			},
		} );
		render( <Screen /> );
		await chooseFile();
		await button( 'Import 4 documents' );
		expect( screen.queryByRole( 'checkbox' ) ).toBeNull();
		expect( screen.queryByText( /last edited dates/ ) ).toBeNull();
	} );

	it( 'says why the files couldn’t be read and lets choose others', async () => {
		mockServer.uploadMarkdown.mockRejectedValue(
			new Error( 'The ZIP is damaged.' )
		);
		render( <Screen /> );
		await chooseFile();
		expect(
			( await screen.findAllByText( 'The ZIP is damaged.' ) )[ 0 ]
		).toBeInTheDocument();
		expect( await button( 'Choose files' ) ).toBeEnabled();
	} );

	it( 'goes on from where a failure left it', async () => {
		mockServer.runMarkdownImport.mockImplementationOnce(
			async ( id, withProperties, onProgress ) => {
				onProgress( { ...DONE, phase: 'write', at: 1, total: 4 } );
				throw new Error( 'Offline.' );
			}
		);
		render( <Screen /> );
		await chooseFile();
		await press( 'Import 4 documents' );

		expect( await screen.findByText( /It got to 63%/ ) ).toBeVisible();
		await press( 'Continue' );
		expect(
			await screen.findByText( '4 documents are in Cortext' )
		).toBeVisible();
		expect( mockServer.discardImport ).not.toHaveBeenCalled();
	} );

	it( 'stops when asked, once the request that’s out ends', async () => {
		let finish;
		mockServer.runMarkdownImport.mockImplementation(
			( id, withProperties, onProgress, isStopped ) =>
				new Promise( ( resolve ) => {
					finish = () => resolve( isStopped() );
				} )
		);
		render( <Screen /> );
		await chooseFile();
		await press( 'Import 4 documents' );
		await press( 'Stop' );
		expect( await button( 'Stopping…' ) ).toBeVisible();
		await act( async () => finish() );

		expect(
			(
				await screen.findAllByText(
					/some documents may have only their title/
				)
			)[ 0 ]
		).toBeInTheDocument();
		await waitFor( () => expect( onStop ).toHaveBeenCalled() );
	} );

	it( 'says when everything was here already', async () => {
		mockServer.runMarkdownImport.mockImplementation(
			async ( id, withProperties, onProgress ) =>
				onProgress( { ...DONE, created: 0, already: 4 } )
		);
		render( <Screen /> );
		await chooseFile();
		await press( 'Import 4 documents' );
		expect( await screen.findByText( /^Nothing new/ ) ).toBeVisible();
	} );
} );
