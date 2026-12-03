/**
 * Tests for `src/components/notionExport.js`: uploading a Notion export in
 * chunks and waiting while the server unpacks it.
 */

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

import apiFetch from '@wordpress/api-fetch';
import { removeExport, uploadExport } from '../../src/components/notionExport';

const SUMMARY = { format: 'html', roots: [], pages: 3, databases: 0, rows: 0 };

function file( bytes ) {
	return new window.File( [ 'x'.repeat( bytes ) ], 'Export.zip', {
		type: 'application/zip',
	} );
}

beforeEach( () => {
	apiFetch.mockReset();
	jest.useRealTimers();
} );

describe( 'uploadExport', () => {
	it( 'sends the file in chunks the server asks for, then unpacks it', async () => {
		const unpacks = [
			{ status: 'unpacking' },
			{ status: 'ready', summary: SUMMARY },
		];
		apiFetch.mockImplementation( ( { path } ) => {
			if ( path === '/cortext/v1/notion/exports' ) {
				return Promise.resolve( { id: 'abc', chunk_size: 4 } );
			}
			if ( path.endsWith( '/unpack' ) ) {
				return Promise.resolve( unpacks.shift() );
			}
			return Promise.resolve( { received: 0 } );
		} );
		const progress = [];

		const result = await uploadExport( file( 10 ), ( p ) =>
			progress.push( p )
		);

		expect( result ).toEqual( { id: 'abc', summary: SUMMARY } );
		const chunks = apiFetch.mock.calls.filter( ( [ { path } ] ) =>
			path.endsWith( '/chunks' )
		);
		expect(
			chunks.map( ( [ { body } ] ) => [
				body.get( 'offset' ),
				body.get( 'chunk' ).size,
			] )
		).toEqual( [
			[ '0', 4 ],
			[ '4', 4 ],
			[ '8', 2 ],
		] );
		expect( progress ).toEqual( [
			{ phase: 'uploading', sent: 4, total: 10 },
			{ phase: 'uploading', sent: 8, total: 10 },
			{ phase: 'uploading', sent: 10, total: 10 },
			{ phase: 'unpacking' },
		] );
	} );

	it( 'sends a chunk again after the connection drops', async () => {
		jest.useFakeTimers();
		let failed = false;
		apiFetch.mockImplementation( ( { path } ) => {
			if ( path === '/cortext/v1/notion/exports' ) {
				return Promise.resolve( { id: 'abc', chunk_size: 100 } );
			}
			if ( path.endsWith( '/chunks' ) && ! failed ) {
				failed = true;
				return Promise.reject( { code: 'fetch_error' } );
			}
			if ( path.endsWith( '/unpack' ) ) {
				return Promise.resolve( { status: 'ready', summary: SUMMARY } );
			}
			return Promise.resolve( { received: 10 } );
		} );

		const upload = uploadExport( file( 10 ) );
		await jest.runAllTimersAsync();

		await expect( upload ).resolves.toEqual( {
			id: 'abc',
			summary: SUMMARY,
		} );
		expect(
			apiFetch.mock.calls.filter( ( [ { path } ] ) =>
				path.endsWith( '/chunks' )
			)
		).toHaveLength( 2 );
	} );

	it( 'rejects with the server message when the file can’t be read', async () => {
		apiFetch.mockImplementation( ( { path } ) => {
			if ( path === '/cortext/v1/notion/exports' ) {
				return Promise.resolve( { id: 'abc', chunk_size: 100 } );
			}
			if ( path.endsWith( '/unpack' ) ) {
				return Promise.reject( {
					message: 'This is a Markdown export.',
					data: { status: 400 },
				} );
			}
			return Promise.resolve( { received: 10 } );
		} );

		await expect( uploadExport( file( 10 ) ) ).rejects.toMatchObject( {
			message: 'This is a Markdown export.',
		} );
	} );
} );

describe( 'removeExport', () => {
	it( 'settles even when the export is gone already', async () => {
		apiFetch.mockRejectedValue( { data: { status: 404 } } );

		await expect( removeExport( 'abc' ) ).resolves.toBeUndefined();
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/notion/exports/abc',
			method: 'DELETE',
		} );
	} );
} );
