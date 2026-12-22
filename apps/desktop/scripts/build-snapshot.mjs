#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import {
	cpSync,
	createWriteStream,
	existsSync,
	mkdirSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import https from 'node:https';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import archiveHelpers from '../lib/archive.js';
import executableHelpers from '../lib/executable.js';
import { snapshotSeedCommands } from './seed-commands.mjs';
import { buildWpConfig, randomSalt } from './wp-config.mjs';
import zipHelpers from './zip.js';

const { extractZip } = archiveHelpers;
const { bundledRuntimeExecutable, findExecutable } = executableHelpers;
const { zipDirectory } = zipHelpers;
const __dirname = dirname( fileURLToPath( import.meta.url ) );
const DESKTOP_DIR = resolve( __dirname, '..' );
const REPO_ROOT = resolve( DESKTOP_DIR, '..', '..' );
const WORK_DIR = resolve( DESKTOP_DIR, '.snapshot-work' );
const CACHE_DIR = resolve( DESKTOP_DIR, '.snapshot-cache' );
const STAGED_PLUGIN = resolve( WORK_DIR, 'cortext' );
const SITE_DIR = resolve( WORK_DIR, 'wordpress' );
const RUNTIME_DIR = resolve( DESKTOP_DIR, 'runtime' );
const OUTFILE = resolve( DESKTOP_DIR, 'snapshot.zip' );

const WP_VERSION = '7.2';
const WP_DOWNLOAD_URL = `https://wordpress.org/wordpress-${ WP_VERSION }.zip`;
const SQLITE_PLUGIN_URL =
	'https://downloads.wordpress.org/plugin/sqlite-database-integration.latest-stable.zip';
const WP_CLI_PHAR_URL =
	'https://raw.githubusercontent.com/wp-cli/builds/gh-pages/phar/wp-cli.phar';

// The Gutenberg plugin carries the experimental real-time collaboration engine
// (the `_crdt_document` CRDT layer the desktop sync merges). 23.4.0 is the first
// release with the dedicated `wp-sync/v1/save` endpoint. Pinned for reproducible
// builds; bundling can be turned off with CORTEXT_DESKTOP_RTC=0.
const GUTENBERG_VERSION = '23.4.0';
const GUTENBERG_PLUGIN_URL = `https://downloads.wordpress.org/plugin/gutenberg.${ GUTENBERG_VERSION }.zip`;
const BUNDLE_GUTENBERG = ! [ '0', 'false', 'no', 'off' ].includes(
	String( process.env.CORTEXT_DESKTOP_RTC || '' ).toLowerCase()
);

const PLUGIN_INCLUDES = [
	'cortext.php',
	'readme.txt',
	'LICENSE',
	'includes',
	'assets/brand',
	'assets/fonts',
	'build',
	'palettes',
	'templates',
	'src/blocks',
	'seed-assets',
	'vendor',
];

// Pass arguments directly so paths with spaces behave consistently on macOS
// and Windows.
function run( command, args, options = {} ) {
	const result = spawnSync( command, args, {
		stdio: 'inherit',
		...options,
	} );
	if ( result.error ) {
		throw result.error;
	}
	if ( result.status !== 0 ) {
		throw new Error(
			`${ command } ${ args.join( ' ' ) } failed with ${
				result.signal
					? `signal ${ result.signal }`
					: `exit code ${ result.status }`
			}.`
		);
	}
}

function resolvePhpBin() {
	const configured = process.env.CORTEXT_PHP_BIN;
	if ( configured ) {
		const resolved = findExecutable( configured );
		if ( resolved ) {
			return resolved;
		}
		throw new Error(
			`CORTEXT_PHP_BIN does not point to an executable: ${ configured }`
		);
	}
	const bundled = bundledRuntimeExecutable( DESKTOP_DIR, 'php' );
	if ( existsSync( bundled ) ) {
		return bundled;
	}
	const fromPath = findExecutable( 'php' );
	if ( fromPath ) {
		return fromPath;
	}
	const bundledHint = bundledRuntimeExecutable( 'apps/desktop', 'php' );
	throw new Error(
		`PHP was not found. Install PHP 8.1+, set CORTEXT_PHP_BIN, or include ${ bundledHint } in the app bundle.`
	);
}

function downloadFile( url, dest ) {
	return new Promise( ( resolveDownload, rejectDownload ) => {
		const file = createWriteStream( dest );
		https
			.get( url, ( response ) => {
				if (
					response.statusCode === 301 ||
					response.statusCode === 302
				) {
					downloadFile( response.headers.location, dest ).then(
						resolveDownload,
						rejectDownload
					);
					return;
				}
				if ( response.statusCode !== 200 ) {
					rejectDownload(
						new Error(
							`Download failed: ${ url } returned ${ response.statusCode }`
						)
					);
					return;
				}
				response.pipe( file );
				file.on( 'finish', () =>
					file.close( () => resolveDownload() )
				);
			} )
			.on( 'error', rejectDownload );
	} );
}

async function ensureCachedDownload( url, cachePath ) {
	if ( existsSync( cachePath ) ) {
		return cachePath;
	}
	mkdirSync( dirname( cachePath ), { recursive: true } );
	await downloadFile( url, cachePath );
	return cachePath;
}

console.log( '[snapshot] Building plugin assets' );
// npm is a shell script on POSIX and npm.cmd on Windows, so this command still
// needs a shell.
run( 'npm', [ 'run', 'build' ], { cwd: REPO_ROOT, shell: true } );

console.log( '[snapshot] Staging plugin files' );
rmSync( WORK_DIR, { recursive: true, force: true } );
mkdirSync( STAGED_PLUGIN, { recursive: true } );
for ( const entry of PLUGIN_INCLUDES ) {
	const src = resolve( REPO_ROOT, entry );
	if ( ! existsSync( src ) ) {
		continue;
	}
	const dest = resolve( STAGED_PLUGIN, entry );
	mkdirSync( dirname( dest ), { recursive: true } );
	cpSync( src, dest, { recursive: true } );
}

console.log( `[snapshot] Fetching WordPress ${ WP_VERSION }` );
const wpZipPath = resolve( CACHE_DIR, `wordpress-${ WP_VERSION }.zip` );
await ensureCachedDownload( WP_DOWNLOAD_URL, wpZipPath );
await extractZip( wpZipPath, WORK_DIR );
if ( ! existsSync( resolve( SITE_DIR, 'index.php' ) ) ) {
	throw new Error(
		`WordPress extraction failed: index.php is missing from ${ SITE_DIR }.`
	);
}

console.log( '[snapshot] Installing sqlite-database-integration plugin' );
const sqliteZipPath = resolve( CACHE_DIR, 'sqlite-database-integration.zip' );
await ensureCachedDownload( SQLITE_PLUGIN_URL, sqliteZipPath );
const pluginsDir = resolve( SITE_DIR, 'wp-content/plugins' );
await extractZip( sqliteZipPath, pluginsDir );
if (
	! existsSync( resolve( pluginsDir, 'sqlite-database-integration/db.copy' ) )
) {
	throw new Error(
		'sqlite-database-integration plugin extraction failed: db.copy is missing.'
	);
}
cpSync(
	resolve( pluginsDir, 'sqlite-database-integration/db.copy' ),
	resolve( SITE_DIR, 'wp-content/db.php' )
);

if ( BUNDLE_GUTENBERG ) {
	console.log(
		`[snapshot] Installing Gutenberg ${ GUTENBERG_VERSION } (real-time collaboration)`
	);
	const gutenbergZipPath = resolve(
		CACHE_DIR,
		`gutenberg-${ GUTENBERG_VERSION }.zip`
	);
	await ensureCachedDownload( GUTENBERG_PLUGIN_URL, gutenbergZipPath );
	unzipQuiet( gutenbergZipPath, pluginsDir );
	if ( ! existsSync( resolve( pluginsDir, 'gutenberg/gutenberg.php' ) ) ) {
		throw new Error(
			'Gutenberg plugin extraction failed: gutenberg/gutenberg.php not found'
		);
	}
}

console.log( '[snapshot] Installing Cortext plugin' );
cpSync( STAGED_PLUGIN, resolve( pluginsDir, 'cortext' ), { recursive: true } );

console.log(
	'[snapshot] Adding runtime files (router + bootstrap + worker + preload + mu-plugins)'
);
cpSync(
	resolve( RUNTIME_DIR, 'router.php' ),
	resolve( SITE_DIR, 'router.php' )
);
cpSync(
	resolve( RUNTIME_DIR, 'bootstrap.php' ),
	resolve( SITE_DIR, 'cortext-runtime-bootstrap.php' )
);
cpSync(
	resolve( RUNTIME_DIR, 'worker.php' ),
	resolve( SITE_DIR, 'worker.php' )
);
cpSync(
	resolve( RUNTIME_DIR, 'preload.php' ),
	resolve( SITE_DIR, 'cortext-preload.php' )
);
cpSync(
	resolve( RUNTIME_DIR, 'preload-manifest.php' ),
	resolve( SITE_DIR, 'cortext-preload-manifest.php' )
);
const muPluginsDest = resolve( SITE_DIR, 'wp-content/mu-plugins' );
mkdirSync( muPluginsDest, { recursive: true } );
cpSync( resolve( RUNTIME_DIR, 'mu-plugins' ), muPluginsDest, {
	recursive: true,
} );

// Distribution builds keep the desktop auth and update-lock mu-plugins. The
// timing and runtime-probe helpers are only for development and benchmarks.
const IS_DISTRIBUTION = [ '1', 'true', 'yes', 'on' ].includes(
	String( process.env.CORTEXT_DESKTOP_DISTRIBUTION || '' ).toLowerCase()
);
if ( IS_DISTRIBUTION ) {
	for ( const devMuPlugin of [
		'cortext-timing.php',
		'cortext-runtime-probe.php',
	] ) {
		rmSync( resolve( muPluginsDest, devMuPlugin ), { force: true } );
	}
}

console.log( '[snapshot] Writing wp-config.php' );
writeFileSync( resolve( SITE_DIR, 'wp-config.php' ), buildWpConfig() );

console.log( `[snapshot] Fetching wp-cli` );
const wpCliPhar = resolve( CACHE_DIR, 'wp-cli.phar' );
await ensureCachedDownload( WP_CLI_PHAR_URL, wpCliPhar );
const PHP_BIN = resolvePhpBin();

function wpCli( args ) {
	run( PHP_BIN, [ wpCliPhar, `--path=${ SITE_DIR }`, ...args ], {
		env: {
			...process.env,
			CORTEXT_DESKTOP_RUNTIME_ORIGIN: 'http://127.0.0.1:1',
		},
	} );
}

console.log( '[snapshot] Installing WordPress' );
wpCli( [
	'core',
	'install',
	'--url=http://127.0.0.1:1',
	'--title=Cortext',
	'--admin_user=admin',
	`--admin_password=${ randomSalt()
		.replace( /[^A-Za-z0-9]/g, '' )
		.slice( 0, 24 ) }`,
	'--admin_email=admin@example.com',
	'--skip-email',
] );

console.log( '[snapshot] Activating Cortext' );
wpCli( [ 'plugin', 'activate', 'cortext' ] );

if ( BUNDLE_GUTENBERG ) {
	console.log(
		'[snapshot] Activating Gutenberg and enabling real-time collaboration'
	);
	wpCli( [ 'plugin', 'activate', 'gutenberg' ] );
	// The setting defaults to on once the code is present; set it explicitly so
	// the bundled desktop produces CRDT documents the sync can merge.
	wpCli( [ 'option', 'update', 'wp_collaboration_enabled', '1' ] );
}

console.log( '[snapshot] Seeding sample content' );
for ( const seedCommand of snapshotSeedCommands() ) {
	console.log(
		`[snapshot] Running seed command: wp ${ seedCommand.join( ' ' ) }`
	);
	wpCli( seedCommand );
}

console.log( '[snapshot] Zipping site' );
rmSync( OUTFILE, { force: true } );
await zipDirectory( SITE_DIR, OUTFILE, 'wordpress' );
if ( ! existsSync( OUTFILE ) ) {
	throw new Error( `Snapshot file was not created at ${ OUTFILE }.` );
}

console.log( '[snapshot] Cleaning staging dir' );
rmSync( WORK_DIR, { recursive: true, force: true } );

console.log( `[snapshot] Done. Output: ${ OUTFILE }` );
