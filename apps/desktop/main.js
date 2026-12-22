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
	ipcMain,
	Menu,
	nativeTheme,
	protocol,
	safeStorage,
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
const settings = require( './lib/settings' );
const {
	isPortableBlocks,
	liveDocumentPair,
	readChangeMarkers,
	requestJson,
	runManualSync,
	verifyRemote,
} = require( './lib/sync-runner' );
const { createLiveRelay } = require( './lib/live-relay' );
const {
	authorizationRequest,
	discoverAuthorizationEndpoint,
	parseAuthorizationRedirect,
	siteAddress,
} = require( './lib/remote-connect' );
const { createAutoSync } = require( './lib/auto-sync' );
const {
	createCredentialsStore,
	isCompletePairing,
} = require( './lib/credentials' );
const { createSingleFlight } = require( './lib/single-flight' );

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
const PRELOAD = path.join( __dirname, 'preload.js' );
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
let runtimeAuthToken = null;
let removeRuntimeAuthHeader = null;
let mainWindow = null;
let quitting = false;
let allowQuit = false;
let updaterQuitRequested = false;
let runtimeStopPromise = null;
let appQuitPromise = null;
// What the loading page says this launch; see `launchMessage`.
let launch = { status: '', note: '' };
let credentials = null;

function getCredentials() {
	if ( ! credentials ) {
		credentials = createCredentialsStore( {
			filePath: path.join(
				app.getPath( 'userData' ),
				'cortext-sync.json'
			),
			encryptor: {
				encryptString: ( value ) => safeStorage.encryptString( value ),
				decryptString: ( buffer ) =>
					safeStorage.decryptString( buffer ),
			},
		} );
	}
	return credentials;
}

function serializeBlocksInRenderer( sender, blocks ) {
	const input = JSON.stringify( blocks );
	return sender.executeJavaScript(
		`(() => {
			const serialize = globalThis.wp?.blocks?.__unstableSerializeAndClean;
			if ( typeof serialize !== 'function' ) {
				throw new Error( 'WordPress block serialization is unavailable.' );
			}
			return serialize( ${ input } );
		})()`
	);
}

function normalizeContentInRenderer( sender, content ) {
	const input = JSON.stringify( content );
	return sender.executeJavaScript(
		`(() => {
			const blocks = globalThis.wp?.blocks;
			if ( typeof blocks?.parse !== 'function' ) {
				throw new Error( 'WordPress block parsing is unavailable.' );
			}
			return blocks.__unstableSerializeAndClean( blocks.parse( ${ input } ) );
		})()`
	);
}

// The two sites a sync talks to, or null when either isn't ready.
function syncSites() {
	const pairing = getCredentials().load();
	if ( ! runtimeHandle?.origin || ! isCompletePairing( pairing ) ) {
		return null;
	}
	return {
		localUrl: runtimeHandle.origin,
		localHeaders: { [ RUNTIME_AUTH_HEADER ]: runtimeAuthToken },
		remoteUrl: pairing.remoteUrl,
		remoteCredentials: {
			username: pairing.username,
			applicationPassword: pairing.applicationPassword,
		},
	};
}

const runSyncSingleFlight = createSingleFlight( async ( sender ) => {
	if ( ! runtimeHandle ) {
		throw new Error( 'Cortext runtime is not running.' );
	}
	await runtimeHandle.ready;
	const sites = syncSites();
	if ( ! sites ) {
		throw new Error( 'Connect a remote Cortext site before syncing.' );
	}
	return runManualSync( {
		...sites,
		serializeBlocks: ( blocks ) =>
			serializeBlocksInRenderer( sender, blocks ),
		normalizeContent: ( content ) =>
			normalizeContentInRenderer( sender, content ),
	} );
} );

let lastSync = null;

// Remembers how the last sync went and tells the window, whoever started it.
function reportSync( { result, error } ) {
	lastSync = {
		at: new Date().toISOString(),
		result: result ?? null,
		error: error ? String( error.message || error ) : null,
	};
	if ( mainWindow && ! mainWindow.isDestroyed() ) {
		mainWindow.webContents.send( 'cortext-sync:outcome', lastSync );
	}
}

async function runAndReportSync( sender ) {
	try {
		const result = await runSyncSingleFlight( sender );
		reportSync( { result } );
		return result;
	} catch ( error ) {
		reportSync( { error } );
		throw error;
	}
}

const autoSync = createAutoSync( {
	isEnabled: () =>
		settings.get( 'autoSync' ) &&
		Boolean( mainWindow && ! mainWindow.isDestroyed() ),
	readMarkers: () => {
		const sites = syncSites();
		return sites ? readChangeMarkers( sites ) : null;
	},
	runSync: () => runSyncSingleFlight( mainWindow.webContents ),
	onResult: ( outcome ) => {
		if ( outcome.error ) {
			console.error(
				'[cortext-desktop] automatic sync failed:',
				outcome.error
			);
		}
		reportSync( outcome );
	},
} );

// Live editing: one relay per document open in this window's editors.
const liveDocuments = new Map();

function stopLiveEditing( postId ) {
	const entry = liveDocuments.get( postId );
	liveDocuments.delete( postId );
	entry?.relay?.stop();
}

async function startLiveEditing( postId ) {
	const sites = syncSites();
	if ( ! sites || ! mainWindow || mainWindow.isDestroyed() ) {
		return;
	}
	const entry = { relay: null };
	liveDocuments.set( postId, entry );
	const siteOrigins = [ sites.localUrl, sites.remoteUrl ];
	let pair = await liveDocumentPair( sites, postId, siteOrigins );
	if ( ! pair?.shared ) {
		// A sync brings the document to the other site and gives both one
		// editing history for it.
		await runAndReportSync( mainWindow.webContents ).catch( () => {} );
		pair = await liveDocumentPair( sites, postId, siteOrigins );
	}
	if ( ! pair?.shared || liveDocuments.get( postId ) !== entry ) {
		return;
	}
	entry.relay = createLiveRelay( {
		local: pair.local,
		remote: pair.remote,
		localPostId: pair.localPostId,
		remotePostId: pair.remotePostId,
		request: requestJson,
		isPortable: ( blocks ) => isPortableBlocks( blocks, siteOrigins ),
		localName: new URL( sites.remoteUrl ).host,
		remoteName: 'Cortext desktop',
		onStop: ( reason ) => {
			console.info( '[cortext-desktop] live editing stopped:', reason );
			if ( liveDocuments.get( postId ) === entry ) {
				liveDocuments.delete( postId );
			}
		},
	} );
	entry.relay.start();
}

let connecting = null;

// Opens the remote site's own approval screen in a separate window. Approving
// there hands the app a new Application Password for that account.
function approveInRemoteWindow( authorization ) {
	return new Promise( ( resolve, reject ) => {
		const approval = new BrowserWindow( {
			parent: mainWindow ?? undefined,
			modal: Boolean( mainWindow ),
			width: 900,
			height: 760,
			title: 'Connect to your site',
			webPreferences: secureWebPreferences(
				{},
				session.fromPartition( 'cortext-connect' ),
				! app.isPackaged
			),
		} );
		let settled = false;
		const finish = ( outcome ) => {
			if ( settled ) {
				return;
			}
			settled = true;
			if ( ! approval.isDestroyed() ) {
				approval.close();
			}
			if ( outcome instanceof Error ) {
				reject( outcome );
			} else {
				resolve( outcome );
			}
		};
		const readRedirect = ( event ) => {
			const outcome = parseAuthorizationRedirect(
				event.url,
				authorization.successUrl
			);
			if ( outcome ) {
				// The approval URL carries the password: never request it.
				event.preventDefault();
				finish( outcome );
			}
		};
		approval.webContents.on( 'will-redirect', readRedirect );
		approval.webContents.on( 'will-navigate', readRedirect );
		approval.webContents.setWindowOpenHandler( () => ( {
			action: 'deny',
		} ) );
		approval.on( 'closed', () =>
			finish( new Error( 'The connection was cancelled.' ) )
		);
		approval.loadURL( authorization.url ).catch( ( error ) => {
			if ( error?.code !== 'ERR_ABORTED' ) {
				finish( error );
			}
		} );
	} );
}

async function connectRemote( input ) {
	const siteUrl = siteAddress( input );
	const endpoint = await discoverAuthorizationEndpoint( siteUrl );
	const outcome = await approveInRemoteWindow(
		authorizationRequest( endpoint, siteUrl )
	);
	if ( ! outcome.approved ) {
		throw new Error( "The site didn't approve the connection." );
	}
	await verifyRemote( {
		remoteUrl: siteUrl,
		remoteCredentials: {
			username: outcome.username,
			applicationPassword: outcome.password,
		},
	} );
	return getCredentials().save( {
		remoteUrl: siteUrl,
		username: outcome.username,
		applicationPassword: outcome.password,
	} );
}

// Only Cortext's own pages may reach the sync bridge. Embedded content runs in
// other origins, and the loading and error pages never need it.
function trustedSyncHandler( handler ) {
	return ( event, ...args ) => {
		if (
			! runtimeHandle?.origin ||
			! isTrustedRuntimeFrame(
				event.senderFrame,
				runtimeHandle.origin,
				[]
			)
		) {
			throw new Error(
				'Blocked IPC request from an untrusted renderer.'
			);
		}
		return handler( event, ...args );
	};
}

ipcMain.handle(
	'cortext-sync:get-pairing',
	trustedSyncHandler( () => getCredentials().publicView() )
);

ipcMain.handle(
	'cortext-sync:clear-pairing',
	trustedSyncHandler( () => {
		for ( const postId of [ ...liveDocuments.keys() ] ) {
			stopLiveEditing( postId );
		}
		getCredentials().clear();
		return getCredentials().publicView();
	} )
);

ipcMain.handle(
	'cortext-sync:run',
	trustedSyncHandler( ( event ) => runAndReportSync( event.sender ) )
);

ipcMain.handle(
	'cortext-sync:connect',
	trustedSyncHandler( ( event, input ) => {
		connecting ??= connectRemote( input ).finally( () => {
			connecting = null;
		} );
		return connecting;
	} )
);

ipcMain.handle(
	'cortext-sync:save-manual-pairing',
	trustedSyncHandler( async ( event, pairing ) => {
		const remoteUrl = siteAddress( pairing?.remoteUrl );
		const remoteCredentials = {
			username: String( pairing?.username || '' ).trim(),
			applicationPassword: String( pairing?.applicationPassword || '' ),
		};
		await verifyRemote( { remoteUrl, remoteCredentials } );
		return getCredentials().save( { remoteUrl, ...remoteCredentials } );
	} )
);

ipcMain.handle(
	'cortext-live:open',
	trustedSyncHandler( ( event, postId ) => {
		const id = Number( postId );
		if ( Number.isInteger( id ) && id > 0 && ! liveDocuments.has( id ) ) {
			startLiveEditing( id ).catch( ( error ) => {
				liveDocuments.delete( id );
				console.error(
					'[cortext-desktop] live editing failed:',
					error
				);
			} );
		}
	} )
);

ipcMain.handle(
	'cortext-live:close',
	trustedSyncHandler( ( event, postId ) =>
		stopLiveEditing( Number( postId ) )
	)
);

ipcMain.handle(
	'cortext-sync:get-status',
	trustedSyncHandler( () => ( {
		autoSync: Boolean( settings.get( 'autoSync' ) ),
		lastSync,
	} ) )
);

ipcMain.handle(
	'cortext-sync:set-auto-sync',
	trustedSyncHandler( ( event, enabled ) => {
		settings.set( 'autoSync', enabled === true );
		refreshMenu();
		return enabled === true;
	} )
);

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
			autoSync: settings.get( 'autoSync' ),
			onToggleAutoSync: ( enabled ) => {
				settings.set( 'autoSync', enabled );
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
		webPreferences: {
			...secureWebPreferences( {}, runtimeSession, ! app.isPackaged ),
			// The sync bridge. Child windows never get it: secureWebPreferences
			// strips inherited preloads.
			preload: PRELOAD,
		},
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
		runtimeAuthToken = authToken;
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
		autoSync.start();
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
