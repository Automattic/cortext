import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
	existsSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test from 'node:test';

import { allDownloads, fetchPinned } from './downloads.mjs';

const pinned = {
	url: 'https://example.com/tool-1.0.0.zip',
	sha256: createHash( 'sha256' ).update( 'expected' ).digest( 'hex' ),
};

async function withDir( run ) {
	const dir = mkdtempSync( join( tmpdir(), 'cortext-downloads-test-' ) );
	try {
		await run( dir );
	} finally {
		rmSync( dir, { recursive: true, force: true } );
	}
}

const serve = ( content ) => ( url, dest ) => writeFileSync( dest, content );

test( 'every download is https with a full hash and its own file name', () => {
	const downloads = allDownloads();
	for ( const { url, sha256 } of downloads ) {
		assert.match( url, /^https:\/\// );
		assert.match( sha256, /^[0-9a-f]{64}$/ );
		assert.doesNotMatch( url, /latest|nightly|gh-pages/ );
	}
	assert.equal(
		new Set( downloads.map( ( { url } ) => basename( url ) ) ).size,
		downloads.length
	);
} );

test( 'a matching download is kept and reused', () =>
	withDir( async ( dir ) => {
		const file = await fetchPinned( pinned, dir, serve( 'expected' ) );
		assert.equal( readFileSync( file, 'utf8' ), 'expected' );
		assert.equal(
			await fetchPinned( pinned, dir, () =>
				assert.fail( 'downloaded again' )
			),
			file
		);
	} ) );

test( 'a different download stops the build and is removed', () =>
	withDir( async ( dir ) => {
		await assert.rejects(
			fetchPinned( pinned, dir, serve( 'tampered' ) ),
			/doesn't match its pinned hash/
		);
		assert.equal( existsSync( join( dir, 'tool-1.0.0.zip' ) ), false );
	} ) );

test( 'a cached copy is checked too', () =>
	withDir( async ( dir ) => {
		writeFileSync( join( dir, 'tool-1.0.0.zip' ), 'tampered' );
		await assert.rejects(
			fetchPinned( pinned, dir ),
			/doesn't match its pinned hash/
		);
	} ) );
