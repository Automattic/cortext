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
	return function MockImportHistory() {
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
const mockRemoveExport = jest.fn();
jest.mock( '../../../src/components/notionExport', () => ( {
	uploadExport: ( ...args ) => mockUploadExport( ...args ),
	removeExport: ( ...args ) => mockRemoveExport( ...args ),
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
		mockRemoveExport.mockReset();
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

	it( 'imports every page and collection at the top of an uploaded export, then deletes it', async () => {
		mockUploadExport.mockResolvedValue( {
			id: 'export-1',
			summary: {
				format: 'html',
				roots: [
					{ id: 'handbook', title: 'Handbook', kind: 'page' },
					{
						id: 'books',
						title: 'Books',
						kind: 'database',
						data_source_id: 'export-ds-books',
					},
				],
				pages: 5,
				databases: 0,
				rows: 0,
			},
		} );
		mockRemoveExport.mockResolvedValue();
		mockRunImport.mockResolvedValue( { status: 'done' } );
		const { container } = render( <ImportPane /> );

		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Import' } )
		);
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Upload' } )
		);
		const zip = new window.File( [ 'zip' ], 'Export.zip' );
		fireEvent.change( container.querySelector( 'input[type="file"]' ), {
			target: { files: [ zip ] },
		} );

		expect(
			await screen.findByText( 'Ready to bring over' )
		).toBeVisible();
		expect(
			screen.getByText(
				'This export holds 5 pages, 0 collections and 0 rows.'
			)
		).toBeVisible();
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Import everything' } )
		);

		await waitFor( () =>
			expect( mockRemoveExport ).toHaveBeenCalledWith( 'export-1' )
		);
		expect( mockRunImport.mock.calls.map( ( call ) => call[ 0 ] ) ).toEqual(
			[
				{ export_id: 'export-1', page_id: 'handbook' },
				{
					export_id: 'export-1',
					data_source_ids: [ 'export-ds-books' ],
				},
			]
		);
		expect( mockUploadExport.mock.calls[ 0 ][ 0 ] ).toBe( zip );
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
