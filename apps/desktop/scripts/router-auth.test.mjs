import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import runtime from '../lib/runtime.js';

const {
	RUNTIME_AUTH_HEADER,
	RUNTIME_PORT_FIRST,
	RUNTIME_PORT_LAST,
	findAvailablePort,
	startRuntime,
	stopRuntime,
} = runtime;
const AUTH_TOKEN = 'test-runtime-auth-token';
const DESKTOP_DIR = path.resolve(
	path.dirname( fileURLToPath( import.meta.url ) ),
	'..'
);

function makeFixture() {
	const wordpressDir = fs.mkdtempSync(
		path.join( os.tmpdir(), 'cortext-router-auth-' )
	);
	fs.copyFileSync(
		new URL( '../runtime/router.php', import.meta.url ),
		path.join( wordpressDir, 'router.php' )
	);
	fs.copyFileSync(
		new URL( '../runtime/bootstrap.php', import.meta.url ),
		path.join( wordpressDir, 'cortext-runtime-bootstrap.php' )
	);
	fs.writeFileSync(
		path.join( wordpressDir, 'index.php' ),
		"<?php header( 'Content-Type: text/plain' ); echo 'dynamic';"
	);
	fs.writeFileSync( path.join( wordpressDir, 'static.txt' ), 'static' );
	return wordpressDir;
}

function makeUnprotectedFixture() {
	const wordpressDir = fs.mkdtempSync(
		// PHP's -d parser treats an unquoted tilde as INI syntax. Windows CI
		// commonly places temp files below RUNNER~1, so keep that case covered.
		path.join( os.tmpdir(), 'cortext-router-legacy-RUNNER~1-' )
	);
	fs.writeFileSync(
		path.join( wordpressDir, 'router.php' ),
		"<?php header( 'Content-Type: text/plain' ); echo 'legacy';"
	);
	fs.writeFileSync( path.join( wordpressDir, 'index.php' ), 'legacy' );
	fs.writeFileSync(
		path.join( wordpressDir, 'wp-config.php' ),
		"<?php if ( ! defined( 'WP_HOME' ) ) { define( 'WP_HOME', 'http://127.0.0.1:9402' ); } if ( ! defined( 'WP_SITEURL' ) ) { define( 'WP_SITEURL', 'http://127.0.0.1:9402' ); }"
	);
	fs.writeFileSync(
		path.join( wordpressDir, 'origin.php' ),
		"<?php require __DIR__ . '/wp-config.php'; header( 'Content-Type: text/plain' ); echo WP_HOME . \"\\n\" . WP_SITEURL;"
	);
	return wordpressDir;
}

// A throwaway port for fixture servers. Unlike the runtime allocator this is
// free to use the ephemeral range, since nothing here outlives the test.
async function reserveEphemeralPort() {
	const server = net.createServer();
	server.unref();
	server.listen( 0, '127.0.0.1' );
	await once( server, 'listening' );
	const address = server.address();
	assert.notEqual( address, null );
	assert.equal( typeof address, 'object' );
	const { port } = address;
	server.close();
	await once( server, 'close' );
	return port;
}

function request( port, requestPath, authToken, requestOptions = {} ) {
	return new Promise( ( resolve, reject ) => {
		const headers = {};
		if ( authToken !== undefined ) {
			headers[ RUNTIME_AUTH_HEADER ] = authToken;
		}
		if ( requestOptions.host !== undefined ) {
			headers.Host = requestOptions.host;
		}
		if ( requestOptions.origin !== undefined ) {
			headers.Origin = requestOptions.origin;
		}

		const req = http.get(
			{
				host: '127.0.0.1',
				port,
				path: requestPath,
				headers,
			},
			( response ) => {
				let body = '';
				response.setEncoding( 'utf8' );
				response.on( 'data', ( chunk ) => {
					body += chunk;
				} );
				response.on( 'end', () => {
					resolve( {
						statusCode: response.statusCode,
						headers: response.headers,
						body,
					} );
				} );
			}
		);
		req.on( 'error', reject );
	} );
}

async function waitForServer( child, port, stderr ) {
	for ( let attempt = 0; attempt < 100; attempt++ ) {
		if ( child.exitCode !== null ) {
			throw new Error(
				`PHP server exited before becoming ready: ${ stderr() }`
			);
		}

		try {
			await request( port, '/', undefined );
			return;
		} catch ( error ) {
			if ( error.code !== 'ECONNREFUSED' ) {
				throw error;
			}
		}

		await new Promise( ( resolve ) => setTimeout( resolve, 25 ) );
	}

	throw new Error( `PHP server did not become ready: ${ stderr() }` );
}

async function startServer(
	wordpressDir,
	authToken,
	{ configureEndpoint = true } = {}
) {
	const port = await reserveEphemeralPort();
	const env = { ...process.env };
	if ( authToken === undefined ) {
		delete env.CORTEXT_DESKTOP_AUTH_TOKEN;
	} else {
		env.CORTEXT_DESKTOP_AUTH_TOKEN = authToken;
	}
	if ( configureEndpoint ) {
		env.CORTEXT_DESKTOP_RUNTIME_HOST = `127.0.0.1:${ port }`;
		env.CORTEXT_DESKTOP_RUNTIME_ORIGIN = `http://127.0.0.1:${ port }`;
	} else {
		delete env.CORTEXT_DESKTOP_RUNTIME_HOST;
		delete env.CORTEXT_DESKTOP_RUNTIME_ORIGIN;
	}

	const child = spawn(
		'php',
		[
			'-S',
			`127.0.0.1:${ port }`,
			'-t',
			wordpressDir,
			path.join( wordpressDir, 'router.php' ),
		],
		{
			cwd: wordpressDir,
			env,
			stdio: [ 'ignore', 'ignore', 'pipe' ],
		}
	);
	let stderr = '';
	child.stderr.setEncoding( 'utf8' );
	child.stderr.on( 'data', ( chunk ) => {
		stderr += chunk;
	} );
	try {
		await waitForServer( child, port, () => stderr );
	} catch ( error ) {
		await stopServer( child );
		fs.rmSync( wordpressDir, { recursive: true, force: true } );
		throw error;
	}
	return { child, port };
}

async function stopServer( child ) {
	if ( child.exitCode !== null || child.signalCode !== null ) {
		return;
	}
	const exit = once( child, 'exit' );
	child.kill( 'SIGTERM' );
	await exit;
}

function registerCleanup( context, child, wordpressDir ) {
	context.after( async () => {
		await stopServer( child );
		fs.rmSync( wordpressDir, { recursive: true, force: true } );
	} );
}

test( 'startRuntime requires a non-empty auth token', () => {
	const options = {
		appDir: '/unused',
		wordpressDir: '/unused',
	};

	assert.throws(
		() => startRuntime( options ),
		/startRuntime requires a non-empty authToken/
	);
	assert.throws(
		() => startRuntime( { ...options, authToken: '   ' } ),
		/startRuntime requires a non-empty authToken/
	);
} );

test( 'startRuntime replaces an unprotected legacy router before listening', async ( context ) => {
	const wordpressDir = makeUnprotectedFixture();
	const port = await reserveEphemeralPort();
	const handle = startRuntime( {
		appDir: DESKTOP_DIR,
		authToken: AUTH_TOKEN,
		port,
		runtime: 'php',
		runtimeStateDir: path.join( wordpressDir, 'runtime-state' ),
		wordpressDir,
	} );
	context.after( async () => {
		await stopRuntime( handle );
		fs.rmSync( wordpressDir, { recursive: true, force: true } );
	} );

	assert.match(
		fs.readFileSync( path.join( wordpressDir, 'router.php' ), 'utf8' ),
		/hash_equals/
	);
	await handle.ready;
	assert.equal( handle.port, port );
	assert.equal( handle.host, `127.0.0.1:${ port }` );
	assert.equal( handle.origin, `http://127.0.0.1:${ port }` );
	const unauthenticated = await request( port, '/', undefined );
	assert.equal( unauthenticated.statusCode, 403 );
	const authenticated = await request( port, '/', AUTH_TOKEN );
	assert.equal( authenticated.statusCode, 200 );
	assert.equal( authenticated.body, 'legacy' );
	const migratedOrigin = await request( port, '/origin.php', AUTH_TOKEN, {
		origin: handle.origin,
	} );
	assert.equal( migratedOrigin.statusCode, 200 );
	assert.equal(
		migratedOrigin.body,
		`${ handle.origin }\n${ handle.origin }`
	);
} );

test( 'findAvailablePort picks from the fixed band, not the ephemeral range', async () => {
	const selected = await findAvailablePort();

	assert.ok(
		selected >= RUNTIME_PORT_FIRST && selected <= RUNTIME_PORT_LAST,
		`expected a band port, got ${ selected }`
	);
} );

test( 'findAvailablePort scans past an occupied band port', async ( context ) => {
	const first = await findAvailablePort();
	const blocker = net.createServer();
	blocker.listen( first, '127.0.0.1' );
	await once( blocker, 'listening' );
	context.after(
		() => new Promise( ( resolve ) => blocker.close( resolve ) )
	);

	const second = await findAvailablePort();

	assert.ok(
		second > first && second <= RUNTIME_PORT_LAST,
		`expected a later band port than ${ first }, got ${ second }`
	);
} );

test( 'findAvailablePort keeps an available preference over the band', async () => {
	const outsideBand = await new Promise( ( resolve, reject ) => {
		const probe = net.createServer();
		probe.once( 'error', reject );
		probe.listen( 0, '127.0.0.1', () => {
			const { port } = probe.address();
			probe.close( () => resolve( port ) );
		} );
	} );

	assert.equal( await findAvailablePort( outsideBand ), outsideBand );
} );

test( 'PHP gets the key for saved secrets, or none', async () => {
	for ( const secretKey of [ 'test-secret-key', null ] ) {
		const wordpressDir = makeFixture();
		fs.writeFileSync(
			path.join( wordpressDir, 'secret.php' ),
			"<?php echo defined( 'CORTEXT_SECRET_KEY' ) ? CORTEXT_SECRET_KEY : 'none';"
		);
		const handle = startRuntime( {
			appDir: DESKTOP_DIR,
			authToken: AUTH_TOKEN,
			secretKey,
			runtime: 'php',
			runtimeStateDir: path.join( wordpressDir, 'runtime-state' ),
			wordpressDir,
		} );
		try {
			await handle.ready;
			const { body } = await request(
				handle.port,
				'/secret.php',
				AUTH_TOKEN
			);
			assert.equal( body, secretKey ?? 'none' );
		} finally {
			await stopRuntime( handle );
			fs.rmSync( wordpressDir, { recursive: true, force: true } );
		}
	}
} );

test( "PHP gets the computer's time zone", async () => {
	const wordpressDir = makeFixture();
	fs.writeFileSync(
		path.join( wordpressDir, 'zone.php' ),
		'<?php echo CORTEXT_DESKTOP_TIME_ZONE;'
	);
	const handle = startRuntime( {
		appDir: DESKTOP_DIR,
		authToken: AUTH_TOKEN,
		runtime: 'php',
		runtimeStateDir: path.join( wordpressDir, 'runtime-state' ),
		wordpressDir,
	} );
	try {
		await handle.ready;
		const { body } = await request( handle.port, '/zone.php', AUTH_TOKEN );
		assert.equal( body, Intl.DateTimeFormat().resolvedOptions().timeZone );
	} finally {
		await stopRuntime( handle );
		fs.rmSync( wordpressDir, { recursive: true, force: true } );
	}
} );

test( 'startRuntime chooses a dynamic port when its preference is occupied', async ( context ) => {
	const wordpressDir = makeUnprotectedFixture();
	const blocker = net.createServer();
	blocker.listen( 0, '127.0.0.1' );
	await once( blocker, 'listening' );
	const address = blocker.address();
	assert.notEqual( address, null );
	assert.equal( typeof address, 'object' );

	const handle = startRuntime( {
		appDir: DESKTOP_DIR,
		authToken: AUTH_TOKEN,
		port: address.port,
		runtime: 'php',
		runtimeStateDir: path.join( wordpressDir, 'runtime-state' ),
		wordpressDir,
	} );
	context.after( async () => {
		await stopRuntime( handle );
		await new Promise( ( resolve ) => blocker.close( resolve ) );
		fs.rmSync( wordpressDir, { recursive: true, force: true } );
	} );

	await handle.ready;
	assert.notEqual( handle.port, address.port );
	assert.ok(
		handle.port >= RUNTIME_PORT_FIRST && handle.port <= RUNTIME_PORT_LAST,
		`expected a band port, got ${ handle.port }`
	);
	assert.equal( handle.origin, `http://127.0.0.1:${ handle.port }` );
	const authenticated = await request( handle.port, '/', AUTH_TOKEN, {
		origin: handle.origin,
	} );
	assert.equal( authenticated.statusCode, 200 );
} );

test( 'startRuntime retries when its selected port is claimed before spawn', async ( context ) => {
	const wordpressDir = makeUnprotectedFixture();
	const blocker = net.createServer( ( socket ) => socket.destroy() );
	blocker.listen( 0, '127.0.0.1' );
	await once( blocker, 'listening' );
	const blockedAddress = blocker.address();
	assert.notEqual( blockedAddress, null );
	assert.equal( typeof blockedAddress, 'object' );
	const retryPort = await reserveEphemeralPort();
	const preferredPort = await reserveEphemeralPort();
	const allocatorCalls = [];

	const handle = startRuntime( {
		appDir: DESKTOP_DIR,
		authToken: AUTH_TOKEN,
		port: preferredPort,
		portAllocator: async ( requestedPort ) => {
			allocatorCalls.push( requestedPort );
			return allocatorCalls.length === 1
				? blockedAddress.port
				: retryPort;
		},
		runtime: 'php',
		runtimeStateDir: path.join( wordpressDir, 'runtime-state' ),
		wordpressDir,
	} );
	context.after( async () => {
		await stopRuntime( handle );
		await new Promise( ( resolve ) => blocker.close( resolve ) );
		fs.rmSync( wordpressDir, { recursive: true, force: true } );
	} );

	await handle.ready;
	assert.deepEqual( allocatorCalls, [ preferredPort, undefined ] );
	assert.equal( handle.port, retryPort );
	const authenticated = await request( handle.port, '/', AUTH_TOKEN, {
		origin: handle.origin,
	} );
	assert.equal( authenticated.statusCode, 200 );
} );

test( 'startRuntime fails before listening without its authenticated router', async () => {
	const wordpressDir = makeUnprotectedFixture();
	const port = await reserveEphemeralPort();
	const appDir = fs.mkdtempSync(
		path.join( os.tmpdir(), 'cortext-router-missing-app-' )
	);
	try {
		assert.throws(
			() =>
				startRuntime( {
					appDir,
					authToken: AUTH_TOKEN,
					port,
					runtime: 'php',
					runtimeStateDir: path.join( wordpressDir, 'runtime-state' ),
					wordpressDir,
				} ),
			/Authenticated desktop router not found/
		);
		await assert.rejects( request( port, '/', undefined ), /ECONNREFUSED/ );
	} finally {
		fs.rmSync( appDir, { recursive: true, force: true } );
		fs.rmSync( wordpressDir, { recursive: true, force: true } );
	}
} );

test( 'router authenticates static and dynamic requests', async ( context ) => {
	const wordpressDir = makeFixture();
	const { child, port } = await startServer( wordpressDir, AUTH_TOKEN );
	registerCleanup( context, child, wordpressDir );

	for ( const requestPath of [ '/static.txt', '/dynamic' ] ) {
		const missing = await request( port, requestPath, undefined );
		assert.equal( missing.statusCode, 403 );
		assert.equal( missing.headers[ 'cache-control' ], 'no-store' );

		const wrong = await request( port, requestPath, 'wrong-token' );
		assert.equal( wrong.statusCode, 403 );

		const authenticated = await request( port, requestPath, AUTH_TOKEN );
		assert.equal( authenticated.statusCode, 200 );
		assert.equal(
			authenticated.body,
			requestPath === '/static.txt' ? 'static' : 'dynamic'
		);

		const authenticatedWithOrigin = await request(
			port,
			requestPath,
			AUTH_TOKEN,
			{ origin: `http://127.0.0.1:${ port }` }
		);
		assert.equal( authenticatedWithOrigin.statusCode, 200 );

		for ( const requestOptions of [
			{ host: `localhost:${ port }` },
			{ host: `127.0.0.1:${ port + 1 }` },
			{ origin: 'null' },
			{ origin: 'https://example.com' },
		] ) {
			const rejected = await request(
				port,
				requestPath,
				AUTH_TOKEN,
				requestOptions
			);
			assert.equal( rejected.statusCode, 403 );
		}
	}
} );

test( 'router serves HTML attachments as documents without scripts', async ( context ) => {
	const wordpressDir = makeFixture();
	const uploads = path.join( wordpressDir, 'wp-content/uploads/2026' );
	fs.mkdirSync( uploads, { recursive: true } );
	fs.writeFileSync( path.join( uploads, 'notes.html' ), '<p>notes</p>' );
	fs.writeFileSync( path.join( uploads, 'notes.HTM' ), '<p>notes</p>' );
	fs.writeFileSync( path.join( uploads, 'index.html' ), '<p>notes</p>' );
	const { child, port } = await startServer( wordpressDir, AUTH_TOKEN );
	registerCleanup( context, child, wordpressDir );

	for ( const name of [ 'notes.html', 'notes.HTM', 'index.html' ] ) {
		const response = await request(
			port,
			`/wp-content/uploads/2026/${ name }`,
			AUTH_TOKEN
		);
		assert.equal( response.statusCode, 200, name );
		assert.equal( response.body, '<p>notes</p>', name );
		assert.match( response.headers[ 'content-type' ], /^text\/html/ );
		assert.equal(
			response.headers[ 'content-security-policy' ],
			'sandbox',
			name
		);
	}

	for ( const folder of [ '2026', '2026/' ] ) {
		const response = await request(
			port,
			`/wp-content/uploads/${ folder }`,
			AUTH_TOKEN
		);
		assert.equal( response.body, 'dynamic', folder );
	}
} );

test( 'router fails closed when its auth token is not configured', async ( context ) => {
	const wordpressDir = makeFixture();
	const { child, port } = await startServer( wordpressDir, undefined );
	registerCleanup( context, child, wordpressDir );

	for ( const requestPath of [ '/static.txt', '/dynamic' ] ) {
		const missing = await request( port, requestPath, undefined );
		assert.equal( missing.statusCode, 403 );

		const supplied = await request( port, requestPath, AUTH_TOKEN );
		assert.equal( supplied.statusCode, 403 );
	}
} );

test( 'router fails closed without its expected runtime endpoint', async ( context ) => {
	const wordpressDir = makeFixture();
	const { child, port } = await startServer( wordpressDir, AUTH_TOKEN, {
		configureEndpoint: false,
	} );
	registerCleanup( context, child, wordpressDir );

	const response = await request( port, '/', AUTH_TOKEN );
	assert.equal( response.statusCode, 403 );
} );
