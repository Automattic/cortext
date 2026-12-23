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
	installAttachmentDownloads,
	isAttachmentUrl,
	isDocumentLinkUrl,
	pathToShow,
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
const { buildAppMenu } = require( './lib/menu' );
const { createMarkdownFolder } = require( './lib/markdown-folder' );
const settings = require( './lib/settings' );

// Bundled resources (the snapshot and the PHP runtime) sit next to the app in
// dev and under `process.resourcesPath` once packaged into the .app.
const RESOURCES_DIR = app.isPackaged ? process.resourcesPath : __dirname;
const SNAPSHOT_ZIP = path.join( RESOURCES_DIR, 'snapshot.zip' );
const APP_ICON = path.join( __dirname, 'assets/icon.png' );
// The loading page shows the app icon on light backgrounds, and the outlined
// mark of the app's sidebar on dark ones, where the app icon fades out.
const LOADING_ICONS = {
	light: APP_ICON,
	dark: path.join( __dirname, 'assets/loading-icon.png' ),
};
const LOADING_PAGE = path.resolve( __dirname, 'loading.html' );
const ERROR_PAGE = path.resolve( __dirname, 'error.html' );
const RUNTIME_SESSION_PARTITION = 'persist:cortext';
const LOOK_READ_TIMEOUT_MS = 500;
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
let allowQuit = false;
let updaterQuitRequested = false;
let runtimeStopPromise = null;
let appQuitPromise = null;
// What the loading page says this launch; see `launchMessage`.
let launch = { status: '', note: '' };
let markdownFolder = null;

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
			.then( () => {
				markdownFolder?.close();
				return stopRuntime( runtimeHandle );
			} )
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

function quitAfterRuntimeStops() {
	if ( appQuitPromise ) {
		return appQuitPromise;
	}
	// Reads the look while PHP stops: the page is still there until the app
	// quits, and the read doesn't need PHP. A page that doesn't answer in time
	// keeps the look it had; quitting never waits on it.
	appQuitPromise = Promise.all( [
		stopRuntimeBeforeQuit(),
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
			folderAvailable: markdownFolder !== null,
			folderEnabled: markdownFolder?.isEnabled() ?? false,
			onChooseFolder: () => void chooseMarkdownFolder(),
			onStopFolder: () => void stopMarkdownFolder(),
		} )
	);
}

// Tells the open page about the documents folder.
function tellPage( event, detail ) {
	const win = mainWindow;
	if (
		! win ||
		win.isDestroyed() ||
		! hasOrigin( win.webContents.getURL(), runtimeHandle?.origin )
	) {
		return;
	}
	win.webContents
		.executeJavaScript(
			`window.dispatchEvent( new CustomEvent( '${ event }', { detail: ${ JSON.stringify(
				detail
			) } } ) );`
		)
		.catch( ( error ) => {
			console.error(
				'[cortext-desktop] failed to tell the page about the folder:',
				error
			);
		} );
}

// Files changed documents or conflicts, so the page can reload them.
function notifyFolderChanged( detail ) {
	tellPage( 'cortext-folder-changed', detail );
}

// Writing or reading a large folder takes minutes, so the page and the Dock
// or taskbar icon show how it goes.
function showFolderProgress( progress ) {
	if ( mainWindow && ! mainWindow.isDestroyed() ) {
		mainWindow.setProgressBar( progress?.done ?? -1 );
	}
	tellPage( 'cortext-folder-progress', progress );
}

async function chooseMarkdownFolder() {
	if ( ! markdownFolder ) {
		return;
	}
	const { canceled, filePaths } = await dialog.showOpenDialog( mainWindow, {
		title: 'Keep Documents in a Folder',
		// Files don't carry Cortext's access: anything that reads the
		// folder, like a sync service or a Git remote, reads every one.
		message:
			'Every document you can open goes in this folder as a Markdown file, private ones too. Anything that can read the folder can read them.',
		buttonLabel: 'Choose',
		properties: [ 'openDirectory', 'createDirectory' ],
	} );
	if ( canceled || ! filePaths.length ) {
		return;
	}
	try {
		await markdownFolder.choose( filePaths[ 0 ] );
	} catch ( error ) {
		console.error( '[cortext-desktop] failed to choose a folder:', error );
		await dialog.showMessageBox( mainWindow, {
			type: 'error',
			message: "Cortext couldn't keep documents in that folder",
			detail: String( error?.message || error ),
		} );
	}
}

async function stopMarkdownFolder() {
	try {
		await markdownFolder?.stop();
	} catch ( error ) {
		console.error( '[cortext-desktop] failed to stop the folder:', error );
		await dialog.showMessageBox( mainWindow, {
			type: 'error',
			message: "Cortext couldn't stop keeping documents in the folder",
			detail: String( error?.message || error ),
		} );
	}
}

// Picks up the folder the site keeps documents in, if any. A folder that is
// gone stays chosen on the site; Cortext just doesn't watch it.
async function startMarkdownFolder( runtimeOrigin, authToken ) {
	const folder = createMarkdownFolder( {
		origin: runtimeOrigin,
		authHeader: RUNTIME_AUTH_HEADER,
		authToken,
		onChanged: notifyFolderChanged,
		onEnabledChange: refreshMenu,
		onProgress: showFolderProgress,
	} );
	try {
		const state = await folder.getState();
		if ( quitting ) {
			return;
		}
		markdownFolder = folder;
		if ( state?.enabled && state.path && fs.existsSync( state.path ) ) {
			await folder.resume( state.path );
		}
	} catch ( error ) {
		// The site has no folder routes, so the menu items stay off.
		console.error(
			'[cortext-desktop] markdown folder unavailable:',
			error
		);
	}
	refreshMenu();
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
		} else if ( pathToShow( url, runtimeOrigin ) !== null ) {
			const file = markdownFolder?.find(
				pathToShow( url, runtimeOrigin )
			);
			if ( file ) {
				shell.showItemInFolder( file );
			}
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
	const appearance = shellAppearance();
	return {
		...appearance,
		...launch,
		icon: iconDataUrl( appearance.colorScheme ),
	};
}

const iconDataUrls = {};
function iconDataUrl( scheme ) {
	if ( iconDataUrls[ scheme ] === undefined ) {
		try {
			iconDataUrls[ scheme ] = `data:image/png;base64,${ fs
				.readFileSync( LOADING_ICONS[ scheme ] )
				.toString( 'base64' ) }`;
		} catch {
			iconDataUrls[ scheme ] = '';
		}
	}
	return iconDataUrls[ scheme ];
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
		prepareQuit: () => {
			updaterQuitRequested = true;
			quitting = true;
		},
		autoDownload: settings.get( 'autoInstallUpdates' ),
	} );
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
		if ( quitting ) {
			return;
		}
		await startMarkdownFolder( runtimeOrigin, authToken );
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
