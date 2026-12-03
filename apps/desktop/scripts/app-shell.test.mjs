import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import test from 'node:test';

const require = createRequire( import.meta.url );
const Module = require( 'node:module' );

function requireWithMocks( modulePath, mocks ) {
	const resolved = require.resolve( modulePath );
	delete require.cache[ resolved ];

	const originalLoad = Module._load;
	Module._load = function ( request, parent, isMain ) {
		if ( Object.hasOwn( mocks, request ) ) {
			return mocks[ request ];
		}
		return originalLoad.call( this, request, parent, isMain );
	};

	try {
		return require( resolved );
	} finally {
		Module._load = originalLoad;
	}
}

const RUNTIME_ORIGIN = 'http://127.0.0.1:9403';
const SITE_URL = `${ RUNTIME_ORIGIN }/wp-admin/admin.php?page=cortext`;

function runtimeHandle() {
	return {
		origin: RUNTIME_ORIGIN,
		port: 9403,
		ready: Promise.resolve(),
	};
}

function loadMain(
	app,
	stopRuntime,
	showErrorBox = () => {},
	{
		BrowserWindow = class {},
		ensureSiteFromSnapshot = async () => {},
		installRuntimeAuthHeader = () => () => {},
		Menu = {},
		refreshSiteIfOutdated = async () => {},
		runtimeSession = {
			clearStorageData: async () => {},
		},
		scheduleUpdateCheck = () => {},
		showMessageBoxSync = () => 1,
		startRuntime = runtimeHandle,
	} = {}
) {
	// Every test here runs as the instance that holds the lock.
	app.requestSingleInstanceLock ??= () => true;
	requireWithMocks( '../main.js', {
		electron: {
			app,
			BrowserWindow,
			dialog: { showErrorBox, showMessageBoxSync },
			Menu,
			protocol: {
				registerSchemesAsPrivileged: () => {},
			},
			session: {
				fromPartition: () => runtimeSession,
			},
			shell: {
				openExternal: async () => {},
			},
		},
		'./lib/runtime': {
			LEGACY_PORT: 9402,
			RUNTIME_AUTH_HEADER: 'X-Cortext-Desktop-Token',
			isValidPort: ( port ) =>
				Number.isInteger( port ) && port >= 1 && port <= 65535,
			startRuntime,
			stopRuntime,
		},
		'./lib/runtime-session': {
			hasOrigin: ( value, origin ) => {
				try {
					return new URL( value ).origin === origin;
				} catch {
					return false;
				}
			},
			installRuntimeAuthHeader,
			isTrustedRuntimeFrame: () => true,
		},
		'./lib/session-permissions': {
			installSessionPermissions: () => {},
		},
		'./lib/shell-protocol': {
			ERROR_URL: 'cortext-shell://app/error',
			LOADING_URL: 'cortext-shell://app/loading',
			installShellProtocol: () => {},
			registerShellScheme: () => {},
		},
		'./lib/auto-update': {
			scheduleUpdateCheck,
			checkForUpdatesInteractive: () => {},
			isUpdateReadyToInstall: () => false,
			setAutoDownload: () => {},
		},
		'./lib/site-refresh': {
			ensureSiteFromSnapshot,
			refreshSiteIfOutdated,
			recoverInterruptedSwap: () => {},
		},
		'./lib/menu': { buildAppMenu: () => [] },
		'./lib/settings': {
			get: ( key ) => ( key === 'autoInstallUpdates' ? true : undefined ),
			set: () => {},
		},
	} );
}

function quitEvent() {
	return {
		preventDefaultCalled: false,
		preventDefault() {
			this.preventDefaultCalled = true;
		},
	};
}

function nextTick() {
	return new Promise( ( resolve ) => setImmediate( resolve ) );
}

// A BrowserWindow stand-in. With `blocksUnload` set, the page asks to stay the
// way Chromium does: leaving it fires will-prevent-unload, and the load aborts
// unless a handler lets the unload through.
function fakeWindowClass( windows, { onLoadURL = () => {} } = {} ) {
	return class FakeWindow extends EventEmitter {
		constructor( options ) {
			super();
			this.url = '';
			this.blocksUnload = false;
			this.unreachableUrls = new Set();
			this.webContents = new EventEmitter();
			Object.assign( this.webContents, {
				getURL: () => this.url,
				openDevTools: () => {},
				session: options.webPreferences.session,
				setWindowOpenHandler: () => {},
			} );
			windows.push( this );
		}

		isDestroyed() {
			return false;
		}

		loadURL( url ) {
			onLoadURL( url );
			if ( this.blocksUnload ) {
				const event = quitEvent();
				this.webContents.emit( 'will-prevent-unload', event );
				if ( ! event.preventDefaultCalled ) {
					return Promise.reject(
						Object.assign( new Error( 'ERR_ABORTED (-3)' ), {
							code: 'ERR_ABORTED',
						} )
					);
				}
				this.blocksUnload = false;
			}
			if ( this.unreachableUrls.has( url ) ) {
				return Promise.reject(
					Object.assign( new Error( 'ERR_CONNECTION_REFUSED' ), {
						code: 'ERR_CONNECTION_REFUSED',
					} )
				);
			}
			// The runtime turns away requests that don't come from its own
			// pages or the shell pages, the way the auth header is scoped.
			const trusted =
				this.url.startsWith( RUNTIME_ORIGIN ) ||
				this.url.startsWith( 'cortext-shell://' );
			this.url =
				url.startsWith( RUNTIME_ORIGIN ) && ! trusted
					? 'forbidden'
					: url;
			return Promise.resolve();
		}

		setTitle() {}
	};
}

// Starts the app until the site is loaded in the main window. `choose` answers
// the leave dialog: 0 is Quit (or Reload), 1 is Stay.
async function startWithSite( {
	choose = () => 1,
	startRuntime = runtimeHandle,
	stopRuntime,
} = {} ) {
	const calls = {
		quit: 0,
		stop: 0,
		dialogs: [],
		errors: [],
		urlAtStop: null,
	};
	const windows = [];
	let updaterOptions = null;

	const app = new EventEmitter();
	Object.assign( app, {
		isPackaged: false,
		name: 'Cortext',
		getPath: ( name ) => `/tmp/cortext-${ name }`,
		getVersion: () => '1.0.0',
		quit: () => {
			calls.quit += 1;
		},
		whenReady: () => Promise.resolve(),
	} );

	loadMain(
		app,
		async () => {
			calls.stop += 1;
			calls.urlAtStop = windows[ 0 ].url;
			await stopRuntime?.();
		},
		( title ) => calls.errors.push( title ),
		{
			BrowserWindow: fakeWindowClass( windows ),
			Menu: { setApplicationMenu: () => {} },
			scheduleUpdateCheck: ( options ) => {
				updaterOptions = options;
			},
			showMessageBoxSync: ( win, options ) => {
				calls.dialogs.push( options );
				return choose();
			},
			startRuntime,
		}
	);

	for ( let attempt = 0; attempt < 5 && ! updaterOptions; attempt++ ) {
		await nextTick();
	}
	assert.ok( updaterOptions );
	return { app, calls, updaterOptions, window: windows[ 0 ] };
}

test( 'a second instance leaves without touching the site', async () => {
	let exitCalls = 0;
	let ensureCalls = 0;

	const app = new EventEmitter();
	Object.assign( app, {
		isPackaged: false,
		name: 'Cortext',
		exit: () => {
			exitCalls += 1;
		},
		quit: () => {},
		requestSingleInstanceLock: () => false,
		whenReady: () => Promise.resolve(),
	} );

	loadMain(
		app,
		() => Promise.resolve(),
		() => {},
		{
			ensureSiteFromSnapshot: async () => {
				ensureCalls += 1;
			},
		}
	);
	await new Promise( ( resolve ) => setImmediate( resolve ) );

	assert.equal( exitCalls, 1 );
	assert.equal( ensureCalls, 0 );
} );

test( 'repeated before-quit events stop the runtime only once', async () => {
	let quitCalls = 0;
	let stopCalls = 0;
	let finishShutdown;
	const shutdownFinished = new Promise( ( resolve ) => {
		finishShutdown = resolve;
	} );

	const app = new EventEmitter();
	Object.assign( app, {
		isPackaged: false,
		name: 'Cortext',
		quit: () => {
			quitCalls += 1;
		},
		whenReady: () => new Promise( () => {} ),
	} );

	loadMain( app, () => {
		stopCalls += 1;
		return shutdownFinished;
	} );

	const firstEvent = quitEvent();
	const secondEvent = quitEvent();
	app.emit( 'before-quit', firstEvent );
	app.emit( 'before-quit', secondEvent );
	await nextTick();

	assert.equal( firstEvent.preventDefaultCalled, true );
	assert.equal( secondEvent.preventDefaultCalled, true );
	assert.equal( stopCalls, 1 );
	assert.equal( quitCalls, 0 );

	finishShutdown();
	await new Promise( ( resolve ) => setImmediate( resolve ) );
	assert.equal( quitCalls, 1 );
} );

test( 'before-quit keeps the app open after a stop failure and retries on the next quit', async () => {
	let quitCalls = 0;
	let stopCalls = 0;
	const errors = [];
	const app = new EventEmitter();
	Object.assign( app, {
		isPackaged: false,
		name: 'Cortext',
		quit: () => {
			quitCalls += 1;
		},
		whenReady: () => new Promise( () => {} ),
	} );

	loadMain(
		app,
		() => {
			stopCalls += 1;
			return Promise.reject( new Error( 'PHP is still running' ) );
		},
		( title, message ) => errors.push( { title, message } )
	);

	const event = quitEvent();
	app.emit( 'before-quit', event );
	await new Promise( ( resolve ) => setImmediate( resolve ) );

	assert.equal( event.preventDefaultCalled, true );
	assert.equal( quitCalls, 0 );
	assert.equal( stopCalls, 1 );
	assert.equal( errors.length, 1 );
	assert.match( errors[ 0 ].message, /PHP is still running/ );

	app.emit( 'before-quit', quitEvent() );
	await new Promise( ( resolve ) => setImmediate( resolve ) );
	assert.equal( stopCalls, 2 );
	assert.equal( quitCalls, 0 );
	assert.equal( errors.length, 2 );
} );

test( 'updater closes the window, then waits for the runtime before quitting', async () => {
	let quitCalls = 0;
	let stopCalls = 0;
	let finishShutdown;
	let updaterOptions = null;
	let removeRuntimeAuthHeaderCalls = 0;
	const dialogs = [];
	const windows = [];
	const shutdownFinished = new Promise( ( resolve ) => {
		finishShutdown = resolve;
	} );

	const FakeWindow = fakeWindowClass( windows );

	const app = new EventEmitter();
	Object.assign( app, {
		isPackaged: false,
		name: 'Cortext',
		getPath: ( name ) => `/tmp/cortext-${ name }`,
		getVersion: () => '1.0.0',
		quit: () => {
			quitCalls += 1;
		},
		whenReady: () => Promise.resolve(),
	} );

	loadMain(
		app,
		() => {
			stopCalls += 1;
			return shutdownFinished;
		},
		undefined,
		{
			BrowserWindow: FakeWindow,
			installRuntimeAuthHeader: () => () => {
				removeRuntimeAuthHeaderCalls += 1;
			},
			Menu: { setApplicationMenu: () => {} },
			scheduleUpdateCheck: ( options ) => {
				updaterOptions = options;
			},
			showMessageBoxSync: ( win, options ) => {
				dialogs.push( options );
				return 0;
			},
			startRuntime: runtimeHandle,
		}
	);

	for ( let attempt = 0; attempt < 5 && ! updaterOptions; attempt++ ) {
		await new Promise( ( resolve ) => setImmediate( resolve ) );
	}
	assert.ok( updaterOptions );
	assert.equal( windows.length, 1 );

	// The page asks to stay; the user picks Quit before the updater closes
	// anything.
	windows[ 0 ].url = SITE_URL;
	windows[ 0 ].blocksUnload = true;
	assert.equal( await updaterOptions.prepareQuit(), true );
	assert.equal( dialogs.length, 1 );
	assert.equal( stopCalls, 0 );

	const closeEvent = quitEvent();
	windows[ 0 ].emit( 'close', closeEvent );
	assert.equal( closeEvent.preventDefaultCalled, false );

	const beforeQuitEvent = quitEvent();
	app.emit( 'before-quit', beforeQuitEvent );
	await nextTick();
	assert.equal( beforeQuitEvent.preventDefaultCalled, true );
	assert.equal( dialogs.length, 1 );
	assert.equal( stopCalls, 1 );
	assert.equal( quitCalls, 0 );
	assert.equal( removeRuntimeAuthHeaderCalls, 0 );

	finishShutdown();
	await new Promise( ( resolve ) => setImmediate( resolve ) );
	assert.equal( quitCalls, 1 );
	assert.equal( removeRuntimeAuthHeaderCalls, 1 );
} );

test( 'quitting while the page asks to stay asks first, then stops PHP', async () => {
	const { app, calls, window } = await startWithSite( { choose: () => 0 } );
	window.url = SITE_URL;
	window.blocksUnload = true;

	const event = quitEvent();
	app.emit( 'before-quit', event );
	await nextTick();

	assert.equal( event.preventDefaultCalled, true );
	assert.equal( calls.dialogs.length, 1 );
	assert.equal( calls.dialogs[ 0 ].message, 'Quit Cortext?' );
	// The page was gone before PHP stopped, and the app quit after.
	assert.equal( calls.urlAtStop, 'about:blank' );
	assert.equal( calls.stop, 1 );
	assert.equal( calls.quit, 1 );
} );

test( 'Stay keeps the site running, and the next quit asks again', async () => {
	let answer = 1;
	const { app, calls, window } = await startWithSite( {
		choose: () => answer,
	} );
	window.url = SITE_URL;
	window.blocksUnload = true;

	const quit = quitEvent();
	app.emit( 'before-quit', quit );
	await nextTick();

	assert.equal( quit.preventDefaultCalled, true );
	assert.equal( calls.dialogs.length, 1 );
	assert.equal( window.url, SITE_URL );
	assert.equal( calls.stop, 0 );
	assert.equal( calls.quit, 0 );

	// No longer quitting: a reload asks about reloading.
	window.webContents.emit( 'will-prevent-unload', quitEvent() );
	assert.equal( calls.dialogs[ 1 ].message, 'Reload Cortext?' );

	answer = 0;
	const close = quitEvent();
	window.emit( 'close', close );
	await nextTick();

	assert.equal( close.preventDefaultCalled, true );
	assert.equal( calls.dialogs.length, 3 );
	assert.equal( calls.dialogs[ 2 ].message, 'Quit Cortext?' );
	assert.equal( calls.stop, 1 );
	assert.equal( calls.quit, 1 );
} );

test( 'Stay during an update restart keeps the window and PHP', async () => {
	const { calls, updaterOptions, window } = await startWithSite();
	window.url = SITE_URL;
	window.blocksUnload = true;

	assert.equal( await updaterOptions.prepareQuit(), false );
	assert.equal( window.url, SITE_URL );

	// Without the updater's go-ahead, closing still goes through the quit path.
	const closeEvent = quitEvent();
	window.emit( 'close', closeEvent );
	await nextTick();
	assert.equal( closeEvent.preventDefaultCalled, true );
	assert.equal( calls.dialogs.length, 2 );
	assert.equal( calls.stop, 0 );
} );

test( 'a failed stop brings the site back for the retry', async () => {
	const { app, calls, window } = await startWithSite( {
		choose: () => 0,
		stopRuntime: () =>
			Promise.reject( new Error( 'PHP is still running' ) ),
	} );
	window.url = SITE_URL;

	app.emit( 'before-quit', quitEvent() );
	await nextTick();

	assert.equal( calls.urlAtStop, 'about:blank' );
	assert.equal( calls.quit, 0 );
	assert.equal( calls.errors.length, 1 );
	assert.equal( window.url, SITE_URL );
} );

test( 'a failed stop shows the error page when the site doesn’t come back', async () => {
	const { app, calls, window } = await startWithSite( {
		stopRuntime: () =>
			Promise.reject( new Error( 'PHP is still running' ) ),
	} );
	window.url = SITE_URL;
	window.unreachableUrls.add( SITE_URL );

	app.emit( 'before-quit', quitEvent() );
	await nextTick();

	assert.equal( calls.errors.length, 1 );
	assert.equal( window.url, 'cortext-shell://app/error' );
} );

test( 'PHP exiting on its own quits without asking', async () => {
	let runtimeOptions;
	const { app, calls, window } = await startWithSite( {
		startRuntime: ( options ) => {
			runtimeOptions = options;
			return runtimeHandle();
		},
	} );
	window.url = SITE_URL;
	window.blocksUnload = true;

	runtimeOptions.onUnexpectedExit();
	assert.equal( calls.quit, 1 );
	// app.quit() leads to before-quit.
	app.emit( 'before-quit', quitEvent() );
	await nextTick();

	assert.equal( calls.dialogs.length, 0 );
	assert.equal( calls.quit, 2 );
} );

test( 'a page asking to stay outside a quit asks to reload', async () => {
	const { calls, window } = await startWithSite( { choose: () => 0 } );

	const event = quitEvent();
	window.webContents.emit( 'will-prevent-unload', event );

	assert.equal( calls.dialogs[ 0 ].message, 'Reload Cortext?' );
	assert.equal( event.preventDefaultCalled, true );
} );

test( 'closing during site preparation never starts the runtime', async () => {
	let finishExtraction;
	let quitCalls = 0;
	let refreshCalls = 0;
	let startCalls = 0;
	let stopCalls = 0;
	const windows = [];
	const extractionFinished = new Promise( ( resolve ) => {
		finishExtraction = resolve;
	} );

	const FakeWindow = fakeWindowClass( windows );

	const app = new EventEmitter();
	Object.assign( app, {
		isPackaged: false,
		name: 'Cortext',
		getPath: ( name ) => `/tmp/cortext-${ name }`,
		getVersion: () => '1.0.0',
		quit: () => {
			quitCalls += 1;
		},
		whenReady: () => Promise.resolve(),
	} );

	loadMain(
		app,
		async () => {
			stopCalls += 1;
		},
		undefined,
		{
			BrowserWindow: FakeWindow,
			ensureSiteFromSnapshot: () => extractionFinished,
			Menu: { setApplicationMenu: () => {} },
			refreshSiteIfOutdated: async () => {
				refreshCalls += 1;
			},
			startRuntime: () => {
				startCalls += 1;
				return runtimeHandle();
			},
		}
	);

	for ( let attempt = 0; attempt < 5 && windows.length === 0; attempt++ ) {
		await new Promise( ( resolve ) => setImmediate( resolve ) );
	}
	assert.equal( windows.length, 1 );

	const closeEvent = quitEvent();
	windows[ 0 ].emit( 'close', closeEvent );
	await new Promise( ( resolve ) => setImmediate( resolve ) );
	assert.equal( closeEvent.preventDefaultCalled, true );
	assert.equal( stopCalls, 1 );
	assert.equal( quitCalls, 1 );

	finishExtraction();
	await new Promise( ( resolve ) => setImmediate( resolve ) );
	assert.equal( refreshCalls, 0 );
	assert.equal( startCalls, 0 );
} );

test( 'closing while runtime storage is cleared never finishes startup', async () => {
	let finishStorageClear;
	let markStorageClearStarted;
	let installHeaderCalls = 0;
	let runtimeLoadCalls = 0;
	let quitCalls = 0;
	let stopCalls = 0;
	const windows = [];
	const storageClearFinished = new Promise( ( resolve ) => {
		finishStorageClear = resolve;
	} );
	const storageClearStarted = new Promise( ( resolve ) => {
		markStorageClearStarted = resolve;
	} );

	const FakeWindow = fakeWindowClass( windows, {
		onLoadURL: ( url ) => {
			if ( url.startsWith( 'http://127.0.0.1:' ) ) {
				runtimeLoadCalls += 1;
			}
		},
	} );

	const app = new EventEmitter();
	Object.assign( app, {
		isPackaged: false,
		name: 'Cortext',
		getPath: ( name ) => `/tmp/cortext-${ name }`,
		getVersion: () => '1.0.0',
		quit: () => {
			quitCalls += 1;
		},
		whenReady: () => Promise.resolve(),
	} );

	loadMain(
		app,
		async () => {
			stopCalls += 1;
		},
		undefined,
		{
			BrowserWindow: FakeWindow,
			installRuntimeAuthHeader: () => {
				installHeaderCalls += 1;
				return () => {};
			},
			Menu: { setApplicationMenu: () => {} },
			runtimeSession: {
				clearStorageData: () => {
					markStorageClearStarted();
					return storageClearFinished;
				},
			},
			startRuntime: runtimeHandle,
		}
	);

	await storageClearStarted;
	assert.equal( windows.length, 1 );

	const closeEvent = quitEvent();
	windows[ 0 ].emit( 'close', closeEvent );
	await new Promise( ( resolve ) => setImmediate( resolve ) );
	assert.equal( closeEvent.preventDefaultCalled, true );
	assert.equal( stopCalls, 1 );
	assert.equal( quitCalls, 1 );

	finishStorageClear();
	await new Promise( ( resolve ) => setImmediate( resolve ) );
	assert.equal( installHeaderCalls, 0 );
	assert.equal( runtimeLoadCalls, 0 );
} );
