import assert from 'node:assert/strict';
import { basename, resolve } from 'node:path';
import test from 'node:test';

import {
	BASE_PHP_EXTENSIONS,
	caddyPlatformName,
	frankenPlatformName,
	installPhp,
	output,
	phpExtensions,
	phpRuntimeDescriptor,
	requiredPhpModules,
	run,
	verifyPhp,
} from './install-runtime.mjs';
import { PHP_SOURCE, PHP_VERSION, SPC_VERSION } from './downloads.mjs';

const TEST_PHP_VERSION = PHP_VERSION;
const TEST_SPC_VERSION = SPC_VERSION;
const TEST_EXTENSIONS = phpExtensions( false );
const TEST_RUNTIME_OPTIONS = {
	phpVersion: TEST_PHP_VERSION,
	spcVersion: TEST_SPC_VERSION,
	withApcu: false,
	withJit: false,
};

function phpOutput( {
	version = TEST_PHP_VERSION,
	extensions = TEST_EXTENSIONS,
	gd = { 'JPEG Support': true, 'WebP Support': true },
} = {} ) {
	const modules = requiredPhpModules( extensions ).join( '\n' );

	return ( command, args ) => {
		assert.match( command, /php(?:\.exe)?$/ );
		if ( args[ 0 ] === '-r' && args[ 1 ].includes( 'PHP_VERSION' ) ) {
			return version;
		}
		if ( args[ 0 ] === '-r' && args[ 1 ].includes( 'gd_info' ) ) {
			return JSON.stringify( gd );
		}
		if ( args[ 0 ] === '-m' ) {
			return modules;
		}
		if ( args[ 0 ] === '-v' ) {
			return `PHP ${ version }`;
		}
		if (
			args.some( ( argument ) =>
				argument.includes( 'opcache_get_status' )
			)
		) {
			return JSON.stringify( { enabled: true } );
		}
		throw new Error( `Unexpected PHP arguments: ${ args.join( ' ' ) }` );
	};
}

function fakeDependencies( { files = [], getOutput = phpOutput() } = {} ) {
	const existing = new Set( files );
	const calls = {
		chmod: [],
		copyFile: [],
		downloads: [],
		logs: [],
		mkdir: [],
		output: [],
		run: [],
		checkHash: [],
		writeFile: [],
	};

	return {
		calls,
		dependencies: {
			exists: ( path ) => existing.has( path ),
			mkdir: ( path, options ) => calls.mkdir.push( { path, options } ),
			copyFile: ( source, destination ) => {
				calls.copyFile.push( { source, destination } );
				existing.add( destination );
			},
			chmod: ( path, mode ) => calls.chmod.push( { path, mode } ),
			fetchPinned: async ( { url }, dir ) => {
				const destination = resolve( dir, basename( url ) );
				calls.downloads.push( { url, destination } );
				existing.add( destination );
				return destination;
			},
			checkHash: ( pinned, file ) =>
				calls.checkHash.push( { pinned, file } ),
			writeFile: ( path, content ) =>
				calls.writeFile.push( { path, content } ),
			run: ( command, args, options ) =>
				calls.run.push( { command, args, options } ),
			output: ( command, args ) => {
				calls.output.push( { command, args } );
				return getOutput( command, args );
			},
			log: ( message ) => calls.logs.push( message ),
		},
	};
}

test( 'macOS keeps its existing SPC assets and paths', () => {
	assert.deepEqual( phpRuntimeDescriptor( 'darwin', 'arm64' ), {
		key: 'macos-aarch64',
		spcAsset: 'spc-macos-aarch64.tar.gz',
		spcExecutable: 'spc',
		builtPhp: 'buildroot/bin/php',
		runtimePhp: 'php',
		spcArch: 'aarch64',
		archive: true,
	} );
	assert.deepEqual( phpRuntimeDescriptor( 'darwin', 'x64' ), {
		key: 'macos-x86_64',
		spcAsset: 'spc-macos-x86_64.tar.gz',
		spcExecutable: 'spc',
		builtPhp: 'buildroot/bin/php',
		runtimePhp: 'php',
		spcArch: 'x86_64',
		archive: true,
	} );
} );

test( 'Windows uses native executable names', () => {
	assert.deepEqual( phpRuntimeDescriptor( 'win32', 'x64' ), {
		key: 'windows-x64',
		spcAsset: 'spc-windows-x64.exe',
		spcExecutable: 'spc.exe',
		builtPhp: 'buildroot/bin/php.exe',
		runtimePhp: 'php.exe',
		spcArch: null,
		archive: false,
	} );
} );

test( 'unsupported platforms and architectures fail before setup starts', () => {
	assert.throws(
		() => phpRuntimeDescriptor( 'win32', 'arm64' ),
		/Unsupported Windows architecture: arm64/
	);
	assert.throws(
		() => phpRuntimeDescriptor( 'linux', 'x64' ),
		/only supports macOS and Windows/
	);
} );

test( 'FrankenPHP and Caddy are still macOS-only', () => {
	assert.equal( frankenPlatformName( 'darwin', 'arm64' ), 'mac-arm64' );
	assert.equal( caddyPlatformName( 'darwin', 'x64' ), 'mac_amd64' );
	assert.throws(
		() => frankenPlatformName( 'win32', 'x64' ),
		/only supports macOS/
	);
	assert.throws(
		() => caddyPlatformName( 'win32', 'x64' ),
		/only supports macOS/
	);
} );

test( 'spawn errors surface unchanged', () => {
	const spawnError = Object.assign( new Error( 'spawn missing ENOENT' ), {
		code: 'ENOENT',
	} );
	const spawn = () => ( { error: spawnError, status: null } );

	assert.throws(
		() => run( 'missing', [], {}, spawn ),
		( error ) => {
			assert.equal( error, spawnError );
			return true;
		}
	);
	assert.throws(
		() => output( 'missing', [], spawn ),
		( error ) => {
			assert.equal( error, spawnError );
			return true;
		}
	);
} );

test( 'PHP verifies every extension it compiles', () => {
	const extensions = phpExtensions( true );
	const modules = requiredPhpModules( extensions );

	assert.equal( extensions.length, BASE_PHP_EXTENSIONS.length + 1 );
	assert.equal( modules.length, extensions.length );
	assert.equal( modules[ extensions.indexOf( 'opcache' ) ], 'zend opcache' );
	assert.ok( modules.includes( 'zlib' ) );
	assert.ok( modules.includes( 'bcmath' ) );
	assert.ok( modules.includes( 'bz2' ) );
	assert.ok( modules.includes( 'calendar' ) );
	assert.ok( modules.includes( 'exif' ) );
	assert.ok( modules.includes( 'apcu' ) );
} );

test( 'PHP rejects any version but the pinned one', () => {
	for ( const version of [ '8.4.29', '8.5.12', '8.5.15' ] ) {
		assert.throws(
			() =>
				verifyPhp( '/runtime/php', {
					phpVersion: TEST_PHP_VERSION,
					getOutput: phpOutput( { version } ),
					log: () => {},
				} ),
			{
				message: new RegExp(
					`Bundled PHP is ${ version }, but this build needs PHP ${ TEST_PHP_VERSION }`
				),
			}
		);
	}
} );

test( 'PHP fails verification when a compiled module is missing', () => {
	const extensions = phpExtensions( true );
	const withoutBcmath = extensions.filter(
		( extension ) => extension !== 'bcmath'
	);

	assert.throws(
		() =>
			verifyPhp( '/runtime/php', {
				extensions,
				phpVersion: TEST_PHP_VERSION,
				withJit: false,
				getOutput: phpOutput( { extensions: withoutBcmath } ),
				log: () => {},
			} ),
		/missing the bcmath module/
	);
	assert.doesNotThrow( () =>
		verifyPhp( '/runtime/php', {
			extensions,
			phpVersion: TEST_PHP_VERSION,
			withJit: true,
			getOutput: phpOutput( { extensions } ),
			log: () => {},
		} )
	);
} );

test( 'PHP fails verification when GD lacks a photo format', () => {
	for ( const format of [ 'JPEG', 'WebP' ] ) {
		const gd = { 'JPEG Support': true, 'WebP Support': true };
		gd[ `${ format } Support` ] = false;
		assert.throws(
			() =>
				verifyPhp( '/runtime/php', {
					extensions: TEST_EXTENSIONS,
					phpVersion: TEST_PHP_VERSION,
					withJit: false,
					getOutput: phpOutput( { gd } ),
					log: () => {},
				} ),
			new RegExp( `can't process ${ format } images` )
		);
	}
} );

test( 'Windows copies SPC directly and skips Unix-only setup', async () => {
	const root = resolve( 'test-runtime-windows' );
	const binDir = resolve( root, 'runtime/bin' );
	const cacheDir = resolve( root, '.runtime-cache' );
	const spcDir = resolve(
		cacheDir,
		`spc-build-${ TEST_SPC_VERSION }-php-${ TEST_PHP_VERSION }`
	);
	const spcDownload = resolve( cacheDir, 'spc-windows-x64.exe' );
	const spcBin = resolve( spcDir, 'spc.exe' );
	const builtPhp = resolve( spcDir, 'buildroot/bin/php.exe' );
	const dest = resolve( binDir, 'php.exe' );
	const { calls, dependencies } = fakeDependencies();

	await installPhp(
		{ force: false, rebuild: false },
		{
			...TEST_RUNTIME_OPTIONS,
			platform: 'win32',
			arch: 'x64',
			binDir,
			cacheDir,
			dependencies,
		}
	);

	assert.deepEqual( calls.downloads, [
		{
			url: `https://github.com/crazywhalecc/static-php-cli/releases/download/${ TEST_SPC_VERSION }/spc-windows-x64.exe`,
			destination: spcDownload,
		},
	] );
	assert.deepEqual( calls.copyFile, [
		{ source: spcDownload, destination: spcBin },
		{ source: builtPhp, destination: dest },
	] );
	assert.deepEqual( calls.chmod, [] );
	assert.deepEqual(
		calls.run.map( ( call ) => [ call.command, ...call.args ] ),
		[
			[ spcBin, 'doctor', '--auto-fix' ],
			[
				spcBin,
				'download',
				`--for-extensions=${ TEST_EXTENSIONS.join( ',' ) }`,
				`--with-php=${ TEST_PHP_VERSION }`,
				'--prefer-pre-built',
				'--retry=2',
			],
			[
				spcBin,
				'build',
				TEST_EXTENSIONS.join( ',' ),
				'--with-libs=libjpeg,libwebp',
				'--build-cli',
				'--disable-opcache-jit',
				'-I',
				'opcache.enable_cli=1',
				'-I',
				'opcache.validate_timestamps=0',
				'-I',
				'pcre.jit=1',
			],
		]
	);
	assert.deepEqual( calls.checkHash, [
		{
			pinned: PHP_SOURCE,
			file: resolve(
				spcDir,
				`downloads/php-${ TEST_PHP_VERSION }.tar.xz`
			),
		},
	] );
	assert.ok( calls.run.every( ( call ) => call.options.cwd === spcDir ) );
	assert.equal(
		calls.run.some( ( call ) => call.command === 'tar' ),
		false
	);
	assert.equal( calls.output[ 0 ].command, dest );
} );

test( 'Windows skips doctor when PHP is already built', async () => {
	const root = resolve( 'test-runtime-windows-built' );
	const binDir = resolve( root, 'runtime/bin' );
	const cacheDir = resolve( root, '.runtime-cache' );
	const spcDir = resolve(
		cacheDir,
		`spc-build-${ TEST_SPC_VERSION }-php-${ TEST_PHP_VERSION }`
	);
	const spcBin = resolve( spcDir, 'spc.exe' );
	const builtPhp = resolve( spcDir, 'buildroot/bin/php.exe' );
	const dest = resolve( binDir, 'php.exe' );
	const { calls, dependencies } = fakeDependencies( {
		files: [ spcBin, builtPhp ],
	} );

	await installPhp(
		{ force: false, rebuild: false },
		{
			...TEST_RUNTIME_OPTIONS,
			platform: 'win32',
			arch: 'x64',
			binDir,
			cacheDir,
			dependencies,
		}
	);

	assert.deepEqual( calls.run, [] );
	assert.deepEqual( calls.copyFile, [
		{ source: builtPhp, destination: dest },
	] );
} );

test( 'Windows verifies cached PHP before reusing it', async () => {
	const root = resolve( 'test-runtime-windows-cached' );
	const binDir = resolve( root, 'runtime/bin' );
	const cacheDir = resolve( root, '.runtime-cache' );
	const dest = resolve( binDir, 'php.exe' );
	const { calls, dependencies } = fakeDependencies( { files: [ dest ] } );

	await installPhp(
		{ force: false, rebuild: false },
		{
			...TEST_RUNTIME_OPTIONS,
			platform: 'win32',
			arch: 'x64',
			binDir,
			cacheDir,
			dependencies,
		}
	);

	assert.deepEqual( calls.downloads, [] );
	assert.deepEqual( calls.copyFile, [] );
	assert.deepEqual( calls.run, [] );
	assert.deepEqual(
		calls.output.map( ( call ) => call.args[ 0 ] ),
		[ '-r', '-m', '-r', '-v' ]
	);
} );

test( 'macOS builds PHP only from pinned downloads', async () => {
	const root = resolve( 'test-runtime-macos' );
	const binDir = resolve( root, 'runtime/bin' );
	const cacheDir = resolve( root, '.runtime-cache' );
	const spcDir = resolve(
		cacheDir,
		`spc-build-${ TEST_SPC_VERSION }-php-${ TEST_PHP_VERSION }`
	);
	const spcDownload = resolve( cacheDir, 'spc-macos-aarch64.tar.gz' );
	const spcBin = resolve( spcDir, 'spc' );
	const dest = resolve( binDir, 'php' );
	const { calls, dependencies } = fakeDependencies();

	await installPhp(
		{ force: false, rebuild: false },
		{
			...TEST_RUNTIME_OPTIONS,
			platform: 'darwin',
			arch: 'arm64',
			binDir,
			cacheDir,
			dependencies,
		}
	);

	assert.deepEqual( calls.downloads[ 0 ], {
		url: `https://github.com/crazywhalecc/static-php-cli/releases/download/${ TEST_SPC_VERSION }/spc-macos-aarch64.tar.gz`,
		destination: spcDownload,
	} );
	assert.deepEqual( calls.run[ 0 ], {
		command: 'tar',
		args: [ '-xzf', spcDownload, '-C', spcDir ],
		options: undefined,
	} );
	assert.deepEqual(
		calls.run
			.filter( ( call ) => call.command === spcBin )
			.map( ( call ) => call.args[ 0 ] ),
		[ 'build' ]
	);

	const [ lockFile ] = calls.writeFile;
	assert.equal( lockFile.path, resolve( spcDir, 'downloads/.lock.json' ) );
	const lock = JSON.parse( lockFile.content );
	assert.deepEqual( lock[ 'php-src' ], {
		source_type: 'archive',
		filename: `php-${ TEST_PHP_VERSION }.tar.xz`,
		move_path: null,
		lock_as: 1,
	} );
	assert.equal( lock.openssl.lock_as, 1 );
	assert.equal( lock.sqlite.lock_as, 1 );
	assert.equal( lock.libjpeg.lock_as, 1 );
	assert.equal( lock[ 'libwebp-Darwin-aarch64--default' ].lock_as, 2 );
	assert.equal( 'apcu' in lock, false );
	assert.deepEqual( calls.chmod, [
		{ path: spcBin, mode: 0o755 },
		{ path: dest, mode: 0o755 },
	] );
} );
