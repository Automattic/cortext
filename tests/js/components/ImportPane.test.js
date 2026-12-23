/**
 * Tests for `src/components/ImportPane.js`: moving between the start screen
 * and the Notion view keeps the Imports list as it was.
 */

import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from '@testing-library/react';
import { createReduxStore, register } from '@wordpress/data';
let mockMounts = 0;
let mockJobs = [];
const mockRunImport = jest.fn();
const mockExtractPages = jest.fn();
const mockConnect = jest.fn();
const mockExtractCollections = jest.fn();
const PAGES = [
	{ id: 'handbook', title: 'Handbook', parent_id: '' },
	{ id: 'roadmap', title: 'Roadmap', parent_id: '' },
];

jest.mock( '../../../src/components/ImportHistory', () => {
	const { useEffect } = require( '@wordpress/element' );
	return function MockImportHistory( { jobs = [] } ) {
		mockJobs = jobs;
		useEffect( () => {
			mockMounts += 1;
		}, [] );
		return <p>Imports list</p>;
	};
} );

jest.mock( '../../../src/components/notionImport', () => ( {
	connect: ( ...args ) => mockConnect( ...args ),
	disconnect: jest.fn(),
	extractCollections: () => mockExtractCollections(),
	extractPages: ( onBatch ) => mockExtractPages( onBatch ),
	getConnection: () =>
		Promise.resolve( {
			connected: true,
			workspace_name: 'Acme',
			connected_at: '2026-12-03',
		} ),
	runImport: ( ...args ) => mockRunImport( ...args ),
} ) );

const mockUploadExport = jest.fn();
jest.mock( '../../../src/components/notionExport', () => ( {
	uploadExport: ( ...args ) => mockUploadExport( ...args ),
} ) );

jest.mock( '@tanstack/react-router', () => ( {
	useNavigate: () => jest.fn(),
} ) );

jest.mock( '../../../src/documents', () => ( {
	listIconForRecord: () => null,
} ) );

import ImportPane from '../../../src/components/ImportPane';

// The pane refreshes core-data lists after an import; any store named
// `core` has the `invalidateResolution` action it calls.
register( createReduxStore( 'core', { reducer: ( state = {} ) => state } ) );

describe( 'ImportPane', () => {
	beforeEach( () => {
		mockMounts = 0;
		mockRunImport.mockReset();
		mockExtractPages.mockReset();
		mockConnect.mockReset();
		mockExtractCollections.mockReset();
		mockUploadExport.mockReset();
		mockExtractCollections.mockResolvedValue( { collections: [] } );
		mockExtractPages.mockResolvedValue( { pages: PAGES } );
	} );

	it( 'keeps the Imports list across the start screen and the Notion view', async () => {
		render( <ImportPane /> );

		expect( await screen.findByText( 'Connected to Acme' ) ).toBeVisible();
		fireEvent.click( screen.getByRole( 'button', { name: 'Import' } ) );
		expect( await screen.findByText( 'Connect Notion' ) ).toBeVisible();
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Pick what to import' } )
		);

		expect( await screen.findByText( 'Connected to Acme' ) ).toBeVisible();
		expect( screen.getByText( 'Imports list' ) ).toBeVisible();
		expect( mockMounts ).toBe( 1 );
	} );

	it( 'imports what is picked in an uploaded export', async () => {
		mockUploadExport.mockResolvedValue( {
			id: 'export-1',
			summary: {
				pages: [ { id: 'handbook', title: 'Handbook', parent_id: '' } ],
				collections: [
					{
						id: 'export-ds-books',
						title: 'Books',
						parent_id: '',
						relation_targets: [],
					},
				],
				rows: 3,
			},
		} );
		mockRunImport.mockResolvedValue( { status: 'done' } );
		const { container } = render( <ImportPane /> );

		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Import' } )
		);
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Show me the steps' } )
		);
		const zip = new window.File( [ 'zip' ], 'Export.zip' );
		fireEvent.change( container.querySelector( 'input[type="file"]' ), {
			target: { files: [ zip ] },
		} );

		expect(
			await screen.findByText(
				'The export holds 1 page and 1 collection with 3 documents. Picking a page imports everything inside it.'
			)
		).toBeVisible();
		fireEvent.click( screen.getByRole( 'checkbox', { name: 'Handbook' } ) );
		fireEvent.click( screen.getByRole( 'checkbox', { name: 'Books' } ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Import 2' } ) );

		await waitFor( () =>
			expect( mockRunImport ).toHaveBeenCalledTimes( 2 )
		);
		expect( mockRunImport.mock.calls.map( ( call ) => call[ 0 ] ) ).toEqual(
			[
				{ page_id: 'handbook', export_id: 'export-1' },
				{
					export_id: 'export-1',
					data_source_ids: [ 'export-ds-books' ],
				},
			]
		);
		expect( mockUploadExport.mock.calls[ 0 ][ 0 ] ).toBe( zip );
	} );

	const uploaded = ( summary ) =>
		mockUploadExport.mockResolvedValue( {
			id: 'export-1',
			summary: {
				pages: [
					{ id: 'handbook', title: 'Handbook', parent_id: '' },
					{ id: 'intro', title: 'Intro', parent_id: 'handbook' },
				],
				collections: [],
				rows: 0,
				main_page: '',
				...summary,
			},
		} );
	const drop = ( container, file ) =>
		fireEvent.drop( container.querySelector( '.components-drop-zone' ), {
			dataTransfer: {
				files: [ file ],
				items: [],
				types: [ 'Files' ],
				getData: () => '',
			},
		} );
	const zip = () => new window.File( [ 'zip' ], 'Export.zip' );

	it( 'imports a dropped export with one main page without picking', async () => {
		uploaded( { main_page: 'handbook' } );
		mockRunImport.mockResolvedValue( { status: 'done' } );
		const { container } = render( <ImportPane /> );
		// The drop zone covers every view, here the connected one.
		await screen.findByText( 'Connected to Acme' );

		const file = zip();
		drop( container, file );

		await waitFor( () =>
			expect( mockRunImport ).toHaveBeenCalledTimes( 1 )
		);
		expect( mockUploadExport.mock.calls[ 0 ][ 0 ] ).toBe( file );
		expect( mockRunImport.mock.calls[ 0 ][ 0 ] ).toEqual( {
			page_id: 'handbook',
			export_id: 'export-1',
		} );
		expect( screen.queryByText( 'What should we import?' ) ).toBeNull();
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Choose another file' } )
		);
		expect( screen.getByText( 'Export from Notion' ) ).toBeVisible();
	} );

	it.each( [
		[ 'has several main pages', {} ],
		[
			'was imported before',
			{
				main_page: 'handbook',
				pages: [
					{
						id: 'handbook',
						title: 'Handbook',
						parent_id: '',
						document_id: 7,
					},
				],
			},
		],
	] )( 'asks what to import when the export %s', async ( _, summary ) => {
		uploaded( summary );
		const { container } = render( <ImportPane /> );
		await screen.findByText( 'Connected to Acme' );

		drop( container, zip() );

		expect(
			await screen.findByText( 'What should we import?' )
		).toBeVisible();
		expect( mockRunImport ).not.toHaveBeenCalled();
	} );

	it( 'takes no other file while one is uploading', async () => {
		mockUploadExport.mockReturnValue( new Promise( () => {} ) );
		const { container } = render( <ImportPane /> );
		await screen.findByText( 'Connected to Acme' );

		drop( container, zip() );

		expect( await screen.findByText( 'Uploading… 0%' ) ).toBeVisible();
		expect( container.querySelector( '.components-drop-zone' ) ).toBeNull();
		fireEvent.click( screen.getByRole( 'button', { name: 'Import' } ) );
		expect(
			screen.getByRole( 'button', { name: 'See the upload' } )
		).toBeVisible();
		expect( container.querySelector( 'input[type="file"]' ) ).toBeNull();
	} );

	it( "keeps showing the content once it started, through a row's own pages", async () => {
		mockUploadExport.mockResolvedValue( {
			id: 'export-1',
			summary: {
				pages: [ { id: 'handbook', title: 'Handbook', parent_id: '' } ],
				collections: [],
				rows: 0,
			},
		} );
		let progress;
		let finish;
		mockRunImport.mockImplementation( ( source, onProgress ) => {
			progress = onProgress;
			return new Promise( ( resolve ) => {
				finish = resolve;
			} );
		} );
		const { container } = render( <ImportPane /> );

		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Import' } )
		);
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Show me the steps' } )
		);
		fireEvent.change( container.querySelector( 'input[type="file"]' ), {
			target: { files: [ new window.File( [ 'zip' ], 'Export.zip' ) ] },
		} );
		fireEvent.click(
			await screen.findByRole( 'checkbox', { name: 'Handbook' } )
		);
		fireEvent.click( screen.getByRole( 'button', { name: 'Import 1' } ) );
		await waitFor( () => expect( progress ).toBeDefined() );

		act( () =>
			progress( {
				phase: 'pages',
				processed: 1,
				total: 9,
				status: 'running',
			} )
		);
		expect( mockJobs[ 0 ].contentStarted ).toBeUndefined();
		act( () =>
			progress( {
				phase: 'content',
				processed: 8,
				total: 9,
				status: 'running',
			} )
		);
		act( () =>
			progress( {
				phase: 'pages',
				processed: 9,
				total: 9,
				status: 'running',
			} )
		);

		expect( mockJobs[ 0 ] ).toMatchObject( {
			phase: 'pages',
			contentStarted: true,
		} );
		await act( async () => finish( { status: 'done' } ) );
	} );

	it( 'runs the picked imports one after another', async () => {
		const finish = [];
		mockRunImport.mockImplementation(
			() =>
				new Promise( ( resolve ) =>
					finish.push( () => resolve( { status: 'done' } ) )
				)
		);
		render( <ImportPane /> );

		fireEvent.click(
			await screen.findByRole( 'checkbox', { name: 'Handbook' } )
		);
		fireEvent.click( screen.getByRole( 'checkbox', { name: 'Roadmap' } ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Import 2' } ) );

		await waitFor( () =>
			expect( mockRunImport ).toHaveBeenCalledTimes( 1 )
		);
		expect( screen.getByText( 'Waiting…' ) ).toBeVisible();

		await act( async () => finish[ 0 ]() );

		await waitFor( () =>
			expect( mockRunImport ).toHaveBeenCalledTimes( 2 )
		);
		expect( mockRunImport.mock.calls[ 1 ][ 0 ] ).toEqual( {
			page_id: 'roadmap',
		} );
	} );

	it( 'lets a failed import hand over to the next one', async () => {
		mockRunImport
			.mockRejectedValueOnce( new Error( 'Notion said no.' ) )
			.mockResolvedValueOnce( { status: 'done' } );
		render( <ImportPane /> );

		fireEvent.click(
			await screen.findByRole( 'checkbox', { name: 'Handbook' } )
		);
		fireEvent.click( screen.getByRole( 'checkbox', { name: 'Roadmap' } ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Import 2' } ) );

		await waitFor( () =>
			expect( mockRunImport ).toHaveBeenCalledTimes( 2 )
		);
		expect( await screen.findByText( 'Couldn’t import' ) ).toBeVisible();
	} );

	it( 'shows the tree with the first pages while the rest come in', async () => {
		let finish;
		mockExtractPages.mockImplementation( ( onBatch ) => {
			onBatch( { pages: [ PAGES[ 0 ] ] } );
			return new Promise( ( resolve ) => {
				finish = () => resolve( { pages: PAGES } );
			} );
		} );
		render( <ImportPane /> );

		fireEvent.click(
			await screen.findByRole( 'checkbox', { name: 'Handbook' } )
		);
		expect( screen.getByText( 'Still finding pages…' ) ).toBeVisible();
		expect(
			screen.queryByRole( 'checkbox', { name: 'Roadmap' } )
		).not.toBeInTheDocument();

		await act( async () => finish() );

		expect(
			screen.getByRole( 'checkbox', { name: 'Roadmap' } )
		).toBeVisible();
		expect(
			screen.queryByText( 'Still finding pages…' )
		).not.toBeInTheDocument();
		// What was picked while pages came in stays picked.
		expect(
			screen.getByRole( 'checkbox', { name: 'Handbook' } )
		).toBeChecked();
	} );

	it( 'keeps the tree and the picks when later pages fail to come', async () => {
		let fail;
		mockExtractPages.mockImplementation( ( onBatch ) => {
			onBatch( { pages: [ PAGES[ 0 ] ] } );
			return new Promise( ( resolve, reject ) => {
				fail = () => reject( new Error( 'Notion is down.' ) );
			} );
		} );
		render( <ImportPane /> );

		fireEvent.click(
			await screen.findByRole( 'checkbox', { name: 'Handbook' } )
		);
		await act( async () => fail() );

		// The notice also speaks its text through a live region.
		expect( screen.getAllByText( 'Notion is down.' )[ 0 ] ).toBeVisible();
		expect( screen.getByRole( 'button', { name: 'Retry' } ) ).toBeVisible();
		expect(
			screen.getByRole( 'checkbox', { name: 'Handbook' } )
		).toBeChecked();
		expect(
			screen.queryByText( 'Still finding pages…' )
		).not.toBeInTheDocument();

		// Trying again keeps them until the first new batch comes.
		mockExtractPages.mockImplementation( () => new Promise( () => {} ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Retry' } ) );

		expect(
			await screen.findByText( 'Still finding pages…' )
		).toBeVisible();
		expect(
			screen.getByRole( 'checkbox', { name: 'Handbook' } )
		).toBeChecked();
		expect(
			screen.queryByRole( 'button', { name: 'Retry' } )
		).not.toBeInTheDocument();
	} );

	it( 'looks again from scratch when Notion shared nothing', async () => {
		mockExtractPages.mockResolvedValue( { pages: [] } );
		render( <ImportPane /> );

		expect(
			await screen.findByText(
				'Notion isn’t sharing anything with Cortext yet'
			)
		).toBeVisible();
		mockExtractPages.mockImplementation( () => new Promise( () => {} ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Look again' } ) );

		expect( await screen.findByText( 'Searching Notion…' ) ).toBeVisible();
	} );

	it( 'starts empty after connecting with another secret', async () => {
		mockConnect.mockResolvedValue( {
			connected: true,
			workspace_name: 'Other',
			connected_at: '2026-12-04',
		} );
		render( <ImportPane /> );

		expect(
			await screen.findByRole( 'checkbox', { name: 'Handbook' } )
		).toBeVisible();
		mockExtractPages.mockImplementation( () => new Promise( () => {} ) );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Notion connection' } )
		);
		fireEvent.click(
			await screen.findByRole( 'menuitem', { name: 'Change secret…' } )
		);
		fireEvent.change( screen.getByLabelText( 'Integration secret' ), {
			target: { value: 'ntn_other' },
		} );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Connect to Notion' } )
		);

		expect( await screen.findByText( 'Connected to Other' ) ).toBeVisible();
		expect( screen.getByText( 'Searching Notion…' ) ).toBeVisible();
		expect(
			screen.queryByRole( 'checkbox', { name: 'Handbook' } )
		).not.toBeInTheDocument();
	} );

	it( 'keeps picked collections when pages that came in empty fail and are tried again', async () => {
		mockExtractCollections.mockResolvedValue( {
			collections: [
				{
					id: 'tasks',
					title: 'Tasks',
					parent_id: '',
					relation_targets: [],
				},
			],
		} );
		let fail;
		mockExtractPages.mockImplementation( ( onBatch ) => {
			onBatch( { pages: [] } );
			return new Promise( ( resolve, reject ) => {
				fail = () => reject( new Error( 'Notion is down.' ) );
			} );
		} );
		render( <ImportPane /> );

		fireEvent.click(
			await screen.findByRole( 'checkbox', { name: 'Tasks' } )
		);
		await act( async () => fail() );
		mockExtractPages.mockImplementation( () => new Promise( () => {} ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Retry' } ) );

		expect(
			await screen.findByText( 'Still finding pages…' )
		).toBeVisible();
		expect(
			screen.getByRole( 'checkbox', { name: 'Tasks' } )
		).toBeChecked();
	} );
} );
