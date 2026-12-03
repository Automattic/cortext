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
	connect: jest.fn(),
	disconnect: jest.fn(),
	extractCollections: () => Promise.resolve( { collections: [] } ),
	extractPages: ( onBatch ) => mockExtractPages( onBatch ),
	getConnection: () =>
		Promise.resolve( {
			connected: true,
			workspace_name: 'Acme',
			connected_at: '2026-12-03',
		} ),
	runImport: ( ...args ) => mockRunImport( ...args ),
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

		expect(
			await screen.findByRole( 'checkbox', { name: 'Handbook' } )
		).toBeVisible();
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
	} );
} );
