#!/usr/bin/env node

import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import {
	accessSync,
	constants as fsConstants,
	mkdtempSync,
	rmSync,
} from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CORTEXT_URL_PATTERN = /\/wp-admin\/admin\.php\?page=cortext(?:&|$)/;
const CORTEXT_ROOT_SELECTOR = '#cortext-root';
const WORKSPACE_SELECTOR = '.cortext-workspace';
const PANE_SELECTOR = '.cortext-workspace__pane';
const ACTIVE_PANE_SELECTOR = `${ PANE_SELECTOR }[data-active="true"]`;
const CANVAS_SELECTOR = '.cortext-canvas';
const ACTIVE_CANVAS_SELECTOR = `${ ACTIVE_PANE_SELECTOR } ${ CANVAS_SELECTOR }`;
const START_TIMEOUT_MS = 120_000;
const EXIT_TIMEOUT_MS = 30_000;
const POLL_INTERVAL_MS = 250;
const RUNTIME_PROBE_TIMEOUT_MS = 2_000;
const RENDERER_PROBE_TIMEOUT_MS = 5_000;
const REPORTED_URL_LENGTH = 140;
const REPORTED_REQUESTS = 80;
const ASSET_PATTERN =
	/\.(?:js|mjs|css|svg|png|jpe?g|gif|webp|woff2?|ttf|eot|map|ico)(?:\?|$)/;
const REPORTED_MESSAGES = 20;
const REPORTED_MARKUP_LENGTH = 600;

function usage() {
	return 'Usage: node apps/desktop/scripts/packaged-app-smoke.mjs --app <path-to-Cortext.app>';
}

function parseArguments( argv ) {
	let appPath = null;

	for ( let index = 0; index < argv.length; index++ ) {
		if ( argv[ index ] === '--app' ) {
			appPath = argv[ ++index ] ?? null;
			continue;
		}
		if ( argv[ index ] === '--help' || argv[ index ] === '-h' ) {
			console.log( usage() );
			process.exit( 0 );
		}
		throw new Error( `Unknown argument: ${ argv[ index ] }\n${ usage() }` );
	}

	if ( ! appPath ) {
		throw new Error( `Missing --app.\n${ usage() }` );
	}

	return path.resolve( appPath );
}

function assert( condition, message ) {
	if ( ! condition ) {
		throw new Error( message );
	}
}

export function appendErrorDetails( error, details ) {
	const suffix = `\n\n${ details }`;
	error.message = `${ error.message }${ suffix }`;
	if ( typeof error.stack === 'string' ) {
		error.stack = `${ error.stack }${ suffix }`;
	}
}

function delay( milliseconds ) {
	return new Promise( ( resolve ) => setTimeout( resolve, milliseconds ) );
}

async function reserveLoopbackPort() {
	const server = net.createServer();
	await new Promise( ( resolve, reject ) => {
		server.once( 'error', reject );
		server.listen( 0, '127.0.0.1', resolve );
	} );
	const address = server.address();
	assert(
		address && typeof address !== 'string',
		'Could not reserve a loopback port for Chromium CDP.'
	);
	await new Promise( ( resolve, reject ) => {
		server.close( ( error ) => ( error ? reject( error ) : resolve() ) );
	} );
	return address.port;
}

function executableForApp( appPath ) {
	const executable = path.join( appPath, 'Contents/MacOS/Cortext' );
	accessSync( executable, fsConstants.X_OK );
	return executable;
}

function captureProcessOutput( child, label ) {
	let output = '';
	const capture = ( stream, destination ) => {
		stream?.on( 'data', ( chunk ) => {
			const text = chunk.toString();
			output = `${ output }${ text }`.slice( -64 * 1024 );
			destination.write( `[${ label }] ${ text }` );
		} );
	};
	capture( child.stdout, process.stdout );
	capture( child.stderr, process.stderr );
	return () => output;
}

function spawnApp( executable, args, label ) {
	const child = spawn( executable, args, {
		detached: true,
		env: {
			...process.env,
			CORTEXT_E2E: '1',
			CORTEXT_RUNTIME_QUIET: '1',
		},
		stdio: [ 'ignore', 'pipe', 'pipe' ],
	} );
	const output = captureProcessOutput( child, label );
	child.once( 'error', ( error ) => {
		console.error( `[${ label }] failed to launch:`, error );
	} );
	return { child, output };
}

function processHasExited( child ) {
	return child.exitCode !== null || child.signalCode !== null;
}

function waitForProcessExit( child, timeoutMs, label ) {
	if ( processHasExited( child ) ) {
		return Promise.resolve( {
			code: child.exitCode,
			signal: child.signalCode,
		} );
	}

	return new Promise( ( resolve, reject ) => {
		const cleanup = () => {
			clearTimeout( timeout );
			child.off( 'error', onError );
			child.off( 'exit', onExit );
		};
		const onError = ( error ) => {
			cleanup();
			reject( error );
		};
		const onExit = ( code, signal ) => {
			cleanup();
			resolve( { code, signal } );
		};
		const timeout = setTimeout( () => {
			cleanup();
			reject(
				new Error(
					`${ label } stayed open for more than ${ timeoutMs }ms.`
				)
			);
		}, timeoutMs );
		child.once( 'error', onError );
		child.once( 'exit', onExit );
	} );
}

// ESRCH means the group is gone. EPERM means the kernel refuses to signal what
// is left of it; we have seen that while an Electron helper outlived the app
// and was exiting. The refusal is not understood, but neither case leaves
// anything we can wait on or kill, and throwing fails a test that already
// passed.
function processGroupIsUnreachable( error ) {
	return error.code === 'ESRCH' || error.code === 'EPERM';
}

function signalProcessGroup( child, signal ) {
	if ( ! child?.pid ) {
		return false;
	}
	try {
		process.kill( -child.pid, signal );
		return true;
	} catch ( error ) {
		if ( processGroupIsUnreachable( error ) ) {
			return false;
		}
		throw error;
	}
}

export async function terminateProcessGroup( child ) {
	if ( ! child?.pid || ! signalProcessGroup( child, 'SIGTERM' ) ) {
		return;
	}

	const deadline = Date.now() + 5_000;
	while ( Date.now() < deadline ) {
		await delay( 100 );
		try {
			process.kill( -child.pid, 0 );
		} catch ( error ) {
			if ( processGroupIsUnreachable( error ) ) {
				return;
			}
			throw error;
		}
	}
	signalProcessGroup( child, 'SIGKILL' );
}

async function assertProcessGroupIsClosed( child, label ) {
	const deadline = Date.now() + EXIT_TIMEOUT_MS;

	while ( Date.now() < deadline ) {
		try {
			process.kill( -child.pid, 0 );
		} catch ( error ) {
			if ( processGroupIsUnreachable( error ) ) {
				return;
			}
			throw error;
		}
		await delay( POLL_INTERVAL_MS );
	}

	throw new Error(
		`${ label } left one or more processes running after shutdown.`
	);
}

// Runs every step even when one throws, and hands back the first failure. A
// throw inside a `finally` replaces whatever error was already on its way out,
// so cleanup that raises on its own turns a canvas that never painted into a
// teardown error nobody can act on.
export async function runCleanupSteps( steps ) {
	let firstError = null;
	for ( const step of steps ) {
		try {
			await step();
		} catch ( error ) {
			firstError = firstError ?? error;
		}
	}
	return firstError;
}

export function request( url, timeoutMs = 2_000 ) {
	return new Promise( ( resolve, reject ) => {
		let response = null;
		let settled = false;
		let timeout = null;
		const finish = ( callback, value ) => {
			if ( settled ) {
				return;
			}
			settled = true;
			clearTimeout( timeout );
			callback( value );
		};
		const fail = ( error ) => finish( reject, error );
		const onAborted = () =>
			fail( new Error( `Response aborted: ${ url }` ) );
		const onResponseClose = () => {
			if ( ! response.complete ) {
				onAborted();
			}
		};
		const outgoing = http.get( url, ( incoming ) => {
			response = incoming;
			const chunks = [];
			response.on( 'data', ( chunk ) => chunks.push( chunk ) );
			response.once( 'aborted', onAborted );
			response.once( 'close', onResponseClose );
			response.once( 'error', fail );
			response.once( 'end', () => {
				finish( resolve, {
					body: Buffer.concat( chunks ).toString( 'utf8' ),
					statusCode: response.statusCode,
				} );
			} );
		} );
		outgoing.once( 'error', fail );
		timeout = setTimeout( () => {
			const error = new Error( `Request timed out: ${ url }` );
			fail( error );
			outgoing.destroy();
		}, timeoutMs );
	} );
}

async function waitForCdp( port, child, output ) {
	const endpoint = `http://127.0.0.1:${ port }`;
	const deadline = Date.now() + START_TIMEOUT_MS;
	let lastError = null;

	while ( Date.now() < deadline ) {
		if ( processHasExited( child ) ) {
			throw new Error(
				`Cortext exited before CDP became ready (code=${
					child.exitCode
				}, signal=${ child.signalCode }).\n${ output() }`
			);
		}
		try {
			const response = await request( `${ endpoint }/json/version` );
			if ( response.statusCode === 200 ) {
				return endpoint;
			}
		} catch ( error ) {
			lastError = error;
		}
		await delay( POLL_INTERVAL_MS );
	}

	throw new Error(
		`Chromium CDP did not become ready at ${ endpoint }: ${
			lastError?.message ?? 'timed out'
		}`
	);
}

async function firstRendererPage( browser ) {
	const deadline = Date.now() + START_TIMEOUT_MS;

	while ( Date.now() < deadline ) {
		for ( const context of browser.contexts() ) {
			const [ page ] = context.pages();
			if ( page ) {
				return page;
			}
		}
		await delay( POLL_INTERVAL_MS );
	}
	throw new Error( 'Cortext did not open a renderer page.' );
}

function truncate( text, limit ) {
	return text.length > limit ? `${ text.slice( 0, limit ) }...` : text;
}

// A request already in flight when the recorder attached has no start time.
function elapsed( milliseconds ) {
	return `${ milliseconds ?? '?' }ms`;
}

// Rejects when a promise that has no timeout of its own outlasts the deadline.
async function answerWithin( milliseconds, label, promise ) {
	let timer = null;
	try {
		return await Promise.race( [
			promise,
			new Promise( ( resolve, reject ) => {
				timer = setTimeout(
					() =>
						reject(
							new Error(
								`${ label } did not answer within ${ milliseconds }ms.`
							)
						),
					milliseconds
				);
			} ),
		] );
	} finally {
		clearTimeout( timer );
	}
}

// Watches the renderer so a timeout can name what it was waiting on. Playwright
// only reports the selector it gave up on, which is the one thing we already
// know.
function recordRendererActivity( page ) {
	const openedAt = Date.now();
	const inFlight = new Map();
	const statuses = new Map();
	const settled = [];
	const messages = [];

	page.on( 'console', ( message ) =>
		messages.push( `${ message.type() }: ${ message.text() }` )
	);
	page.on( 'pageerror', ( error ) =>
		messages.push( `pageerror: ${ error.message }` )
	);
	page.on( 'request', ( pending ) => inFlight.set( pending, Date.now() ) );
	page.on( 'response', ( response ) =>
		statuses.set( response.request(), response.status() )
	);

	const settle = ( pending, outcome, failed ) => {
		const startedAt = inFlight.get( pending );
		inFlight.delete( pending );
		statuses.delete( pending );
		settled.push( {
			outcome,
			failed,
			url: pending.url(),
			offset: startedAt === undefined ? null : startedAt - openedAt,
			milliseconds: startedAt === undefined ? null : Date.now() - startedAt,
		} );
	};
	// A request that got any response counts as finished, so a 500 lands here
	// and only its status says it went wrong. One that was already answered
	// when the recorder attached has no status to report.
	page.on( 'requestfinished', ( pending ) => {
		const status = statuses.get( pending );
		settle(
			pending,
			status === undefined ? 'ok' : `HTTP ${ status }`,
			status >= 400
		);
	} );
	page.on( 'requestfailed', ( pending ) =>
		settle( pending, pending.failure()?.errorText || 'failed', true )
	);

	return { openedAt, inFlight, settled, messages };
}

async function describeWorkspace( page ) {
	// Every pane stays mounted, active or not, so a canvas sitting in an
	// inactive pane means the editor loaded and the workspace never switched to
	// it. That is a different bug from a canvas that never mounted at all, and
	// the active pane alone cannot tell the two apart. A renderer with a blocked
	// main thread never answers, so the question gets a deadline of its own.
	const dom = await answerWithin(
		RENDERER_PROBE_TIMEOUT_MS,
		'The renderer',
		page.evaluate(
			( selectors ) => ( {
				// The workspace publishes the route it is on. A document target with
				// no document pane below means the id never resolved.
				targetKind:
					document.querySelector( selectors.workspace )?.dataset
						.targetKind ?? null,
				panes: [ ...document.querySelectorAll( selectors.pane ) ].map(
					( pane ) => ( {
						active: pane.dataset.active === 'true',
						canvases: pane.querySelectorAll( selectors.canvas ).length,
						content: pane.firstElementChild?.className || '(empty)',
					} )
				),
				markup:
					document.querySelector( selectors.activePane )?.innerHTML ?? null,
			} ),
			{
				workspace: WORKSPACE_SELECTOR,
				pane: PANE_SELECTOR,
				activePane: ACTIVE_PANE_SELECTOR,
				canvas: CANVAS_SELECTOR,
			}
		)
	);
	const panes = dom.panes.map(
		( pane, index ) =>
			`  ${ index } ${ pane.active ? 'active  ' : 'inactive' } ` +
			`canvases=${ pane.canvases }  ${ truncate( pane.content, 80 ) }`
	);
	return [
		`Workspace target: ${ dom.targetKind ?? '(not rendered)' }`,
		`Panes:\n${ panes.join( '\n' ) || '  (none)' }\n` +
			`Active pane markup: ${
				dom.markup === null
					? '(no active pane)'
					: truncate( dom.markup, REPORTED_MARKUP_LENGTH )
			}`,
	];
}

// Answers the question the milestones cannot: whether the renderer is still
// waiting on the runtime, gave up on a request, or rendered a pane that never
// swapped in a canvas.
async function describeStalledRenderer( page, activity ) {
	const sections = [];

	const stalled = [ ...activity.inFlight ].map(
		( [ pending, startedAt ] ) =>
			`  ${ Date.now() - startedAt }ms ${ pending.method() } ` +
			truncate( pending.url(), REPORTED_URL_LENGTH )
	);
	sections.push(
		stalled.length
			? `Requests still in flight:\n${ stalled.join( '\n' ) }`
			: 'No requests were still in flight.'
	);

	// Listed apart from the timeline below, which hides assets and keeps only
	// the latest requests, so a failure can never drop out of the report.
	const failed = activity.settled
		.filter( ( entry ) => entry.failed )
		.map(
			( entry ) =>
				`  ${ elapsed( entry.milliseconds ) } ${ entry.outcome } ` +
				truncate( entry.url, REPORTED_URL_LENGTH )
		);
	sections.push(
		failed.length
			? `Failed requests:\n${ failed.join( '\n' ) }`
			: 'No requests failed.'
	);

	// Chronological rather than ranked by duration: a boot that stalls does it at
	// a particular point in the sequence, and the last request before the silence
	// is the one worth reading. Scripts and styles are dropped because a few
	// hundred of them bury the handful of REST calls that carry the boot.
	const dataRequests = activity.settled.filter(
		( entry ) => ! ASSET_PATTERN.test( entry.url )
	);
	const timeline = dataRequests
		.slice()
		.sort( ( a, b ) => ( a.offset ?? 0 ) - ( b.offset ?? 0 ) )
		.slice( -REPORTED_REQUESTS )
		.map(
			( entry ) =>
				`  +${ elapsed( entry.offset ) } ${ elapsed( entry.milliseconds ) } ` +
				`${ entry.outcome } ${ truncate( entry.url, REPORTED_URL_LENGTH ) }`
		);
	if ( timeline.length ) {
		const assets = activity.settled.length - dataRequests.length;
		const dropped = dataRequests.length - timeline.length;
		sections.push(
			`Requests (${ activity.settled.length } total, ` +
				`${ assets } assets hidden` +
				`${ dropped > 0 ? `, showing last ${ timeline.length }` : '' }):\n` +
				timeline.join( '\n' )
		);
	}

	// The address says which document the workspace was asked to open, which is
	// the first thing to check when nothing painted.
	sections.push( `Renderer URL: ${ truncate( page.url(), REPORTED_URL_LENGTH ) }` );

	// An unauthenticated request is rejected by the runtime's router, so any
	// status at all proves PHP is still serving and moves blame to the renderer.
	// A renderer still on about:blank or a file never reached the runtime, so
	// there is no address to probe.
	const { origin, protocol } = new URL( page.url() );
	if ( protocol !== 'http:' ) {
		sections.push( 'The renderer never reached the runtime.' );
	} else {
		try {
			const { statusCode } = await request( origin, RUNTIME_PROBE_TIMEOUT_MS );
			sections.push( `Runtime at ${ origin } answered HTTP ${ statusCode }.` );
		} catch ( error ) {
			sections.push( `Runtime at ${ origin } did not answer: ${ error.message }` );
		}
	}

	// Everything else in the report is already in hand, so a renderer that
	// cannot answer costs this section and nothing more.
	try {
		sections.push( ...( await describeWorkspace( page ) ) );
	} catch ( error ) {
		sections.push( `Could not read the workspace: ${ error.message }` );
	}

	const messages = activity.messages.slice( -REPORTED_MESSAGES );
	if ( messages.length ) {
		sections.push( `Renderer console:\n  ${ messages.join( '\n  ' ) }` );
	}

	return sections.join( '\n\n' );
}

// Every milestone here shares the cold-start budget. The app is unpacking the
// snapshot, installing WordPress and compiling PHP for the first time, and the
// canvas is the last thing to land, so it needs at least as long as the URL it
// depends on.
//
// The canvas replaces the loading pane rather than appearing beside it, and both
// selectors need an active pane, so a visible canvas already means the load
// finished. Waiting on the loader separately would pass against a pane that has
// not mounted yet, since Playwright counts an absent element as hidden.
export async function waitForCortextShell( page ) {
	const started = Date.now();
	const milestones = [];
	const reached = ( name ) =>
		milestones.push( `${ name } ${ Date.now() - started }ms` );
	const activity = recordRendererActivity( page );

	try {
		await page.waitForURL( CORTEXT_URL_PATTERN, {
			timeout: START_TIMEOUT_MS,
			waitUntil: 'domcontentloaded',
		} );
		reached( 'url' );

		await page.locator( CORTEXT_ROOT_SELECTOR ).waitFor( {
			state: 'visible',
			timeout: START_TIMEOUT_MS,
		} );
		reached( 'shell' );

		await page.locator( ACTIVE_CANVAS_SELECTOR ).waitFor( {
			state: 'visible',
			timeout: START_TIMEOUT_MS,
		} );
		reached( 'canvas' );
	} catch ( error ) {
		// A bare locator timeout cannot distinguish a slow agent from a wedged
		// one. Report how far the boot got so the first failure is diagnosable.
		let details =
			`Shell milestones: ${ milestones.join( ', ' ) || 'none reached' }\n` +
			`Gave up after ${ Date.now() - started }ms.`;
		try {
			details = `${ details }\n\n${ await describeStalledRenderer(
				page,
				activity
			) }`;
		} catch ( reportError ) {
			// The timeout is the finding. Losing the report is a shame; losing
			// the failure it explains would be worse.
			details = `${ details }\n\nCould not describe the renderer: ${ reportError.message }`;
		}
		appendErrorDetails( error, details );
		throw error;
	}

	console.log( `Cortext shell ready: ${ milestones.join( ', ' ) }.` );
}

async function assertRuntimeIsClosed( runtimeOrigin ) {
	const deadline = Date.now() + EXIT_TIMEOUT_MS;
	let lastError = null;

	while ( Date.now() < deadline ) {
		try {
			await request( runtimeOrigin, 1_000 );
		} catch ( error ) {
			lastError = error;
			if (
				[ 'ECONNREFUSED', 'ECONNRESET', 'EPIPE' ].includes( error.code )
			) {
				return;
			}
		}
		await delay( POLL_INTERVAL_MS );
	}

	throw new Error(
		`PHP is still listening at ${ runtimeOrigin } after Electron exited (${
			lastError?.message ?? 'no connection error'
		}).`
	);
}

async function runSmoke( appPath ) {
	assert(
		process.platform === 'darwin',
		'This smoke test only runs on macOS.'
	);
	const executable = executableForApp( appPath );
	const cdpPort = await reserveLoopbackPort();
	const tempRoot = mkdtempSync(
		path.join( os.tmpdir(), 'cortext-packaged-smoke-' )
	);
	const userDataPath = path.join( tempRoot, 'user-data' );
	const firstArgs = [
		`--user-data-dir=${ userDataPath }`,
		'--remote-debugging-address=127.0.0.1',
		`--remote-debugging-port=${ cdpPort }`,
		// The keychain of a build machine can be locked, and would ask.
		'--use-mock-keychain',
	];
	let first = null;
	let second = null;
	let browser = null;
	let completed = false;

	try {
		console.log( `Launching packaged app: ${ appPath }` );
		first = spawnApp( executable, firstArgs, 'cortext' );
		const cdpEndpoint = await waitForCdp(
			cdpPort,
			first.child,
			first.output
		);
		browser = await chromium.connectOverCDP( cdpEndpoint );
		const page = await firstRendererPage( browser );
		await waitForCortextShell( page );

		const runtimeUrl = new URL( page.url() );
		assert(
			CORTEXT_URL_PATTERN.test(
				`${ runtimeUrl.pathname }${ runtimeUrl.search }`
			),
			`Unexpected Cortext renderer URL: ${ runtimeUrl.href }`
		);
		assert(
			runtimeUrl.protocol === 'http:' &&
				runtimeUrl.hostname === '127.0.0.1' &&
				runtimeUrl.port,
			`Cortext renderer did not use a loopback runtime origin: ${ runtimeUrl.origin }`
		);
		const runtimeOrigin = runtimeUrl.origin;
		console.log( `Cortext loaded at ${ runtimeOrigin }.` );

		const unauthenticated = await request( `${ runtimeOrigin }/wp-json/` );
		assert(
			unauthenticated.statusCode === 403,
			`Expected an unauthenticated runtime request to return 403, got ${ unauthenticated.statusCode }.`
		);
		console.log( 'Unauthenticated runtime request returned 403.' );

		second = spawnApp(
			executable,
			[ `--user-data-dir=${ userDataPath }` ],
			'second-instance'
		);
		const secondExit = await waitForProcessExit(
			second.child,
			15_000,
			'Second Cortext instance'
		);
		assert(
			secondExit.code === 0 && secondExit.signal === null,
			`Second Cortext instance exited unexpectedly (code=${ secondExit.code }, signal=${ secondExit.signal }).`
		);
		assert(
			! processHasExited( first.child ),
			'The first Cortext instance exited when the second instance launched.'
		);
		console.log( 'Second instance exited; the first is still running.' );

		await page.close();
		const firstExit = await waitForProcessExit(
			first.child,
			EXIT_TIMEOUT_MS,
			'Cortext'
		);
		assert(
			firstExit.code === 0 && firstExit.signal === null,
			`Cortext exited unexpectedly (code=${ firstExit.code }, signal=${ firstExit.signal }).`
		);
		await assertRuntimeIsClosed( runtimeOrigin );
		await assertProcessGroupIsClosed( first.child, 'Cortext' );
		completed = true;
		console.log( 'Cortext exited with code 0 and PHP stopped.' );
	} catch ( error ) {
		if ( first?.output ) {
			appendErrorDetails(
				error,
				`Packaged app output:\n${ first.output() }`
			);
		}
		throw error;
	} finally {
		if ( browser ) {
			await browser.close().catch( () => {} );
		}
		const cleanupError = await runCleanupSteps( [
			() => terminateProcessGroup( second?.child ),
			() => terminateProcessGroup( first?.child ),
			() =>
				rmSync( tempRoot, {
					force: true,
					maxRetries: 3,
					recursive: true,
				} ),
		] );
		if ( completed && cleanupError ) {
			throw cleanupError;
		}
		if ( cleanupError ) {
			console.error( `Cleanup also failed: ${ cleanupError.message }` );
		}
		if ( ! completed ) {
			console.error( 'Cleaned up after failed smoke test.' );
		}
	}
}

const invokedPath = process.argv[ 1 ] && path.resolve( process.argv[ 1 ] );
if ( invokedPath === fileURLToPath( import.meta.url ) ) {
	try {
		await runSmoke( parseArguments( process.argv.slice( 2 ) ) );
	} catch ( error ) {
		console.error( error.stack || error );
		process.exitCode = 1;
	}
}
