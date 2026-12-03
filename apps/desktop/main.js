const {
	app,
	BrowserWindow,
	dialog,
	Menu,
	protocol,
	session,
	shell,
} = require( 'electron' );
const crypto = require( 'crypto' );
const path = require( 'path' );
const fs = require( 'fs' );
const {
	LEGACY_PORT,
	RUNTIME_AUTH_HEADER,
	isValidPort,
	startRuntime,
	stopRuntime,
} = require( './lib/runtime' );
const {
	hasOrigin,
	installRuntimeAuthHeader,
	isTrustedRuntimeFrame,
} = require( './lib/runtime-session' );
const { installSessionPermissions } = require( './lib/session-permissions' );
const {
	ERROR_URL,
	LOADING_URL,
	installShellProtocol,
	registerShellScheme,
} = require( './lib/shell-protocol' );
const { secureWebPreferences } = require( './lib/web-preferences' );
const {
	scheduleUpdateCheck,
	checkForUpdatesInteractive,
	isUpdateReadyToInstall,
	setAutoDownload,
} = require( './lib/auto-update' );
const {
	ensureSiteFromSnapshot,
	refreshSiteIfOutdated,
	recoverInterruptedSwap,
} = require( './lib/site-refresh' );
const { buildAppMenu } = require( './lib/menu' );
const settings = require( './lib/settings' );

// Bundled resources (the snapshot and the PHP runtime) sit next to the app in
// dev and under `process.resourcesPath` once packaged into the .app.
const RESOURCES_DIR = app.isPackaged ? process.resourcesPath : __dirname;
const SNAPSHOT_ZIP = path.join( RESOURCES_DIR, 'snapshot.zip' );
const APP_ICON = path.join( __dirname, 'assets/icon.png' );
const LOADING_PAGE = path.resolve( __dirname, 'loading.html' );
const ERROR_PAGE = path.resolve( __dirname, 'error.html' );
const RUNTIME_SESSION_PARTITION = 'persist:cortext';
// The local shell pages Cortext loads itself, before and instead of the runtime.
const TRUSTED_DOCUMENT_URLS = [ LOADING_URL, ERROR_URL ];

// Electron requires scheme registration before app.ready. Install the handler
// on the runtime session once it exists.
registerShellScheme( protocol );

// One instance owns the extracted site and the runtime port. A second launch
// would extract on top of the first one's half-written files, so hand focus
// back to the window already running and leave.
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if ( ! hasSingleInstanceLock ) {
	app.exit( 0 );
}

let runtimeHandle = null;
let removeRuntimeAuthHeader = null;
let mainWindow = null;
let quitting = false;
const childWindows = new Set();
let allowQuit = false;
let updaterQuitRequested = false;
let runtimeStopPromise = null;
let appQuitPromise = null;

function getSiteRoot() {
	return path.join( app.getPath( 'userData' ), 'site' );
}

function preferredRuntimePort( storedPort, hadExistingSite ) {
	if ( isValidPort( storedPort ) ) {
		return storedPort;
	}
	return hadExistingSite ? LEGACY_PORT : undefined;
}

function stopRuntimeBeforeQuit() {
	if ( ! runtimeStopPromise ) {
		runtimeStopPromise = Promise.resolve()
			.then( () => stopRuntime( runtimeHandle ) )
			.then( () => {
				runtimeHandle = null;
				if ( removeRuntimeAuthHeader ) {
					removeRuntimeAuthHeader();
					removeRuntimeAuthHeader = null;
				}
			} )
			.catch( ( error ) => {
				runtimeStopPromise = null;
				quitting = false;
				throw error;
			} );
	}
	return runtimeStopPromise;
}

// Navigating the main window off the site runs the page's beforeunload while
// PHP still answers, so a page that asks to stay gets asked (see
// will-prevent-unload) and Stay keeps a working site. Resolves
// with `stayed` when the user kept the page, and with the URL it left so a
// failed quit can bring it back.
async function leaveSitePage() {
	quitting = true;
	const win = mainWindow;
	const origin = runtimeHandle?.origin;
	const url = win && ! win.isDestroyed() ? win.webContents.getURL() : '';
	if ( ! origin || ! hasOrigin( url, origin ) ) {
		return { stayed: false, leftUrl: null };
	}
	try {
		await win.loadURL( 'about:blank' );
		return { stayed: false, leftUrl: url };
	} catch ( error ) {
		if ( error?.code !== 'ERR_ABORTED' ) {
			return { stayed: false, leftUrl: null };
		}
		quitting = false;
		return { stayed: true, leftUrl: null };
	}
}

// The runtime only accepts requests from its own pages and the shell pages,
// so the way back from about:blank goes through the loading page.
function restoreSitePage( win, url ) {
	void win
		.loadURL( LOADING_URL )
		.then( () => win.loadURL( url ) )
		.catch( () => win.loadURL( ERROR_URL ) );
}

function quitAfterRuntimeStops() {
	if ( appQuitPromise ) {
		return appQuitPromise;
	}
	appQuitPromise = leaveSitePage().then( ( { stayed, leftUrl } ) => {
		if ( stayed ) {
			appQuitPromise = null;
			return false;
		}
		return stopRuntimeBeforeQuit()
			.then( () => {
				allowQuit = true;
				app.quit();
				return true;
			} )
			.catch( ( err ) => {
				console.error(
					'[cortext-desktop] failed to stop PHP before quitting:',
					err
				);
				runtimeStopPromise = null;
				appQuitPromise = null;
				quitting = false;
				if ( leftUrl && mainWindow && ! mainWindow.isDestroyed() ) {
					restoreSitePage( mainWindow, leftUrl );
				}
				dialog.showErrorBox(
					"Cortext couldn't quit",
					`The local PHP process is still running. Try quitting Cortext again.\n\n${ String(
						err?.message || err
					) }`
				);
				return false;
			} );
	} );
	return appQuitPromise;
}

function refreshMenu() {
	Menu.setApplicationMenu(
		buildAppMenu( {
			updateLabel: isUpdateReadyToInstall()
				? 'Restart to Apply Update'
				: 'Check for Updates…',
			onUpdateItem: () => checkForUpdatesInteractive(),
			autoInstallUpdates: settings.get( 'autoInstallUpdates' ),
			onToggleAutoInstall: ( enabled ) => {
				settings.set( 'autoInstallUpdates', enabled );
				setAutoDownload( enabled );
			},
			enableDevTools: ! app.isPackaged,
		} )
	);
}

function isAllowedTopLevelUrl( url, runtimeOrigin ) {
	return (
		hasOrigin( url, runtimeOrigin ) || TRUSTED_DOCUMENT_URLS.includes( url )
	);
}

// Third-party frames may render so blocks such as Embed keep working. They
// cannot reach the runtime: the token only rides on requests whose frame origin
// is Cortext's own, and that origin is inherited, not claimed.
function isAllowedFrameUrl( url, runtimeOrigin ) {
	if ( url === 'about:blank' || url === 'about:srcdoc' ) {
		return true;
	}
	// The editor canvas is a blob: frame, which carries the runtime origin.
	if ( hasOrigin( url, runtimeOrigin ) ) {
		return true;
	}
	try {
		return [ 'http:', 'https:' ].includes( new URL( url ).protocol );
	} catch {
		return false;
	}
}

function isAllowedDocumentUrl( url, isMainFrame, runtimeOrigin ) {
	return isMainFrame
		? isAllowedTopLevelUrl( url, runtimeOrigin )
		: isAllowedFrameUrl( url, runtimeOrigin );
}

function openExternalUrl( url ) {
	let protocol;
	try {
		protocol = new URL( url ).protocol;
	} catch {
		return;
	}
	if ( ! [ 'http:', 'https:', 'mailto:' ].includes( protocol ) ) {
		return;
	}

	setImmediate( () => {
		shell.openExternal( url ).catch( ( error ) => {
			console.error(
				'[cortext-desktop] failed to open external link:',
				error
			);
		} );
	} );
}

function configureTrustedWindow( win, runtimeSession, runtimeOrigin ) {
	win.on( 'page-title-updated', ( event ) => {
		event.preventDefault();
		win.setTitle( 'Cortext' );
	} );

	const { webContents } = win;
	webContents.on( 'will-navigate', ( event ) => {
		if ( ! isAllowedTopLevelUrl( event.url, runtimeOrigin ) ) {
			event.preventDefault();
			openExternalUrl( event.url );
			return;
		}
		// An embedded frame must not be able to steer the app window, even to a
		// runtime address.
		if (
			! isTrustedRuntimeFrame(
				event.initiator,
				runtimeOrigin,
				TRUSTED_DOCUMENT_URLS
			)
		) {
			event.preventDefault();
		}
	} );
	webContents.on( 'will-frame-navigate', ( event ) => {
		if (
			event.isMainFrame ||
			isAllowedDocumentUrl( event.url, false, runtimeOrigin )
		) {
			return;
		}
		event.preventDefault();
	} );
	webContents.on( 'will-redirect', ( event ) => {
		if (
			isAllowedDocumentUrl( event.url, event.isMainFrame, runtimeOrigin )
		) {
			return;
		}
		event.preventDefault();
	} );
	webContents.setWindowOpenHandler( ( { url } ) => {
		if ( ! hasOrigin( url, runtimeOrigin ) ) {
			openExternalUrl( url );
			return { action: 'deny' };
		}

		return {
			action: 'allow',
			createWindow: ( options ) =>
				createInternalWindow(
					options,
					runtimeSession,
					runtimeOrigin,
					win
				).webContents,
		};
	} );
}

function createInternalWindow(
	options,
	runtimeSession,
	runtimeOrigin,
	parent
) {
	const windowOptions = { ...options };
	const { webPreferences } = windowOptions;
	delete windowOptions.webPreferences;
	if (
		windowOptions.webContents &&
		windowOptions.webContents.session !== runtimeSession
	) {
		windowOptions.webContents.close( { waitForBeforeUnload: false } );
		throw new Error(
			'Refusing to create an internal window outside the runtime session.'
		);
	}
	const child = new BrowserWindow( {
		...windowOptions,
		parent,
		title: 'Cortext',
		icon: APP_ICON,
		backgroundColor: '#1d1d1d',
		webPreferences: secureWebPreferences(
			webPreferences,
			runtimeSession,
			! app.isPackaged
		),
	} );
	if ( child.webContents.session !== runtimeSession ) {
		child.destroy();
		throw new Error(
			'Internal window was created outside the runtime session.'
		);
	}
	childWindows.add( child );
	child.once( 'closed', () => {
		childWindows.delete( child );
	} );
	configureTrustedWindow( child, runtimeSession, runtimeOrigin );
	return child;
}

function createWindow( runtimeSession ) {
	const win = new BrowserWindow( {
		width: 1280,
		height: 800,
		title: 'Cortext',
		icon: APP_ICON,
		backgroundColor: '#1d1d1d',
		webPreferences: secureWebPreferences(
			{},
			runtimeSession,
			! app.isPackaged
		),
	} );
	win.on( 'close', ( event ) => {
		// electron-updater closes all windows before it emits before-quit. Allow
		// the windows to close; before-quit will wait for PHP.
		if ( allowQuit || updaterQuitRequested ) {
			return;
		}
		event.preventDefault();
		void quitAfterRuntimeStops();
	} );
	// The page asks to stay while an import runs or a failed save is
	// pending. Quitting reaches this from leaveSitePage, before PHP stops,
	// so Stay keeps a working site.
	win.webContents.on( 'will-prevent-unload', ( event ) => {
		const action = quitting ? 'Quit' : 'Reload';
		const choice = dialog.showMessageBoxSync( win, {
			type: 'warning',
			message: `${ action } Cortext?`,
			detail: `An import is still running or a change hasn't saved. ${
				quitting ? 'Quitting' : 'Reloading'
			} stops it.`,
			buttons: [ action, 'Stay' ],
			defaultId: 1,
			cancelId: 1,
		} );
		if ( choice === 0 ) {
			event.preventDefault();
		}
	} );

	return win;
}

async function loadSite( win, runtimeOrigin ) {
	try {
		await win.loadURL(
			`${ runtimeOrigin }/wp-admin/admin.php?page=cortext`
		);
		if ( ! app.isPackaged && process.env.CORTEXT_DEVTOOLS !== '0' ) {
			win.webContents.openDevTools( { mode: 'detach' } );
		}
		scheduleUpdateCheck( {
			window: win,
			onState: refreshMenu,
			prepareQuit: async () => {
				const { stayed } = await leaveSitePage();
				if ( stayed ) {
					return false;
				}
				updaterQuitRequested = true;
				return true;
			},
			autoDownload: settings.get( 'autoInstallUpdates' ),
		} );
	} catch ( err ) {
		console.error( '[cortext-desktop] failed to reach PHP server:', err );
		await win.loadURL( ERROR_URL );
	}
}

async function startDesktop() {
	let win = null;
	try {
		const authToken = crypto.randomBytes( 32 ).toString( 'hex' );
		const runtimeSession = session.fromPartition(
			RUNTIME_SESSION_PARTITION,
			{ cache: false }
		);
		installShellProtocol( runtimeSession, {
			loadingPage: LOADING_PAGE,
			errorPage: ERROR_PAGE,
		} );

		if (
			process.platform === 'darwin' &&
			app.dock &&
			fs.existsSync( APP_ICON )
		) {
			app.dock.setIcon( APP_ICON );
		}

		refreshMenu();
		win = createWindow( runtimeSession );
		mainWindow = win;
		win.once( 'closed', () => {
			if ( mainWindow === win ) {
				mainWindow = null;
			}
		} );
		// Load the loading screen before any site refresh so users never stare at
		// a blank window.
		await win.loadURL( LOADING_URL );

		const siteRoot = getSiteRoot();
		recoverInterruptedSwap( siteRoot );
		const hadExistingSite = fs.existsSync(
			path.join( siteRoot, 'wordpress' )
		);
		console.log( `[cortext-desktop] preparing site at ${ siteRoot }` );
		await ensureSiteFromSnapshot( {
			snapshotZip: SNAPSHOT_ZIP,
			siteRoot,
			version: app.getVersion(),
		} );
		if ( quitting ) {
			return;
		}
		// Update bundled WordPress/Cortext files before PHP starts. User data
		// stays in place.
		await refreshSiteIfOutdated( {
			snapshotZip: SNAPSHOT_ZIP,
			siteRoot,
			version: app.getVersion(),
		} );
		if ( quitting ) {
			return;
		}
		const wordpressDir = path.join( siteRoot, 'wordpress' );
		const runtimePort = preferredRuntimePort(
			settings.get( 'runtimePort' ),
			hadExistingSite
		);

		runtimeHandle = startRuntime( {
			appDir: RESOURCES_DIR,
			authToken,
			port: runtimePort,
			wordpressDir,
			runtimeStateDir: path.join(
				app.getPath( 'temp' ),
				'cortext-desktop-runtime'
			),
			onUnexpectedExit: () => {
				if ( ! quitting ) {
					// No site is left to stay on, so the quit doesn't ask.
					runtimeHandle = null;
					app.quit();
				}
			},
		} );

		await runtimeHandle.ready;
		if ( quitting ) {
			return;
		}
		const runtimeOrigin = runtimeHandle.origin;
		if ( settings.get( 'runtimePort' ) !== runtimeHandle.port ) {
			settings.set( 'runtimePort', runtimeHandle.port );
		}
		installSessionPermissions( runtimeSession, runtimeOrigin );
		await runtimeSession.clearStorageData( {
			origin: runtimeOrigin,
			storages: [ 'cookies', 'serviceworkers', 'cachestorage' ],
		} );
		if ( quitting ) {
			return;
		}
		removeRuntimeAuthHeader = installRuntimeAuthHeader( runtimeSession, {
			authHeader: RUNTIME_AUTH_HEADER,
			authToken,
			runtimeOrigin,
			trustedDocumentUrls: TRUSTED_DOCUMENT_URLS,
		} );
		configureTrustedWindow( win, runtimeSession, runtimeOrigin );
		await loadSite( win, runtimeOrigin );
	} catch ( err ) {
		if ( quitting ) {
			return;
		}
		console.error( '[cortext-desktop]', err );
		if ( win ) {
			win.loadURL( ERROR_URL );
		} else {
			app.quit();
		}
	}
}

if ( hasSingleInstanceLock ) {
	app.on( 'second-instance', () => {
		if ( ! mainWindow || mainWindow.isDestroyed() ) {
			return;
		}
		if ( mainWindow.isMinimized() ) {
			mainWindow.restore();
		}
		mainWindow.show();
		mainWindow.focus();
	} );

	app.whenReady().then( startDesktop );
}

app.on( 'window-all-closed', () => {
	app.quit();
} );

app.on( 'before-quit', ( event ) => {
	quitting = true;
	if ( allowQuit ) {
		return;
	}
	event.preventDefault();
	void quitAfterRuntimeStops();
} );
