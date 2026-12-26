/**
 * Smoke test for desktop launch.
 *
 * This follows the first thing a user sees: extract the snapshot, start PHP,
 * open the window, and paint the first Cortext document. Deeper editor flows
 * can move here once the desktop surface settles.
 *
 * Requires `apps/desktop/snapshot.zip` to exist before running. CI builds
 * it in a separate step; locally, run `npm --prefix apps/desktop run
 * snapshot` first.
 */
const { test, expect, _electron: electron } = require( '@playwright/test' );
const { spawn } = require( 'node:child_process' );
const { createHmac } = require( 'node:crypto' );
const { once } = require( 'node:events' );
const http = require( 'node:http' );
const net = require( 'node:net' );
const path = require( 'node:path' );
const {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} = require( 'node:fs' );
const os = require( 'node:os' );

const APP_PATH = path.resolve( __dirname, '..' );
const SNAPSHOT_PATH = path.join( APP_PATH, 'snapshot.zip' );
let e2eTempRoot;
let untrustedServer;
let untrustedOrigin;
let untrustedRequests;
let runtimeOrigin;
// Main-process output of every app the current test launched. Playwright's
// trace doesn't include it, and it's the only record of why startup failed.
let appOutput = [];

test.beforeAll( async () => {
	if ( ! existsSync( SNAPSHOT_PATH ) ) {
		throw new Error(
			`Missing ${ SNAPSHOT_PATH }. Run 'npm --prefix apps/desktop run snapshot' first.`
		);
	}
	e2eTempRoot = mkdtempSync(
		path.join( os.tmpdir(), 'cortext-desktop-e2e-' )
	);
	untrustedRequests = [];
	untrustedServer = http.createServer( ( request, response ) => {
		untrustedRequests.push( {
			url: request.url,
			runtimeToken: request.headers[ 'x-cortext-desktop-token' ],
		} );
		if ( request.url === '/redirect-runtime' ) {
			response.writeHead( 302, {
				'Cache-Control': 'no-store',
				Location: `${ runtimeOrigin }/wp-includes/images/blank.gif`,
			} );
			response.end();
			return;
		}

		response.writeHead( 200, {
			'Content-Type': 'text/html; charset=utf-8',
			'Referrer-Policy': 'no-referrer',
		} );
		response.end(
			`<!doctype html>
			<body data-runtime-image="pending">
				<img
					src="${ runtimeOrigin }/wp-includes/images/blank.gif"
					onload="document.body.dataset.runtimeImage='loaded'"
					onerror="document.body.dataset.runtimeImage='blocked'"
				>
				<button id="request-camera">Camera</button>
				<button id="request-microphone">Microphone</button>
				<button id="request-geolocation">Location</button>
				<button id="request-notifications">Notifications</button>
				<button id="request-clipboard-read">Clipboard</button>
				<button id="request-fullscreen">Fullscreen</button>
				<a
					id="runtime-link"
					target="_top"
					href="${ runtimeOrigin }/wp-json/"
				>Open runtime</a>
				<script>
					const recordMediaPermission = async ( name, constraints ) => {
						try {
							const stream = await navigator.mediaDevices.getUserMedia(
								constraints
							);
							stream.getTracks().forEach( ( track ) => track.stop() );
							document.body.dataset[ name ] = 'granted';
						} catch {
							document.body.dataset[ name ] = 'denied';
						}
					};
					document.querySelector( '#request-camera' ).onclick = () =>
						recordMediaPermission( 'camera', { video: true } );
					document.querySelector( '#request-microphone' ).onclick = () =>
						recordMediaPermission( 'microphone', { audio: true } );
					document.querySelector( '#request-geolocation' ).onclick = () => {
						navigator.geolocation.getCurrentPosition(
							() => {
								document.body.dataset.geolocation = 'granted';
							},
							() => {
								document.body.dataset.geolocation = 'denied';
							}
						);
					};
					document.querySelector( '#request-notifications' ).onclick =
						async () => {
							document.body.dataset.notifications =
								await Notification.requestPermission();
						};
					document.querySelector( '#request-clipboard-read' ).onclick =
						async () => {
							try {
								await navigator.clipboard.readText();
								document.body.dataset.clipboardRead = 'granted';
							} catch {
								document.body.dataset.clipboardRead = 'denied';
							}
						};
					document.querySelector( '#request-fullscreen' ).onclick =
						async () => {
							try {
								await document.documentElement.requestFullscreen();
								document.body.dataset.fullscreen = 'entered';
							} catch {
								document.body.dataset.fullscreen = 'denied';
							}
						};
				</script>
			</body>`
		);
	} );
	await new Promise( ( resolve, reject ) => {
		untrustedServer.once( 'error', reject );
		untrustedServer.listen( 0, '127.0.0.1', resolve );
	} );
	const address = untrustedServer.address();
	if ( ! address || typeof address === 'string' ) {
		throw new Error( 'Failed to start the untrusted E2E server.' );
	}
	untrustedOrigin = `http://127.0.0.1:${ address.port }/`;
} );

test.beforeEach( () => {
	appOutput = [];
} );

test.afterEach( async ( {}, testInfo ) => {
	if ( testInfo.status === testInfo.expectedStatus || ! appOutput.length ) {
		return;
	}
	const output = appOutput.join( '' );
	console.log( `Electron main-process output:\n${ output }` );
	await testInfo.attach( 'electron-main-output', {
		body: output,
		contentType: 'text/plain',
	} );
} );

test.afterAll( async () => {
	if ( untrustedServer ) {
		await new Promise( ( resolve, reject ) => {
			untrustedServer.close( ( error ) => {
				if ( error ) {
					reject( error );
					return;
				}
				resolve();
			} );
		} );
	}
	if ( e2eTempRoot ) {
		rmSync( e2eTempRoot, {
			recursive: true,
			force: true,
			maxRetries: 3,
		} );
	}
} );

async function launchDesktopApp(
	userDataPath = mkdtempSync( path.join( e2eTempRoot, 'user-data-' ) ),
	preferredRuntimePort = null
) {
	if ( preferredRuntimePort !== null ) {
		mkdirSync( userDataPath, { recursive: true } );
		writeFileSync(
			path.join( userDataPath, 'settings.json' ),
			JSON.stringify( { runtimePort: preferredRuntimePort } )
		);
	}
	const app = await electron.launch( {
		args: [ APP_PATH, `--user-data-dir=${ userDataPath }` ],
		env: {
			...process.env,
			CORTEXT_DEVTOOLS: '0',
			CORTEXT_E2E: '1',
		},
	} );
	const child = app.process();
	child.stdout.on( 'data', ( chunk ) => appOutput.push( String( chunk ) ) );
	child.stderr.on( 'data', ( chunk ) => appOutput.push( String( chunk ) ) );
	return { app, userDataPath };
}

async function expectTemporaryUserData( app, userDataPath ) {
	await expect
		.poll(
			async () => {
				try {
					const actualUserDataPath = await app.evaluate(
						( { app } ) => app.getPath( 'userData' )
					);
					return realpathSync( actualUserDataPath );
				} catch {
					// Electron can replace its initial execution context while
					// the first BrowserWindow is navigating.
					return null;
				}
			},
			{ timeout: 10 * 1000 }
		)
		.toBe( realpathSync( userDataPath ) );
}

function requestWithoutRuntimeAuth( url ) {
	return new Promise( ( resolve, reject ) => {
		const request = http.get( url, ( response ) => {
			response.resume();
			response.once( 'end', () => resolve( response.statusCode ) );
		} );
		request.setTimeout( 10000, () => {
			request.destroy(
				new Error( `Unauthenticated request timed out: ${ url }` )
			);
		} );
		request.once( 'error', reject );
	} );
}

async function waitForCortextShell( app ) {
	const window = await app.firstWindow();
	// The window starts on `loading.html`, then moves to wp-admin once PHP is
	// ready. Wait for that hop before reading the DOM. Poll the URL instead
	// of using waitForURL, which gives up on any failed navigation along the
	// way even when the window still lands on wp-admin. A real load failure
	// ends on the error page and times out here.
	await expect
		.poll( () => window.url(), { timeout: 90 * 1000 } )
		.toMatch( /admin\.php\?page=cortext/ );
	await expect( window.locator( '#cortext-root' ) ).toBeVisible( {
		timeout: 30 * 1000,
	} );
	await expect(
		window.locator(
			'.cortext-workspace__pane[data-active="true"] .cortext-canvas__loading'
		)
	).toHaveCount( 0, { timeout: 30 * 1000 } );
	await expect(
		window.locator(
			'.cortext-workspace__pane[data-active="true"] .cortext-canvas'
		)
	).toBeVisible( { timeout: 30 * 1000 } );
	return window;
}

function reloadFirstRuntimeNavigationFromMenu( app ) {
	return app.evaluate( ( { BrowserWindow, Menu } ) => {
		return new Promise( ( resolve, reject ) => {
			const win = BrowserWindow.getAllWindows()[ 0 ];
			const webContents = win.webContents;
			let origin = null;
			const findMenuItem = ( items, role ) => {
				for ( const item of items ) {
					if ( item.role === role ) {
						return item;
					}
					if ( item.submenu ) {
						const nested = findMenuItem( item.submenu.items, role );
						if ( nested ) {
							return nested;
						}
					}
				}
				return null;
			};
			const reloadItem = findMenuItem(
				Menu.getApplicationMenu().items,
				'reload'
			);
			if ( ! reloadItem ) {
				reject( new Error( 'Reload menu item not found.' ) );
				return;
			}

			let reloadStarted = false;
			const timer = setTimeout( () => {
				cleanup();
				reject(
					new Error(
						'The first runtime navigation was not reloaded from the menu.'
					)
				);
			}, 90 * 1000 );
			const cleanup = () => {
				clearTimeout( timer );
				webContents.off( 'did-navigate', onNavigate );
				webContents.off( 'did-start-navigation', onStart );
				webContents.off( 'did-finish-load', onFinish );
			};
			const onStart = ( event ) => {
				if (
					event.isMainFrame &&
					origin &&
					event.url.startsWith( `${ origin }/` )
				) {
					reloadStarted = true;
				}
			};
			const onFinish = () => {
				if ( ! reloadStarted ) {
					return;
				}
				cleanup();
				resolve( webContents.getURL() );
			};
			const onNavigate = ( _event, url ) => {
				const navigatedUrl = new URL( url );
				if (
					navigatedUrl.hostname !== '127.0.0.1' ||
					navigatedUrl.pathname !== '/wp-admin/admin.php' ||
					navigatedUrl.searchParams.get( 'page' ) !== 'cortext'
				) {
					return;
				}
				origin = navigatedUrl.origin;
				webContents.off( 'did-navigate', onNavigate );
				webContents.on( 'did-start-navigation', onStart );
				webContents.on( 'did-finish-load', onFinish );
				reloadItem.click( {}, win, webContents );
			};

			webContents.on( 'did-navigate', onNavigate );
		} );
	} );
}

function openExternalFromRuntime( app, externalUrl, target ) {
	return app.evaluate(
		( { BrowserWindow, shell }, options ) => {
			return new Promise( ( resolve, reject ) => {
				const originalOpenExternal = shell.openExternal;
				let settled = false;
				const finish = ( callback, value ) => {
					if ( settled ) {
						return;
					}
					settled = true;
					clearTimeout( timer );
					shell.openExternal = originalOpenExternal;
					callback( value );
				};
				const timer = setTimeout( () => {
					finish(
						reject,
						new Error(
							'External navigation was not routed to the OS browser.'
						)
					);
				}, 10 * 1000 );
				shell.openExternal = ( openedUrl ) => {
					finish( resolve, openedUrl );
					return Promise.resolve();
				};

				const targetWindow = BrowserWindow.getAllWindows().find(
					( candidate ) =>
						candidate.webContents
							.getURL()
							.startsWith( `${ options.runtimeOrigin }/` )
				);
				if ( ! targetWindow ) {
					finish(
						reject,
						new Error( 'Cortext runtime window not found.' )
					);
					return;
				}

				const script =
					options.target === '_blank'
						? `window.open(${ JSON.stringify(
								options.externalUrl
						  ) }, '_blank')`
						: `window.location.assign(${ JSON.stringify(
								options.externalUrl
						  ) })`;
				targetWindow.webContents
					.executeJavaScript( script )
					.catch( ( error ) => finish( reject, error ) );
			} );
		},
		{ externalUrl, target, runtimeOrigin }
	);
}

function waitForProcessExit( app, timeoutMs = 10000 ) {
	const child = app.process();
	return new Promise( ( resolve, reject ) => {
		if ( child.exitCode !== null || child.signalCode !== null ) {
			resolve();
			return;
		}

		const onExit = () => {
			clearTimeout( timer );
			resolve();
		};
		const timer = setTimeout( () => {
			child.off( 'exit', onExit );
			reject(
				new Error(
					`Electron stayed open for more than ${ timeoutMs }ms.`
				)
			);
		}, timeoutMs );

		child.once( 'exit', onExit );
	} );
}

async function expectSecondInstanceToExit( app, userDataPath ) {
	const executablePath = await app.evaluate( ( { app } ) =>
		app.getPath( 'exe' )
	);
	await app.evaluate( ( { app } ) => {
		globalThis.__cortextE2ESecondInstanceSeen = false;
		app.once( 'second-instance', () => {
			globalThis.__cortextE2ESecondInstanceSeen = true;
		} );
	} );
	const secondInstanceArgs = [
		APP_PATH,
		`--user-data-dir=${ userDataPath }`,
	];
	// Playwright disables Chromium's sandbox for its Electron process on
	// Linux. Match that test-only launch mode so the second process reaches
	// Electron's single-instance lock instead of exiting during bootstrap.
	if ( process.platform === 'linux' ) {
		secondInstanceArgs.unshift( '--no-sandbox' );
	}
	const secondInstance = spawn( executablePath, secondInstanceArgs, {
		env: {
			...process.env,
			CORTEXT_DEVTOOLS: '0',
			CORTEXT_E2E: '1',
		},
		stdio: 'ignore',
		windowsHide: true,
	} );
	let timeoutId;
	const timeout = new Promise( ( _resolve, reject ) => {
		timeoutId = setTimeout( () => {
			secondInstance.kill( 'SIGKILL' );
			reject( new Error( 'Second Cortext instance stayed open.' ) );
		}, 10 * 1000 );
		timeoutId.unref?.();
	} );
	await Promise.race( [ once( secondInstance, 'exit' ), timeout ] );
	clearTimeout( timeoutId );
	await expect
		.poll(
			() =>
				app.evaluate( () => globalThis.__cortextE2ESecondInstanceSeen ),
			{ timeout: 10 * 1000 }
		)
		.toBe( true );
}

function canBindRuntimePort( origin ) {
	const endpoint = new URL( origin );
	return new Promise( ( resolve, reject ) => {
		const server = net.createServer();
		server.unref();
		server.once( 'error', ( error ) => {
			if ( [ 'EACCES', 'EADDRINUSE' ].includes( error.code ) ) {
				resolve( false );
				return;
			}
			reject( error );
		} );
		server.listen(
			{
				host: endpoint.hostname,
				port: Number( endpoint.port ),
				exclusive: true,
			},
			() => {
				server.close( ( error ) => {
					if ( error ) {
						reject( error );
						return;
					}
					resolve( true );
				} );
			}
		);
	} );
}

async function expectRuntimePortToBeFree( origin ) {
	await expect
		.poll( () => canBindRuntimePort( origin ), {
			message: `Cortext closed, but ${ origin } is still in use.`,
			timeout: 15 * 1000,
		} )
		.toBe( true );
}

// The REST nonce WordPress would create from the keys in wp-config.php alone.
function restNonceFromConfig( userDataPath ) {
	const config = readFileSync(
		path.join( userDataPath, 'site/wordpress/wp-config.php' ),
		'utf8'
	);
	const key = ( name ) =>
		config.match( new RegExp( `'${ name }', '(.*?)'` ) )[ 1 ];
	const tick = Math.ceil( Date.now() / 1000 / ( 12 * 60 * 60 ) );
	return createHmac( 'md5', key( 'NONCE_KEY' ) + key( 'NONCE_SALT' ) )
		.update( `${ tick }|wp_rest|1|` )
		.digest( 'hex' )
		.slice( -12, -2 );
}

test( 'opens Cortext and rejects untrusted runtime requests', async () => {
	const occupiedPortServer = http.createServer( ( _request, response ) => {
		response.writeHead( 200 );
		response.end( 'occupied' );
	} );
	await new Promise( ( resolve, reject ) => {
		occupiedPortServer.once( 'error', reject );
		occupiedPortServer.listen( 0, '127.0.0.1', resolve );
	} );
	const occupiedAddress = occupiedPortServer.address();
	if ( ! occupiedAddress || typeof occupiedAddress === 'string' ) {
		throw new Error( 'Failed to reserve the preferred E2E runtime port.' );
	}
	const { app, userDataPath } = await launchDesktopApp(
		undefined,
		occupiedAddress.port
	);
	untrustedRequests.length = 0;

	try {
		await expectTemporaryUserData( app, userDataPath );
		const window = await waitForCortextShell( app );
		runtimeOrigin = new URL( window.url() ).origin;
		expect( new URL( runtimeOrigin ).port ).not.toBe(
			String( occupiedAddress.port )
		);
		await expect.poll( () => window.title() ).toBe( 'Cortext' );
		const staticAssetUrl = new URL(
			'/wp-includes/css/dashicons.min.css',
			window.url()
		);
		const sessionSecurity = await app.evaluate(
			async ( { BrowserWindow, session }, assetUrl ) => {
				const mainWindow = BrowserWindow.getAllWindows()[ 0 ];
				const runtimeSession =
					session.fromPartition( 'persist:cortext' );
				// The token rides on Cortext frames, not on the session handle,
				// so a fetch with no frame behind it is rejected even here.
				const framelessResponse =
					await runtimeSession.fetch( assetUrl );
				await framelessResponse.arrayBuffer();
				const untrustedResponse =
					await session.defaultSession.fetch( assetUrl );
				await untrustedResponse.arrayBuffer();
				return {
					mainUsesRuntimeSession:
						mainWindow.webContents.session === runtimeSession,
					cacheSize: await runtimeSession.getCacheSize(),
					isPersistent: runtimeSession.isPersistent(),
					framelessStatus: framelessResponse.status,
					untrustedStatus: untrustedResponse.status,
				};
			},
			staticAssetUrl.href
		);
		expect( sessionSecurity ).toEqual( {
			mainUsesRuntimeSession: true,
			cacheSize: 0,
			isPersistent: true,
			framelessStatus: 403,
			untrustedStatus: 403,
		} );
		await expect(
			requestWithoutRuntimeAuth( staticAssetUrl )
		).resolves.toBe( 403 );
		const wordpressOrigins = await window.evaluate( async () => {
			const response = await fetch( '/?rest_route=/' );
			const body = await response.json();
			return { home: body.home, url: body.url };
		} );
		expect( wordpressOrigins ).toEqual( {
			home: runtimeOrigin,
			url: runtimeOrigin,
		} );
		const skipTourButton = window.getByRole( 'button', {
			name: 'Skip the tour',
		} );
		if ( await skipTourButton.isVisible() ) {
			await skipTourButton.click();
		}

		const redirectedImageStatus = await window.evaluate( ( origin ) => {
			return new Promise( ( resolve ) => {
				const image = new Image();
				image.onload = () => resolve( 'loaded' );
				image.onerror = () => resolve( 'blocked' );
				image.src = new URL( '/redirect-runtime', origin ).href;
				document.body.append( image );
			} );
		}, untrustedOrigin );
		expect( redirectedImageStatus ).toBe( 'blocked' );
		expect(
			untrustedRequests.find(
				( request ) => request.url === '/redirect-runtime'
			)?.runtimeToken
		).toBeUndefined();

		// Third-party frames render, because blocks such as Embed put a
		// provider's iframe on the page. They still sit outside the boundary.
		const untrustedFrameNavigation = window.waitForEvent(
			'framenavigated',
			( frame ) => frame.url() === untrustedOrigin
		);
		await window.evaluate( ( url ) => {
			const frame = document.createElement( 'iframe' );
			frame.id = 'untrusted-frame';
			frame.allow =
				'camera; microphone; geolocation; clipboard-read; fullscreen';
			frame.style.cssText =
				'position:fixed;inset:0;width:640px;height:480px;z-index:2147483647;background:white';
			frame.src = url;
			document.body.append( frame );
		}, untrustedOrigin );
		const untrustedFrame = await untrustedFrameNavigation;
		await expect
			.poll( () =>
				untrustedFrame
					.locator( 'body' )
					.getAttribute( 'data-runtime-image' )
			)
			.toBe( 'blocked' );

		for ( const permission of [
			'camera',
			'microphone',
			'geolocation',
			'notifications',
			'clipboard-read',
		] ) {
			await untrustedFrame.locator( `#request-${ permission }` ).click();
		}
		await expect
			.poll( async () => {
				return untrustedFrame
					.locator( 'body' )
					.evaluate( ( body ) => ( {
						camera: body.dataset.camera,
						clipboardRead: body.dataset.clipboardRead,
						geolocation: body.dataset.geolocation,
						microphone: body.dataset.microphone,
						notifications: body.dataset.notifications,
					} ) );
			} )
			.toEqual( {
				camera: 'denied',
				clipboardRead: 'denied',
				geolocation: 'denied',
				microphone: 'denied',
				notifications: 'denied',
			} );
		await untrustedFrame.locator( '#request-fullscreen' ).click();
		await expect
			.poll( () =>
				untrustedFrame
					.locator( 'body' )
					.getAttribute( 'data-fullscreen' )
			)
			.toBe( 'entered' );

		await window
			.locator( '#untrusted-frame' )
			.evaluate( ( frame ) => frame.remove() );

		const externalUrl = 'https://example.com/cortext-test';
		await expect(
			openExternalFromRuntime( app, externalUrl, '_blank' )
		).resolves.toBe( externalUrl );
		await expect(
			openExternalFromRuntime( app, externalUrl, '_self' )
		).resolves.toBe( externalUrl );
		await expect.poll( () => window.url() ).not.toBe( externalUrl );

		// Local links never open a window. A page that isn't a document
		// stays closed, whatever features the opener asks for.
		let openedWindows = 0;
		const countWindow = () => {
			openedWindows += 1;
		};
		app.on( 'window', countWindow );
		const appUrlBeforeLinks = window.url();
		await window.evaluate( () => {
			window.open(
				'/wp-json/',
				'_blank',
				'nodeIntegration=yes,contextIsolation=no,sandbox=no,webSecurity=no'
			);
		} );

		// Attachments download to Downloads and open in the system app;
		// scripts are only revealed.
		const downloadsDir = path.join( e2eTempRoot, 'downloads' );
		mkdirSync( downloadsDir, { recursive: true } );
		await app.evaluate( ( { app: electronApp, shell }, dir ) => {
			electronApp.setPath( 'downloads', dir );
			globalThis.__cortextE2EOpened = [];
			globalThis.__cortextE2ERevealed = [];
			shell.openPath = async ( filePath ) => {
				globalThis.__cortextE2EOpened.push( filePath );
				return '';
			};
			shell.showItemInFolder = ( filePath ) => {
				globalThis.__cortextE2ERevealed.push( filePath );
			};
		}, downloadsDir );
		const attachmentUrl = await window.evaluate(
			async () =>
				(
					await window.wp.apiFetch( {
						path: '/wp/v2/media?per_page=1&_fields=source_url',
					} )
				)[ 0 ].source_url
		);
		const clickLocalLink = ( url ) =>
			window.evaluate( ( href ) => {
				const anchor = document.createElement( 'a' );
				anchor.href = href;
				anchor.target = '_blank';
				anchor.rel = 'noreferrer';
				document.body.append( anchor );
				anchor.click();
				anchor.remove();
			}, url );
		await clickLocalLink( attachmentUrl );
		const savedAttachment = path.join(
			downloadsDir,
			path.basename( new URL( attachmentUrl ).pathname )
		);
		await expect
			.poll( () => app.evaluate( () => globalThis.__cortextE2EOpened ) )
			.toEqual( [ savedAttachment ] );
		expect( existsSync( savedAttachment ) ).toBe( true );
		expect( window.url() ).toBe( appUrlBeforeLinks );

		// A document link opens the document in the app.
		const linkedDocument = await window.evaluate(
			async () =>
				(
					await window.wp.apiFetch( {
						path: '/wp/v2/crtxt_documents?per_page=1&status=draft,private,publish&_fields=id,link',
					} )
				)[ 0 ]
		);
		await clickLocalLink( linkedDocument.link );
		await expect
			.poll( () => {
				const url = new URL( window.url() );
				return (
					url.pathname === '/wp-admin/admin.php' &&
					url.searchParams.get( 'page' ) === 'cortext' &&
					( url.searchParams.get( 'p' ) ?? '' ).endsWith(
						`-${ linkedDocument.id }`
					)
				);
			} )
			.toBe( true );
		await waitForCortextShell( app );
		expect(
			await app.evaluate(
				( { BrowserWindow } ) => BrowserWindow.getAllWindows().length
			)
		).toBe( 1 );
		expect( openedWindows ).toBe( 0 );
		app.off( 'window', countWindow );

		const untrustedWindowPromise = app.waitForEvent( 'window' );
		await app.evaluate( async ( { BrowserWindow }, url ) => {
			const untrustedWindow = new BrowserWindow( {
				show: false,
				webPreferences: {
					contextIsolation: true,
					sandbox: true,
				},
			} );
			globalThis.__cortextE2EUntrustedWindow = untrustedWindow;
			await untrustedWindow.loadURL( url );
		}, untrustedOrigin );
		const untrustedWindow = await untrustedWindowPromise;
		await expect
			.poll( () =>
				untrustedWindow
					.locator( 'body' )
					.getAttribute( 'data-runtime-image' )
			)
			.toBe( 'blocked' );
		await untrustedWindow.locator( '#runtime-link' ).click();
		await untrustedWindow.waitForURL( `${ runtimeOrigin }/wp-json/` );
		await expect( untrustedWindow.locator( 'body' ) ).toHaveText(
			'Forbidden'
		);
		await untrustedWindow.close();
		await app.evaluate( () => {
			globalThis.__cortextE2EUntrustedWindow = null;
		} );

		// Last, because a cancelled top-level navigation leaves the page with a
		// pending navigation that Playwright's auto-waiting never resolves.
		// An embedded frame must not steer the app window, runtime URL or not.
		const frameNavigation = window.waitForEvent(
			'framenavigated',
			( frame ) => frame.url() === untrustedOrigin
		);
		await window.evaluate( ( url ) => {
			const frame = document.createElement( 'iframe' );
			frame.src = url;
			document.body.append( frame );
		}, untrustedOrigin );
		const steeringFrame = await frameNavigation;
		const appUrlBeforeSteering = window.url();
		await steeringFrame.evaluate( () =>
			document.getElementById( 'runtime-link' ).click()
		);
		await expect
			.poll( () =>
				app.evaluate( ( { BrowserWindow } ) =>
					BrowserWindow.getAllWindows()[ 0 ].webContents.getURL()
				)
			)
			.toBe( appUrlBeforeSteering );

		expect( untrustedRequests.length ).toBeGreaterThan( 0 );
		expect(
			untrustedRequests.every(
				( request ) => request.runtimeToken === undefined
			)
		).toBe( true );
	} finally {
		await app.close();
		if ( runtimeOrigin ) {
			await expectRuntimePortToBeFree( runtimeOrigin );
		}
		await new Promise( ( resolve, reject ) => {
			occupiedPortServer.close( ( error ) => {
				if ( error ) {
					reject( error );
					return;
				}
				resolve();
			} );
		} );
	}
} );

test( 'reloads, preserves preferences, and exits with its window', async () => {
	const { app, userDataPath } = await launchDesktopApp();
	let didExit = false;
	let relaunchedApp = null;

	try {
		await app.firstWindow();
		const menuReload = reloadFirstRuntimeNavigationFromMenu( app );
		await expectTemporaryUserData( app, userDataPath );
		const window = await waitForCortextShell( app );
		runtimeOrigin = new URL( window.url() ).origin;
		await expectSecondInstanceToExit( app, userDataPath );
		await expect( window.locator( '#cortext-root' ) ).toBeVisible();
		const reloadedUrl = await menuReload;
		expect( new URL( reloadedUrl ).origin ).toBe( runtimeOrigin );
		await expect( window.locator( 'body' ) ).not.toHaveText( 'Forbidden' );
		await expect(
			window.locator(
				'.cortext-workspace__pane[data-active="true"] .cortext-canvas'
			)
		).toBeVisible( { timeout: 30 * 1000 } );
		await window.evaluate( () => {
			window.localStorage.setItem(
				'cortext.e2ePersistentPreference',
				'preserved'
			);
		} );
		const exitPromise = waitForProcessExit( app );
		await window.close();
		await exitPromise;
		didExit = true;
		await expectRuntimePortToBeFree( runtimeOrigin );

		( { app: relaunchedApp } = await launchDesktopApp( userDataPath ) );
		await expectTemporaryUserData( relaunchedApp, userDataPath );
		const relaunchedWindow = await waitForCortextShell( relaunchedApp );
		expect( new URL( relaunchedWindow.url() ).origin ).toBe(
			runtimeOrigin
		);
		await expect
			.poll( () =>
				relaunchedWindow.evaluate( () =>
					window.localStorage.getItem(
						'cortext.e2ePersistentPreference'
					)
				)
			)
			.toBe( 'preserved' );
	} finally {
		if ( ! didExit ) {
			await app.close();
		}
		if ( relaunchedApp ) {
			await relaunchedApp.close();
		}
		if ( runtimeOrigin ) {
			await expectRuntimePortToBeFree( runtimeOrigin );
		}
	}
} );

async function openDocument( app, window, id ) {
	await window.goto(
		new URL( `/wp-admin/admin.php?page=cortext&p=/${ id }`, window.url() )
			.href
	);
	await waitForCortextShell( app );
}

test( 'saves what was typed right before quitting', async () => {
	let { app, userDataPath } = await launchDesktopApp();

	try {
		let window = await waitForCortextShell( app );
		runtimeOrigin = new URL( window.url() ).origin;
		// The tour would cover the document.
		await window.evaluate( () =>
			window.wp.apiFetch( {
				path: '/cortext/v1/tour',
				method: 'PUT',
				data: { off: true, done: [] },
			} )
		);
		const { id } = await window.evaluate( () =>
			window.wp.apiFetch( {
				path: '/wp/v2/crtxt_documents',
				method: 'POST',
				data: {
					title: 'Last words',
					content:
						'<!-- wp:paragraph --><p>First</p><!-- /wp:paragraph -->',
					status: 'private',
				},
			} )
		);
		let expected = 'First';

		for ( const [ words, leave ] of [
			[
				' quit',
				() => app.evaluate( ( { app: desktop } ) => desktop.quit() ),
			],
			[
				' close',
				() =>
					app.evaluate( ( { BrowserWindow } ) =>
						BrowserWindow.getAllWindows()[ 0 ].close()
					),
			],
		] ) {
			await openDocument( app, window, id );
			await window
				.frameLocator(
					'.cortext-workspace__pane[data-active="true"] iframe[name="editor-canvas"]'
				)
				.getByText( expected, { exact: true } )
				.click();
			await window.keyboard.press( 'End' );
			await window.keyboard.type( words );
			const exited = waitForProcessExit( app );
			await leave();
			await exited;
			expected += words;

			( { app } = await launchDesktopApp( userDataPath ) );
			window = await waitForCortextShell( app );
			const content = await window.evaluate(
				async ( documentId ) =>
					(
						await window.wp.apiFetch( {
							path: `/wp/v2/crtxt_documents/${ documentId }?context=edit`,
						} )
					).content.raw,
				id
			);
			expect( content ).toContain( `<p>${ expected }</p>` );
		}
	} finally {
		await app.close();
		await expectRuntimePortToBeFree( runtimeOrigin );
	}
} );

test( 'REST requests use a nonce from the current launch', async () => {
	const { app, userDataPath } = await launchDesktopApp();
	try {
		const window = await waitForCortextShell( app );
		runtimeOrigin = new URL( window.url() ).origin;
		const statusWith = ( params ) =>
			window.evaluate( async ( query ) => {
				const url = `/?rest_route=/wp/v2/users/me${ query }`;
				return ( await fetch( url ) ).status;
			}, params );

		expect( await statusWith( '' ) ).toBe( 401 );
		expect(
			await statusWith(
				`&_wpnonce=${ restNonceFromConfig( userDataPath ) }`
			)
		).toBe( 403 );

		// The app gets a new nonce when its own has expired, as after days open.
		for ( const parse of [ true, false ] ) {
			const name = await window.evaluate( async ( parseResponse ) => {
				const { apiFetch } = window.wp;
				apiFetch.nonceMiddleware.nonce = 'expired';
				const result = await apiFetch( {
					path: '/wp/v2/users/me?context=edit',
					parse: parseResponse,
				} );
				return ( parseResponse ? result : await result.json() )
					.username;
			}, parse );
			expect( name ).toBe( 'admin' );
		}
	} finally {
		await app.close();
		if ( runtimeOrigin ) {
			await expectRuntimePortToBeFree( runtimeOrigin );
		}
	}
} );

test( 'public addresses open the app', async () => {
	const { app } = await launchDesktopApp();
	try {
		const window = await waitForCortextShell( app );
		runtimeOrigin = new URL( window.url() ).origin;
		const { id, slug } = await window.evaluate( () =>
			window.wp.apiFetch( {
				path: '/wp/v2/crtxt_documents',
				method: 'POST',
				data: { title: 'Public address', status: 'private' },
			} )
		);
		for ( const address of [
			'/',
			'/?post_type=crtxt_document&crtxt_document=',
			`/?p=${ id }&post_type=crtxt_document`,
			`/?p=${ id }&post_type=crtxt_document&crtxt_document=`,
			`/?name=${ slug }&post_type=crtxt_document&crtxt_document=`,
			'/?s=Public',
			'/?feed=rss2',
			'/?p=999999',
		] ) {
			const url = await window.evaluate(
				async ( target ) => ( await fetch( target ) ).url,
				address
			);
			expect( new URL( url ).pathname, address ).toBe(
				'/wp-admin/admin.php'
			);
		}
	} finally {
		await app.close();
		if ( runtimeOrigin ) {
			await expectRuntimePortToBeFree( runtimeOrigin );
		}
	}
} );
