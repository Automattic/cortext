import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const require = createRequire( import.meta.url );
const {
	createElectronFrameworkSupport,
} = require( 'app-builder-lib/out/electron/ElectronFramework' );
const config = require( '../electron-builder.config.js' );
const { version } = require( 'electron/package.json' );

test( 'electron-builder rejects an Electron download that does not match its hash', async ( t ) => {
	const dir = await mkdtemp( join( tmpdir(), 'cortext-electron-' ) );
	t.after( () => rm( dir, { recursive: true, force: true } ) );
	// 3 is `Bypass`: always download, and leave the machine's cache alone.
	process.env.ELECTRON_DOWNLOAD_CACHE_MODE = '3';
	t.after( () => delete process.env.ELECTRON_DOWNLOAD_CACHE_MODE );
	const downloads = [];
	const packager = {
		appInfo: { type: 'commonjs' },
		config: {
			...config,
			electronVersion: version,
			electronDownload: {
				...config.electronDownload,
				downloader: {
					download: async ( url, path ) => {
						downloads.push( url.split( '/' ).pop() );
						await writeFile( path, 'tampered' );
					},
				},
			},
		},
		info: { getWorkspaceRoot: async () => dir },
	};
	const framework = await createElectronFrameworkSupport(
		packager.config,
		packager
	);

	await assert.rejects(
		framework.prepareApplicationStageDirectory( {
			packager,
			appOutDir: join( dir, 'out' ),
			platformName: 'darwin',
			arch: 'arm64',
			version,
		} ),
		/did not match expected checksum/
	);
	// No hash file from the server.
	assert.deepEqual( downloads, [
		`electron-v${ version }-darwin-arm64.zip`,
	] );
} );
