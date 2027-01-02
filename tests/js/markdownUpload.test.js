/**
 * Tests for `src/components/markdownUpload.js`: reading what someone picks or
 * drops, and sending it to the server.
 */

import apiFetch from '@wordpress/api-fetch';

import {
	droppedFiles,
	percentDone,
	pickedFiles,
	runMarkdownImport,
	uploadMarkdown,
} from '../../src/components/markdownUpload';

jest.mock( '@wordpress/api-fetch' );

const file = ( name, text = 'text' ) => new window.File( [ text ], name );
const fileEntry = ( path ) => ( {
	name: path.split( '/' ).pop(),
	fullPath: path,
	isFile: true,
	file: ( resolve ) => resolve( file( path.split( '/' ).pop() ) ),
} );
const folderEntry = ( path, batches ) => ( {
	name: path.split( '/' ).pop(),
	fullPath: path,
	isFile: false,
	createReader: () => {
		const left = [ ...batches, [] ];
		return { readEntries: ( resolve ) => resolve( left.shift() ) };
	},
} );
const never = () => false;

describe( 'markdownUpload', () => {
	beforeEach( () => apiFetch.mockReset() );

	it( 'reads every batch of a dropped folder but hidden files', async () => {
		const vault = folderEntry( '/Vault', [
			[
				fileEntry( '/Vault/A.md' ),
				folderEntry( '/Vault/.obsidian', [] ),
			],
			[
				folderEntry( '/Vault/Sub', [
					[ fileEntry( '/Vault/Sub/B.md' ) ],
				] ),
			],
		] );
		const files = await droppedFiles( {
			items: [ { webkitGetAsEntry: () => vault } ],
		} );
		expect( files.map( ( { path } ) => path ) ).toEqual( [
			'Vault/A.md',
			'Vault/Sub/B.md',
		] );
	} );

	it( 'turns down a ZIP next to other files, and files without Markdown', async () => {
		await expect(
			uploadMarkdown(
				pickedFiles( [ file( 'a.zip' ), file( 'b.md' ) ] ),
				jest.fn(),
				never
			)
		).rejects.toThrow( 'one ZIP at a time' );
		await expect(
			uploadMarkdown(
				pickedFiles( [ file( 'a.pdf' ) ] ),
				jest.fn(),
				never
			)
		).rejects.toThrow( 'no Markdown files' );
		expect( apiFetch ).not.toHaveBeenCalled();
	} );

	it( 'sends loose files one after another, then unpacks them', async () => {
		apiFetch
			.mockResolvedValueOnce( { id: 'x', chunk_size: 5 } )
			.mockResolvedValueOnce( {} )
			.mockResolvedValueOnce( {} )
			.mockResolvedValueOnce( { status: 'unpacking' } )
			.mockResolvedValueOnce( {
				status: 'ready',
				summary: { title: '' },
			} );
		const onProgress = jest.fn();
		const result = await uploadMarkdown(
			pickedFiles( [ file( 'a.md', 'aaaa' ), file( 'b.md', 'bbbb' ) ] ),
			onProgress,
			never
		);
		expect( result ).toEqual( { id: 'x', summary: { title: '' } } );
		expect( apiFetch.mock.calls[ 0 ][ 0 ].data ).toEqual( {
			files: [
				{ path: 'a.md', size: 4 },
				{ path: 'b.md', size: 4 },
			],
		} );
		expect( apiFetch.mock.calls[ 1 ][ 0 ].body.get( 'offset' ) ).toBe(
			'0'
		);
		expect( apiFetch.mock.calls[ 2 ][ 0 ].body.get( 'offset' ) ).toBe(
			'5'
		);
		expect( onProgress ).toHaveBeenLastCalledWith( {
			id: 'x',
			phase: 'unpacking',
		} );
	} );

	it( 'drops the files when stopped', async () => {
		apiFetch.mockResolvedValue( { id: 'x', chunk_size: 5 } );
		expect(
			await uploadMarkdown(
				pickedFiles( [ file( 'a.md' ) ] ),
				jest.fn(),
				() => true
			)
		).toBeNull();
		expect( apiFetch ).toHaveBeenLastCalledWith(
			expect.objectContaining( { method: 'DELETE' } )
		);
	} );

	it( 'asks the server until the import is done', async () => {
		apiFetch
			.mockResolvedValueOnce( {
				status: 'importing',
				progress: { at: 1 },
			} )
			.mockResolvedValueOnce( { status: 'done', progress: { at: 2 } } );
		const onProgress = jest.fn();
		await runMarkdownImport( 'x', false, onProgress, never );
		expect( onProgress ).toHaveBeenCalledTimes( 2 );
		expect( apiFetch.mock.calls[ 0 ][ 0 ].data ).toEqual( {
			properties: false,
		} );
	} );

	it( 'never goes back as the phases follow each other', () => {
		const steps = [
			[ 'match', 9, 10 ],
			[ 'create', 5, 10 ],
			[ 'properties', 0, 10 ],
			[ 'write', 0, 10 ],
			[ 'write', 5, 10 ],
			[ 'members', 0, 10 ],
			[ 'done', 0, 0 ],
		].map( ( [ phase, at, total ] ) =>
			percentDone( { phase, at, total } )
		);
		expect( steps ).toEqual( [ 0, 25, 50, 50, 75, 100, 100 ] );
	} );
} );
