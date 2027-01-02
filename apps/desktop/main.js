// Electron serves the shell pages with Node's fetch classes, which read the
// global `performance` once, the first time they load. In some CI launches
// that global was undefined by then, so every shell page failed with
// ERR_UNEXPECTED for the rest of the session. Load them now, while it's set.
globalThis.performance ??= require( 'node:perf_hooks' ).performance;
void globalThis.Response;

const {
	app,
	BrowserWindow,
	dialog,
	Menu,
	nativeTheme,
	protocol,
	session,
	shell,
} = require( 'electron' );
const crypto = require( 'crypto' );
const path = require( 'path' );
const fs = require( 'fs' );
const { watchAiTools } = require( './lib/ai-tools-watch' );
const {
	LEGACY_PORT,
	RUNTIME_AUTH_HEADER,
	isValidPort,
	startRuntime,
	stopRuntime,
	updateStatistics,
} = require( './lib/runtime' );
const {
	hasOrigin,
	installRuntimeAuthHeader,
	isTrustedRuntimeFrame,
} = require( './lib/runtime-session' );
const { installSessionPermissions } = require( './lib/session-permissions' );
const {
	installAttachmentDownloads,
	isAttachmentUrl,
	isDocumentLinkUrl,
} = require( './lib/local-links' );
const {
	ERROR_URL,
	LOADING_URL,
	installShellProtocol,
	loadShellPage,
	registerShellScheme,
} = require( './lib/shell-protocol' );
const {
	READ_SHOWN,
	launchMessage,
	rememberShown,
	shellColors,
	shellScheme,
} = require( './lib/shell-appearance' );
const { secureWebPreferences } = require( './lib/web-preferences' );
const {
	scheduleUpdateCheck,
	checkForUpdatesInteractive,
	isReleaseBuild,
	isUpdateReadyToInstall,
	setAutoDownload,
} = require( './lib/auto-update' );
const {
	ensureSiteFromSnapshot,
	pendingSiteWork,
	refreshSiteIfOutdated,
	recoverInterruptedSwap,
} = require( './lib/site-refresh' );
const { holdSite } = require( './lib/site-hold' );
const { buildAppMenu } = require( './lib/menu' );
const { getSecretKey } = require( './lib/secret-key' );
const settings = require( './lib/settings' );

// Bundled resources (the snapshot and the PHP runtime) sit next to the app in
// dev and under `process.resourcesPath` once packaged into the .app.
const RESOURCES_DIR = app.isPackaged ? process.resourcesPath : __dirname;
const SNAPSHOT_ZIP = path.join( RESOURCES_DIR, 'snapshot.zip' );
const APP_ICON = path.join( __dirname, 'assets/icon.png' );
const LOADING_PAGE = path.resolve( __dirname, 'loading.html' );
const ERROR_PAGE = path.resolve( __dirname, 'error.html' );
const RUNTIME_SESSION_PARTITION = 'persist:cortext';
const LOOK_READ_TIMEOUT_MS = 500;
const SAVE_TIMEOUT_MS = 5000;
// How often to update the database's planner statistics while the app is open,
// so they follow a large import.
const STATISTICS_INTERVAL_MS = 10 * 60 * 1000;
// The local shell pages Cortext loads itself, before and instead of the runtime.
const TRUSTED_DOCUMENT_URLS = [ LOADING_URL, ERROR_URL ];

// Electron requires scheme registration before app.ready. Install the handler
// on the runtime session once it exists.
registerShellScheme( protocol );

// Dev runs and tests stay out of the keychain. It asks for permission again
// whenever the Electron binary changes.
if ( ! app.isPackaged ) {
	app.commandLine.appendSwitch( 'use-mock-keychain' );
}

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
let allowQuit = false;
let updaterQuitRequested = false;
let runtimeStopPromise = null;
let appQuitPromise = null;
// What the loading page says this launch; see `launchMessage`.
let launch = { status: '', note: '' };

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
	quitting = true;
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

// Saves what the page hasn't yet, while PHP can still take it. Quitting goes
// ahead if the save fails or takes too long.
async function saveBeforeQuit() {
	// The loading and error pages have nothing to save, and a page still loading
	// wouldn't answer until it's done.
	if ( ! runtimeHandle || ! mainWindow ) {
		return;
	}
	const { webContents } = mainWindow;
	if ( webContents.isLoadingMainFrame() ) {
		return;
	}
	let timer;
	try {
		await Promise.race( [
			webContents.executeJavaScript( 'window.cortextSaveBeforeQuit?.()' ),
			new Promise( ( resolve, reject ) => {
				timer = setTimeout(
					() => reject( new Error( 'the save took too long' ) ),
					SAVE_TIMEOUT_MS
				);
			} ),
		] );
	} catch ( error ) {
		console.error(
			'[cortext-desktop] failed to save before quitting:',
			error
		);
	} finally {
		clearTimeout( timer );
	}
}

function quitAfterRuntimeStops() {
	if ( appQuitPromise ) {
		return appQuitPromise;
	}
	quitting = true;
	// Reads the look meanwhile: the page is still there until the app quits,
	// and the read doesn't need PHP. A page that doesn't answer in time
	// keeps the look it had; quitting never waits on it.
	appQuitPromise = Promise.all( [
		saveBeforeQuit().then( stopRuntimeBeforeQuit ),
		Promise.race( [
			rememberAppearance( mainWindow ),
			new Promise( ( resolve ) =>
				setTimeout( resolve, LOOK_READ_TIMEOUT_MS )
			),
		] ),
	] )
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
			dialog.showErrorBox(
				"Cortext couldn't quit",
				`The local PHP process is still running. Try quitting Cortext again.\n\n${ String(
					err?.message || err
				) }`
			);
			return false;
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

function configureTrustedWindow( win, runtimeOrigin ) {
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
	// Cortext never opens a second window. Attachments download and open in
	// the system app; document links load here and the site redirects them
	// into the app. The handler can't tell which frame opened the link, so
	// other local URLs stay closed: an embed must not steer this window.
	webContents.setWindowOpenHandler( ( { url } ) => {
		if ( ! hasOrigin( url, runtimeOrigin ) ) {
			openExternalUrl( url );
		} else if ( isAttachmentUrl( url, runtimeOrigin ) ) {
			// Starts from this page, so the request carries the runtime token.
			webContents.downloadURL( url );
		} else if ( isDocumentLinkUrl( url, runtimeOrigin ) ) {
			win.loadURL( url ).catch( ( error ) => {
				// The page asked to stay, or a redirect replaced the load.
				if ( error?.code !== 'ERR_ABORTED' ) {
					console.error(
						'[cortext-desktop] failed to open local link:',
						error
					);
				}
			} );
		}
		return { action: 'deny' };
	} );
}

// The loading and error pages take the scheme and colors the app last showed.
function shellAppearance() {
	const remembered = settings.get( 'appearance' );
	const colorScheme = shellScheme(
		remembered,
		nativeTheme.shouldUseDarkColors
	);
	return { colorScheme, ...shellColors( remembered, colorScheme ) };
}

function shellPageValues() {
	return { ...shellAppearance(), ...launch };
}

// Remembers the scheme and colors the app shows, for the next launch's
// loading page. Shell pages have nothing to read and leave it as it was.
async function rememberAppearance( win ) {
	if ( ! win ) {
		return;
	}
	try {
		const shown = await win.webContents.executeJavaScript( READ_SHOWN );
		settings.set(
			'appearance',
			rememberShown( settings.get( 'appearance' ), shown )
		);
	} catch ( error ) {
		console.error( '[cortext-desktop] failed to read the look:', error );
	}
}

function createWindow( runtimeSession ) {
	const win = new BrowserWindow( {
		width: 1280,
		height: 800,
		title: 'Cortext',
		icon: APP_ICON,
		backgroundColor: shellAppearance().background,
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
	win.webContents.on(
		'did-fail-load',
		( event, errorCode, errorDescription, validatedURL, isMainFrame ) => {
			// ERR_ABORTED (-3) is a navigation replaced by another one.
			if ( isMainFrame && errorCode !== -3 ) {
				console.error(
					`[cortext-desktop] failed to load ${ validatedURL }: ${ errorDescription } (${ errorCode })`
				);
			}
		}
	);
	// On quit, PHP stops before the window closes, so a page asking to stay
	// can't be answered: Stay would leave a window with no site behind it.
	// Let that unload through, as a browser tab's Leave would.
	win.webContents.on( 'will-prevent-unload', ( event ) => {
		if ( quitting ) {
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
	} catch ( err ) {
		// ERR_ABORTED means another navigation, such as a reload, replaced this
		// one; the window is still on its way to the site.
		if ( err?.code !== 'ERR_ABORTED' ) {
			console.error(
				'[cortext-desktop] failed to reach PHP server:',
				err
			);
			await loadShellPage( win, ERROR_URL );
			return;
		}
	}
	void rememberAppearance( win );
	if ( ! app.isPackaged && process.env.CORTEXT_DEVTOOLS !== '0' ) {
		win.webContents.openDevTools( { mode: 'detach' } );
	}
	scheduleUpdateCheck( {
		window: win,
		onState: refreshMenu,
		prepareQuit: async () => {
			// The updater closes the window before the app quits.
			await saveBeforeQuit();
			updaterQuitRequested = true;
			quitting = true;
		},
		autoDownload: settings.get( 'autoInstallUpdates' ),
	} );
}

// The page reads the AI tools' activity again when it hears this event.
function tellPageAboutAiTools( win, siteRoot ) {
	try {
		const stop = watchAiTools( {
			siteRoot,
			onChange: () =>
				win.webContents
					.executeJavaScript(
						"window.dispatchEvent( new Event( 'cortext-ai-tools-change' ) )"
					)
					.catch( () => {} ),
		} );
		win.once( 'closed', stop );
	} catch ( error ) {
		console.error( '[cortext-desktop] AI tools:', error );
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
			pageValues: shellPageValues,
		} );

		if (
			process.platform === 'darwin' &&
			app.dock &&
			fs.existsSync( APP_ICON )
		) {
			app.dock.setIcon( APP_ICON );
		}

		const siteRoot = getSiteRoot();
		launch = launchMessage(
			pendingSiteWork( {
				snapshotZip: SNAPSHOT_ZIP,
				siteRoot,
				version: app.getVersion(),
			} )
		);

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
		await loadShellPage( win, LOADING_URL );
		if ( quitting ) {
			return;
		}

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
			holdSite: () => holdSite( { appDir: RESOURCES_DIR, siteRoot } ),
		} );
		if ( quitting ) {
			return;
		}
		const wordpressDir = path.join( siteRoot, 'wordpress' );
		const runtimePort = preferredRuntimePort(
			settings.get( 'runtimePort' ),
			hadExistingSite
		);

		// Only installed release builds count towards usage statistics; dev
		// runs, branch builds and the e2e suite don't.
		if (
			! app.isPackaged ||
			! isReleaseBuild() ||
			process.env.CORTEXT_E2E === '1'
		) {
			process.env.CORTEXT_DESKTOP_NO_USAGE_STATS = '1';
		}
		const secretKey = await getSecretKey();
		if ( quitting ) {
			return;
		}
		runtimeHandle = startRuntime( {
			appDir: RESOURCES_DIR,
			authToken,
			secretKey,
			port: runtimePort,
			wordpressDir,
			runtimeStateDir: path.join(
				app.getPath( 'temp' ),
				'cortext-desktop-runtime'
			),
			onUnexpectedExit: () => {
				if ( ! quitting ) {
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
		installAttachmentDownloads( runtimeSession, {
			runtimeOrigin,
			downloadsDir: () => app.getPath( 'downloads' ),
			openPath: ( filePath ) => shell.openPath( filePath ),
			showItemInFolder: ( filePath ) =>
				shell.showItemInFolder( filePath ),
		} );
		configureTrustedWindow( win, runtimeOrigin );
		await loadSite( win, runtimeOrigin );
		updateStatistics( runtimeHandle );
		setInterval(
			() => updateStatistics( runtimeHandle ),
			STATISTICS_INTERVAL_MS
		);
		tellPageAboutAiTools( win, siteRoot );
	} catch ( err ) {
		if ( quitting ) {
			return;
		}
		console.error( '[cortext-desktop]', err );
		if ( win ) {
			void loadShellPage( win, ERROR_URL );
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
