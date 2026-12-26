#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import {
	chmodSync,
	copyFileSync,
	existsSync,
	mkdirSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	APCU_SOURCE,
	CADDY,
	CADDY_VERSION,
	checkHash,
	fetchPinned,
	FRANKENPHP,
	MICRO_SOURCE,
	PHP_LIBRARY_SOURCES,
	PHP_PREBUILT_LIBRARIES,
	PHP_SOURCE,
	PHP_VERSION,
	SPC,
	SPC_VERSION,
} from './downloads.mjs';

const __dirname = dirname( fileURLToPath( import.meta.url ) );
const DESKTOP_DIR = resolve( __dirname, '..' );
const BIN_DIR = resolve( DESKTOP_DIR, 'runtime/bin' );
const CACHE_DIR = resolve( DESKTOP_DIR, '.runtime-cache' );

function isEnabled( value ) {
	return [ '1', 'true', 'yes', 'on' ].includes(
		String( value || '' ).toLowerCase()
	);
}

const PHP_EXPERIMENTAL = isEnabled(
	process.env.CORTEXT_STATIC_PHP_EXPERIMENTAL
);
const PHP_WITH_APCU =
	PHP_EXPERIMENTAL || isEnabled( process.env.CORTEXT_STATIC_PHP_APCU );
const PHP_WITH_JIT =
	PHP_EXPERIMENTAL || isEnabled( process.env.CORTEXT_STATIC_PHP_JIT );

export const BASE_PHP_EXTENSIONS = [
	'opcache',
	'pdo',
	'pdo_sqlite',
	'sqlite3',
	'mbstring',
	'curl',
	'openssl',
	'zip',
	'zlib',
	'gd',
	'xml',
	'dom',
	'simplexml',
	'xmlreader',
	'xmlwriter',
	'phar',
	'session',
	'tokenizer',
	'fileinfo',
	'filter',
	'ctype',
	'iconv',
	'bcmath',
	'bz2',
	'calendar',
	'exif',
];

// GD compiles without these unless they are asked for, and WordPress then
// refuses to upload those images.
const GD_LIBRARIES = [ 'libjpeg', 'libwebp' ];
const GD_FORMATS = [ 'JPEG', 'WebP' ];

// static-php-cli passes --with-pic and --enable-pic to every library, and
// SQLite's configure script stops at options it doesn't know. Code for macOS is
// position-independent without them.
const SQLITE_PATCH = `<?php
if ( patch_point() === 'before-library[sqlite]-build' ) {
	$configure = SOURCE_PATH . '/sqlite/configure';
	$options   = '--disable-shared --disable-readline "--prefix=' . BUILD_ROOT_PATH . '"';
	file_put_contents( $configure, str_replace( '"$@"', $options, file_get_contents( $configure ) ) );
}
`;

export function phpExtensions( withApcu = PHP_WITH_APCU ) {
	const extensions = [ ...BASE_PHP_EXTENSIONS ];
	if ( withApcu ) {
		extensions.push( 'apcu' );
	}
	return extensions;
}

function readOptions() {
	const options = {
		runtime: process.argv[ 2 ],
		force: process.argv.includes( '--force' ),
		rebuild: process.argv.includes( '--rebuild' ),
	};

	if (
		! options.runtime ||
		[ '-h', '--help', 'help' ].includes( options.runtime )
	) {
		console.log(
			[
				'Usage: node scripts/install-runtime.mjs <php|franken|caddy> [--force] [--rebuild]',
				'',
				'Examples:',
				'  npm --prefix apps/desktop run runtime:php',
				'  npm --prefix apps/desktop run runtime:franken',
				'  npm --prefix apps/desktop run runtime:caddy',
			].join( '\n' )
		);
		process.exit( options.runtime ? 0 : 1 );
	}

	return options;
}

export function phpRuntimeDescriptor(
	platform = process.platform,
	arch = process.arch
) {
	if ( platform === 'darwin' ) {
		if ( arch === 'arm64' ) {
			return {
				key: 'macos-aarch64',
				spcAsset: 'spc-macos-aarch64.tar.gz',
				spcExecutable: 'spc',
				builtPhp: 'buildroot/bin/php',
				runtimePhp: 'php',
				spcArch: 'aarch64',
				archive: true,
			};
		}
		if ( arch === 'x64' ) {
			return {
				key: 'macos-x86_64',
				spcAsset: 'spc-macos-x86_64.tar.gz',
				spcExecutable: 'spc',
				builtPhp: 'buildroot/bin/php',
				runtimePhp: 'php',
				spcArch: 'x86_64',
				archive: true,
			};
		}
		throw new Error( `Unsupported macOS architecture: ${ arch }.` );
	}

	if ( platform === 'win32' ) {
		if ( arch === 'x64' ) {
			return {
				key: 'windows-x64',
				spcAsset: 'spc-windows-x64.exe',
				spcExecutable: 'spc.exe',
				builtPhp: 'buildroot/bin/php.exe',
				runtimePhp: 'php.exe',
				spcArch: null,
				archive: false,
			};
		}
		throw new Error( `Unsupported Windows architecture: ${ arch }.` );
	}

	throw new Error(
		`Bundled PHP only supports macOS and Windows, not ${ platform }.`
	);
}

function macPlatformKey( platform = process.platform, arch = process.arch ) {
	if ( platform !== 'darwin' ) {
		throw new Error(
			`This runtime only supports macOS, not ${ platform }.`
		);
	}
	return phpRuntimeDescriptor( platform, arch ).key;
}

export function frankenPlatformName(
	platform = process.platform,
	arch = process.arch
) {
	return macPlatformKey( platform, arch ) === 'macos-aarch64'
		? 'mac-arm64'
		: 'mac-x86_64';
}

export function caddyPlatformName(
	platform = process.platform,
	arch = process.arch
) {
	return macPlatformKey( platform, arch ) === 'macos-aarch64'
		? 'mac_arm64'
		: 'mac_amd64';
}

export function run( command, args, options = {}, spawn = spawnSync ) {
	const result = spawn( command, args, {
		stdio: 'inherit',
		...options,
	} );
	if ( result.error ) {
		throw result.error;
	}
	if ( result.status !== 0 ) {
		throw new Error(
			`${ command } ${ args.join( ' ' ) } failed with exit code ${
				result.status
			}`
		);
	}
}

export function output( command, args, spawn = spawnSync ) {
	const result = spawn( command, args, {
		encoding: 'utf8',
		stdio: [ 'ignore', 'pipe', 'pipe' ],
	} );
	if ( result.error ) {
		throw result.error;
	}
	if ( result.status !== 0 ) {
		throw new Error(
			`${ command } ${ args.join( ' ' ) } failed: ${
				result.stderr || result.stdout
			}`
		);
	}
	return ( result.stdout || result.stderr ).trim();
}

function installExecutable(
	src,
	dest,
	force,
	{ makeExecutable = true, dependencies = {} } = {}
) {
	const {
		exists = existsSync,
		mkdir = mkdirSync,
		copyFile = copyFileSync,
		chmod = chmodSync,
		log = console.log,
	} = dependencies;

	if ( exists( dest ) && ! force ) {
		log( `[runtime] ${ dest } already exists. Use --force to replace it.` );
		return false;
	}
	mkdir( dirname( dest ), { recursive: true } );
	copyFile( src, dest );
	if ( makeExecutable ) {
		chmod( dest, 0o755 );
	}
	log( `[runtime] Installed ${ dest }` );
	return true;
}

async function installFranken( options ) {
	const platformName = frankenPlatformName();
	const dest = resolve( BIN_DIR, 'frankenphp' );
	if ( existsSync( dest ) && ! options.force ) {
		console.log(
			`[runtime] ${ dest } already exists. Use --force to replace it.`
		);
		console.log( output( dest, [ 'version' ] ).split( '\n' )[ 0 ] );
		return;
	}

	const cachePath = await fetchPinned(
		FRANKENPHP[ platformName ],
		CACHE_DIR
	);
	installExecutable( cachePath, dest, options.force );
	console.log( output( dest, [ 'version' ] ).split( '\n' )[ 0 ] );
}

async function installCaddy( options ) {
	const platformName = caddyPlatformName();
	const dest = resolve( BIN_DIR, 'caddy' );
	if ( existsSync( dest ) && ! options.force ) {
		console.log(
			`[runtime] ${ dest } already exists. Use --force to replace it.`
		);
		console.log( output( dest, [ 'version' ] ).split( '\n' )[ 0 ] );
		return;
	}

	const archive = await fetchPinned( CADDY[ platformName ], CACHE_DIR );
	const extractDir = resolve(
		CACHE_DIR,
		`caddy-${ CADDY_VERSION }-${ platformName }`
	);
	const extracted = resolve( extractDir, 'caddy' );

	if ( ! existsSync( extracted ) || options.force ) {
		rmSync( extractDir, { recursive: true, force: true } );
		mkdirSync( extractDir, { recursive: true } );
		run( 'tar', [ '-xzf', archive, '-C', extractDir ] );
	}
	installExecutable( extracted, dest, options.force );
	console.log( output( dest, [ 'version' ] ).split( '\n' )[ 0 ] );
}

export function requiredPhpModules( extensions = phpExtensions() ) {
	return extensions.map( ( extension ) =>
		extension === 'opcache' ? 'zend opcache' : extension.toLowerCase()
	);
}

export function verifyPhp(
	phpBin,
	{
		phpVersion = PHP_VERSION,
		extensions = phpExtensions(),
		withJit = PHP_WITH_JIT,
		getOutput = output,
		log = console.log,
	} = {}
) {
	const actualVersion = getOutput( phpBin, [ '-r', 'echo PHP_VERSION;' ] );
	if ( actualVersion !== phpVersion ) {
		throw new Error(
			`Bundled PHP is ${ actualVersion }, but this build needs PHP ${ phpVersion }. Run runtime:php with --force to rebuild it.`
		);
	}

	const modules = getOutput( phpBin, [ '-m' ] )
		.split( '\n' )
		.map( ( module ) => module.trim().toLowerCase() );

	for ( const required of requiredPhpModules( extensions ) ) {
		if ( ! modules.includes( required ) ) {
			throw new Error(
				`Bundled PHP is missing the ${ required } module.`
			);
		}
	}

	const gd = JSON.parse(
		getOutput( phpBin, [ '-r', 'echo json_encode(gd_info());' ] )
	);
	for ( const format of GD_FORMATS ) {
		if ( gd[ `${ format } Support` ] !== true ) {
			throw new Error(
				`Bundled PHP can't process ${ format } images. Run runtime:php with --force --rebuild to rebuild it.`
			);
		}
	}

	if ( withJit ) {
		const jit = getOutput( phpBin, [
			'-d',
			'opcache.enable_cli=1',
			'-d',
			'opcache.jit_buffer_size=16M',
			'-d',
			'opcache.jit=tracing',
			'-r',
			"echo json_encode(opcache_get_status(false)['jit'] ?? null);",
		] );
		const parsed = JSON.parse( jit || 'null' );
		if ( ! parsed || parsed.enabled !== true ) {
			throw new Error(
				'OPcache JIT is not enabled in the bundled PHP runtime.'
			);
		}
	}

	log( getOutput( phpBin, [ '-v' ] ).split( '\n' )[ 0 ] );
}

// `spc download` takes the latest release of every library without checking it.
// Put the pinned files where it would have left them, with the lock file that
// `spc build` reads. In it, 1 means source code and 2 a compiled library.
async function preparePinnedSources( spcDir, arch, extensions, deps ) {
	const downloadsDir = resolve( spcDir, 'downloads' );
	const { 'pkg-config': pkgConfig, ...prebuilt } =
		PHP_PREBUILT_LIBRARIES[ arch ];
	const lock = {};
	const add = async ( lockName, pinned, lockAs, movePath = null ) => {
		lock[ lockName ] = {
			source_type: 'archive',
			filename: basename(
				await deps.fetchPinned( pinned, downloadsDir )
			),
			move_path: movePath,
			lock_as: lockAs,
		};
	};

	await Promise.all( [
		add( 'php-src', PHP_SOURCE, 1 ),
		add( 'micro', MICRO_SOURCE, 1, 'php-src/sapi/micro' ),
		...Object.entries( PHP_LIBRARY_SOURCES ).map( ( [ name, pinned ] ) =>
			add( name, pinned, 1 )
		),
		...Object.entries( prebuilt ).map( ( [ name, pinned ] ) =>
			add( `${ name }-Darwin-${ arch }--default`, pinned, 2 )
		),
	] );
	if ( extensions.includes( 'apcu' ) ) {
		await add( 'apcu', APCU_SOURCE, 1, 'php-src/ext/apcu' );
	}
	deps.writeFile(
		resolve( downloadsDir, '.lock.json' ),
		JSON.stringify( lock, null, '\t' )
	);

	const packageDir = resolve( spcDir, `pkgroot/${ arch }-darwin` );
	const pkgConfigArchive = await deps.fetchPinned( pkgConfig, downloadsDir );
	deps.mkdir( packageDir, { recursive: true } );
	deps.run( 'tar', [
		'-xf',
		pkgConfigArchive,
		'-C',
		packageDir,
		'--strip-components',
		'1',
	] );
}

export async function installPhp(
	options,
	{
		platform = process.platform,
		arch = process.arch,
		phpVersion = PHP_VERSION,
		spcVersion = SPC_VERSION,
		withApcu = PHP_WITH_APCU,
		withJit = PHP_WITH_JIT,
		binDir = BIN_DIR,
		cacheDir = CACHE_DIR,
		dependencies = {},
	} = {}
) {
	const descriptor = phpRuntimeDescriptor( platform, arch );
	const deps = {
		exists: existsSync,
		mkdir: mkdirSync,
		copyFile: copyFileSync,
		chmod: chmodSync,
		writeFile: writeFileSync,
		fetchPinned,
		checkHash,
		run,
		output,
		log: console.log,
		...dependencies,
	};
	const extensions = phpExtensions( withApcu );
	const dest = resolve( binDir, descriptor.runtimePhp );

	if ( deps.exists( dest ) && ! options.force ) {
		deps.log(
			`[runtime] ${ dest } already exists. Use --force to replace it.`
		);
		verifyPhp( dest, {
			phpVersion,
			extensions,
			withJit,
			getOutput: deps.output,
			log: deps.log,
		} );
		return;
	}

	const spcDir = resolve(
		cacheDir,
		`spc-build-${ spcVersion }-php-${ phpVersion }`
	);
	const spcBin = resolve( spcDir, descriptor.spcExecutable );
	const builtPhp = resolve( spcDir, descriptor.builtPhp );

	const spcDownload = await deps.fetchPinned(
		SPC[ descriptor.spcAsset ],
		cacheDir
	);
	if ( ! deps.exists( spcBin ) ) {
		deps.mkdir( spcDir, { recursive: true } );
		if ( descriptor.archive ) {
			deps.run( 'tar', [ '-xzf', spcDownload, '-C', spcDir ] );
			deps.chmod( spcBin, 0o755 );
		} else {
			deps.copyFile( spcDownload, spcBin );
		}
	}

	if ( ! deps.exists( builtPhp ) || options.rebuild ) {
		const extensionList = extensions.join( ',' );
		const buildArgs = [
			'build',
			extensionList,
			`--with-libs=${ GD_LIBRARIES.join( ',' ) }`,
			'--build-cli',
		];

		if ( ! withJit ) {
			buildArgs.push( '--disable-opcache-jit' );
		}

		buildArgs.push(
			'-I',
			'opcache.enable_cli=1',
			'-I',
			'opcache.validate_timestamps=0',
			'-I',
			'pcre.jit=1'
		);

		if ( descriptor.spcArch ) {
			await preparePinnedSources(
				spcDir,
				descriptor.spcArch,
				extensions,
				deps
			);
			const sqlitePatch = resolve( spcDir, 'sqlite-patch.php' );
			deps.writeFile( sqlitePatch, SQLITE_PATCH );
			buildArgs.push( `--with-added-patch=${ sqlitePatch }` );
		} else {
			// static-php-cli picks the Windows libraries and tools itself, so only
			// PHP is pinned there.
			deps.run( spcBin, [ 'doctor', '--auto-fix' ], { cwd: spcDir } );
			deps.run(
				spcBin,
				[
					'download',
					`--for-extensions=${ extensionList }`,
					`--with-php=${ phpVersion }`,
					'--prefer-pre-built',
					'--retry=2',
				],
				{ cwd: spcDir }
			);
			deps.checkHash(
				PHP_SOURCE,
				resolve( spcDir, 'downloads', basename( PHP_SOURCE.url ) )
			);
		}
		deps.run( spcBin, buildArgs, { cwd: spcDir } );
	}

	installExecutable( builtPhp, dest, true, {
		makeExecutable: descriptor.archive,
		dependencies: deps,
	} );
	verifyPhp( dest, {
		phpVersion,
		extensions,
		withJit,
		getOutput: deps.output,
		log: deps.log,
	} );
}

export async function main() {
	const options = readOptions();
	if ( options.runtime === 'php' ) {
		await installPhp( options );
	} else if ( options.runtime === 'franken' ) {
		await installFranken( options );
	} else if ( options.runtime === 'caddy' ) {
		await installCaddy( options );
	} else {
		throw new Error(
			`Unknown runtime "${ options.runtime }". Expected php, franken, or caddy.`
		);
	}
}

if (
	process.argv[ 1 ] &&
	resolve( process.argv[ 1 ] ) === fileURLToPath( import.meta.url )
) {
	main().catch( ( err ) => {
		console.error( `[runtime] ${ err.message }` );
		process.exitCode = 1;
	} );
}
