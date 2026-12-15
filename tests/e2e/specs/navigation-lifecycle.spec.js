/**
 * E2E coverage for route transitions that should not tear down the canvas.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const { setColorScheme } = require( '../utils' );

const SUFFIX = Date.now().toString( 36 ).slice( -4 );
const FIRST_PAGE_TITLE = `E2E Lifecycle Page A ${ SUFFIX }`;
const SECOND_PAGE_TITLE = `E2E Lifecycle Page B ${ SUFFIX }`;
const COLLECTION_TITLE = `E2E Lifecycle Collection ${ SUFFIX }`;
const ENTRY_TITLE = `E2E Lifecycle Entry ${ SUFFIX }`;
const HISTORY_FIRST_PAGE_TITLE = `E2E History Page A ${ SUFFIX }`;
const HISTORY_SECOND_PAGE_TITLE = `E2E History Page B ${ SUFFIX }`;
const HISTORY_COLLECTION_TITLE = `E2E History Collection ${ SUFFIX }`;
const NO_FLASH_FIRST_PAGE_TITLE = `E2E No Flash Page A ${ SUFFIX }`;
const NO_FLASH_SECOND_PAGE_TITLE = `E2E No Flash Page B ${ SUFFIX }`;
const SCROLL_FIRST_PAGE_TITLE = `E2E Scroll Page A ${ SUFFIX }`;
const SCROLL_SECOND_PAGE_TITLE = `E2E Scroll Page B ${ SUFFIX }`;
// Long enough to push the header past Chrome's lazy image loading margin.
const LONG_CONTENT = Array.from(
	{ length: 200 },
	( _, index ) =>
		`<!-- wp:paragraph --><p>Line ${ index }</p><!-- /wp:paragraph -->`
).join( '\n' );
const DARK_LOADING_FIRST_PAGE_TITLE = `E2E Dark Loading Page A ${ SUFFIX }`;
const COVER_FIRST_PAGE_TITLE = `E2E Cover Page A ${ SUFFIX }`;
const COVER_SECOND_PAGE_TITLE = `E2E Cover Page B ${ SUFFIX }`;
const COVER_PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAGklEQVR42mP8z8BQz0AEYBxVSFUBAAAcZgP9vyv3NwAAAABJRU5ErkJggg==',
	'base64'
);

test.use( {
	contextOptions: {
		reducedMotion: 'no-preference',
		strictSelectors: true,
	},
} );

async function deleteIfCreated( requestUtils, path ) {
	if ( ! path ) {
		return;
	}
	try {
		await requestUtils.rest( {
			method: 'DELETE',
			path,
			params: { force: true },
		} );
	} catch {
		// Best-effort cleanup; the record may already be gone.
	}
}

async function uploadCoverMedia( requestUtils, name ) {
	return requestUtils.uploadMedia( {
		name,
		mimeType: 'image/png',
		buffer: COVER_PNG,
	} );
}

async function waitForEditorPost( page, postId ) {
	await page.waitForFunction(
		( expectedPostId ) =>
			window.wp?.data?.select( 'core/editor' )?.getCurrentPostId?.() ===
			expectedPostId,
		postId,
		{ timeout: 15_000 }
	);
}

function isDetachedFrameError( error ) {
	return /\bFrame was detached\b/.test( error?.message || '' );
}

async function coverImagePainted( page ) {
	const frame = page.frame( { name: 'editor-canvas' } );
	if ( ! frame ) {
		return false;
	}
	try {
		const image = frame.locator( '.cortext-document-cover-block__image' );
		if ( ( await image.count() ) === 0 ) {
			return false;
		}
		return await image.evaluate( ( node ) => {
			const style =
				node.ownerDocument.defaultView.getComputedStyle( node );
			return (
				node.complete &&
				node.naturalWidth > 0 &&
				Number( style.opacity ) === 1
			);
		} );
	} catch ( error ) {
		if ( isDetachedFrameError( error ) ) {
			return false;
		}
		throw error;
	}
}

async function canvasContainsAnyTitle( page, titles ) {
	const frame = page.frame( { name: 'editor-canvas' } );
	if ( ! frame ) {
		return false;
	}
	try {
		return await frame
			.locator( 'body' )
			.evaluate( ( body, expectedTitles ) => {
				const text = body.innerText || '';
				return expectedTitles.some( ( title ) =>
					text.includes( title )
				);
			}, titles );
	} catch ( error ) {
		if ( isDetachedFrameError( error ) ) {
			return false;
		}
		throw error;
	}
}

async function waitForCoverImagePainted( page ) {
	await expect
		.poll( () => coverImagePainted( page ), {
			message:
				'the cover image should paint before the canvas is marked ready',
		} )
		.toBe( true );
}

async function oldCanvasSnapshotState( page ) {
	return page.evaluate( () => {
		const mode =
			document.documentElement.dataset.cortextViewTransition || '';
		const oldCanvas = window.getComputedStyle(
			document.documentElement,
			'::view-transition-old(cortext-canvas)'
		);
		const animationName = oldCanvas.animationName;
		const opacity = Number( oldCanvas.opacity );
		const isHolding =
			mode === 'hold-old-canvas' &&
			animationName.includes( 'cortext-hold-old-canvas' ) &&
			opacity === 1;
		const isVisible =
			isHolding ||
			( mode === 'reveal-old-canvas' &&
				animationName.includes( 'cortext-reveal-old-canvas' ) &&
				opacity > 0 );
		return { animationName, isHolding, isVisible, mode, opacity };
	} );
}

async function isOldCanvasSnapshotVisible( page ) {
	const state = await oldCanvasSnapshotState( page );
	return state.isVisible;
}

async function expectOldCanvasSnapshotHeld( page ) {
	const state = await oldCanvasSnapshotState( page );
	expect( state ).toEqual(
		expect.objectContaining( {
			animationName: expect.stringContaining( 'cortext-hold-old-canvas' ),
			isHolding: true,
			mode: 'hold-old-canvas',
			opacity: 1,
		} )
	);
}

async function expectOldCanvasSnapshotVisible( page ) {
	const state = await oldCanvasSnapshotState( page );
	expect( state.isVisible ).toBe( true );
}

async function waitForCanvasTitleWithoutBlanking( page, titles, targetTitle ) {
	const deadline = Date.now() + 5000;
	while ( Date.now() < deadline ) {
		const [ hasAnyTitle, hasTargetTitle, isSnapshotVisible ] =
			await Promise.all( [
				canvasContainsAnyTitle( page, titles ),
				canvasContainsAnyTitle( page, [ targetTitle ] ),
				isOldCanvasSnapshotVisible( page ),
			] );

		if ( ! hasAnyTitle && ! isSnapshotVisible ) {
			throw new Error(
				'The canvas went blank while the old snapshot was not covering it.'
			);
		}
		if ( hasTargetTitle ) {
			return;
		}
		await page.waitForTimeout( 16 );
	}

	throw new Error(
		`Timed out before ${ targetTitle } appeared in the canvas.`
	);
}

async function waitForTransitionModeToClear( page ) {
	await page.waitForFunction(
		() => ! document.documentElement.dataset.cortextViewTransition
	);
}

async function canvasSurfaceState( page ) {
	return page.evaluate( () => {
		const root = document.documentElement;
		const rootStyle = window.getComputedStyle( root );
		const workspace = document.querySelector( '.cortext-workspace' );
		const activePane = document.querySelector(
			'.cortext-workspace__pane[data-active="true"]'
		);
		const styleFor = ( element ) =>
			element ? window.getComputedStyle( element ) : null;
		return {
			activePaneBackground: styleFor( activePane )?.backgroundColor || '',
			hasLoadingPane: Boolean(
				activePane?.querySelector( '.cortext-canvas__loading' )
			),
			hasSkeleton: Boolean(
				activePane?.querySelector( '.cortext-canvas-skeleton' )
			),
			rootTheme:
				document.documentElement.getAttribute(
					'data-cortext-scheme'
				) || '',
			transitionBackgrounds: {
				group: window.getComputedStyle(
					root,
					'::view-transition-group(cortext-canvas)'
				).backgroundColor,
				new: window.getComputedStyle(
					root,
					'::view-transition-new(cortext-canvas)'
				).backgroundColor,
				old: window.getComputedStyle(
					root,
					'::view-transition-old(cortext-canvas)'
				).backgroundColor,
			},
			transitionSurface: rootStyle
				.getPropertyValue( '--cortext-canvas-transition-surface-root' )
				.trim(),
			workspaceBackground: styleFor( workspace )?.backgroundColor || '',
			workspaceKind: workspace?.getAttribute( 'data-target-kind' ) || '',
		};
	} );
}

async function resetViewTransitionProbe( page ) {
	return page.evaluate( () => {
		if (
			typeof document.startViewTransition !== 'function' ||
			window.matchMedia?.( '(prefers-reduced-motion: reduce)' ).matches
		) {
			return false;
		}
		if ( ! window.__cortextViewTransitionOriginal ) {
			window.__cortextViewTransitionOriginal =
				document.startViewTransition.bind( document );
			window.__cortextViewTransitionNextId = 0;
			document.startViewTransition = ( callback ) => {
				const id = ++window.__cortextViewTransitionNextId;
				const record = ( type, extra = {} ) => {
					window.__cortextViewTransitionEvents.push( {
						id,
						type,
						mode:
							document.documentElement.dataset
								.cortextViewTransition || '',
						...extra,
					} );
				};
				record( 'start' );
				const transition = window.__cortextViewTransitionOriginal(
					() => {
						record( 'callback-start' );
						let result;
						try {
							result = callback();
						} catch ( error ) {
							record( 'callback-threw', {
								name: error?.name || '',
								message: error?.message || '',
							} );
							throw error;
						}
						Promise.resolve( result ).then(
							() => record( 'callback-done' ),
							( error ) =>
								record( 'callback-rejected', {
									name: error?.name || '',
									message: error?.message || '',
								} )
						);
						return result;
					}
				);
				transition.ready.then(
					() => record( 'ready' ),
					( error ) =>
						record( 'ready-rejected', {
							name: error?.name || '',
							message: error?.message || '',
						} )
				);
				transition.finished.then(
					() => record( 'finished' ),
					( error ) =>
						record( 'finished-rejected', {
							name: error?.name || '',
							message: error?.message || '',
						} )
				);
				return transition;
			};
		}
		window.__cortextViewTransitionEvents = [];
		return true;
	} );
}

async function expectRouteViewTransition( page, label, expectedMode = '' ) {
	// Chromium supports view transitions; a missing probe means the
	// transition checks below would be skipped.
	expect(
		await page.evaluate( () =>
			Boolean( window.__cortextViewTransitionOriginal )
		)
	).toBe( true );

	await expect
		.poll(
			() =>
				page.evaluate( () =>
					( window.__cortextViewTransitionEvents || [] ).some(
						( event ) => event.type === 'start'
					)
				),
			{ message: `${ label } should trigger a route transition` }
		)
		.toBe( true );

	const rejectedEvents = await page.evaluate( () =>
		( window.__cortextViewTransitionEvents || [] ).filter( ( event ) =>
			[
				'callback-threw',
				'callback-rejected',
				'ready-rejected',
				'finished-rejected',
			].includes( event.type )
		)
	);
	expect( rejectedEvents ).toEqual( [] );
	const hasReadyRouteTransition = await page.evaluate(
		( mode ) =>
			( window.__cortextViewTransitionEvents || [] ).some(
				( event ) => event.type === 'ready' && event.mode === mode
			),
		expectedMode
	);
	expect( hasReadyRouteTransition ).toBe( true );
}

async function activeDataViewPaintState( page, texts ) {
	return page.evaluate( ( expectedTexts ) => {
		const pane = document.querySelector(
			'.cortext-workspace__pane[data-active="true"]'
		);
		if ( ! pane ) {
			return {
				hasDataView: false,
				hasLoadingShell: false,
				hasSkeleton: false,
				hasText: false,
			};
		}
		// Full-page collections render inside the BlockCanvas iframe. Look
		// inside the iframe document first; fall back to the pane DOM so any
		// future surface that mounts the table directly still works here.
		const iframe = pane.querySelector( 'iframe[name="editor-canvas"]' );
		const dataView =
			iframe?.contentDocument?.querySelector( '.cortext-data-view' ) ??
			pane.querySelector( '.cortext-data-view' );
		if ( ! dataView ) {
			return {
				hasDataView: false,
				hasLoadingShell: false,
				hasSkeleton: false,
				hasText: false,
			};
		}
		const text = dataView.innerText || '';
		return {
			hasDataView: true,
			hasLoadingShell:
				dataView.getAttribute( 'data-loading-shell' ) === 'true',
			hasSkeleton: Boolean(
				dataView.querySelector( '.cortext-data-view__rows-skeleton' )
			),
			hasText: expectedTexts.some( ( expected ) =>
				text.includes( expected )
			),
		};
	}, texts );
}

async function waitForActiveDataViewWithoutBlanking( page, texts ) {
	const deadline = Date.now() + 5000;
	while ( Date.now() < deadline ) {
		const state = await activeDataViewPaintState( page, texts );
		if ( state.hasDataView && ! state.hasSkeleton && ! state.hasText ) {
			throw new Error(
				'Full-page DataViews showed an empty shell instead of loading or loaded content.'
			);
		}
		if ( state.hasText ) {
			return;
		}
		await page.waitForTimeout( 16 );
	}

	throw new Error( 'Timed out before full-page DataViews content appeared.' );
}

test.describe( 'Navigation lifecycle', () => {
	test( 'top bar back and forward stay in sync with browser history', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			fixture.firstPage = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: { title: HISTORY_FIRST_PAGE_TITLE, status: 'private' },
			} );
			fixture.secondPage = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: { title: HISTORY_SECOND_PAGE_TITLE, status: 'private' },
			} );
			fixture.collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: HISTORY_COLLECTION_TITLE,
					status: 'private',
				},
			} );

			const backButton = page.getByRole( 'button', {
				name: 'Go back',
			} );
			const forwardButton = page.getByRole( 'button', {
				name: 'Go forward',
			} );
			const sidebar = page.locator( '.cortext-sidebar' );
			const breadcrumb = page.getByRole( 'navigation', {
				name: 'Breadcrumb',
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.firstPage.id }`
			);
			await waitForEditorPost( page, fixture.firstPage.id );
			await expect( backButton ).toBeDisabled();
			await expect( forwardButton ).toBeDisabled();

			await sidebar
				.getByRole( 'button', {
					name: HISTORY_SECOND_PAGE_TITLE,
					exact: true,
				} )
				.click();
			await waitForEditorPost( page, fixture.secondPage.id );
			await expect( backButton ).toBeEnabled();
			await expect( forwardButton ).toBeDisabled();

			await backButton.click();
			await waitForEditorPost( page, fixture.firstPage.id );
			await expect( backButton ).toBeDisabled();
			await expect( forwardButton ).toBeEnabled();

			await forwardButton.click();
			await waitForEditorPost( page, fixture.secondPage.id );
			await expect( backButton ).toBeEnabled();
			await expect( forwardButton ).toBeDisabled();

			await sidebar
				.getByRole( 'button', {
					name: HISTORY_COLLECTION_TITLE,
					exact: true,
				} )
				.click();
			await expect( breadcrumb ).toContainText(
				HISTORY_COLLECTION_TITLE
			);
			await expect( backButton ).toBeEnabled();
			await expect( forwardButton ).toBeDisabled();

			await page.goBack();
			await waitForEditorPost( page, fixture.secondPage.id );
			await expect( forwardButton ).toBeEnabled();

			await page.goForward();
			await expect( breadcrumb ).toContainText(
				HISTORY_COLLECTION_TITLE
			);
			await expect( forwardButton ).toBeDisabled();
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.secondPage &&
					`/wp/v2/crtxt_documents/${ fixture.secondPage.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.firstPage &&
					`/wp/v2/crtxt_documents/${ fixture.firstPage.id }`
			);
		}
	} );

	test( 'keeps page content visible while moving between pages', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};
		let releaseLocator = () => {};

		try {
			fixture.firstPage = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: NO_FLASH_FIRST_PAGE_TITLE,
					status: 'private',
				},
			} );
			fixture.secondPage = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: NO_FLASH_SECOND_PAGE_TITLE,
					status: 'private',
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.firstPage.id }`
			);
			await waitForEditorPost( page, fixture.firstPage.id );

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			await expect(
				canvas.getByText( NO_FLASH_FIRST_PAGE_TITLE, { exact: true } )
			).toBeVisible();

			const locatorGate = new Promise( ( resolve ) => {
				releaseLocator = resolve;
			} );
			await page.route(
				`**/wp-json/cortext/v1/documents/${ fixture.secondPage.id }`,
				async ( route ) => {
					await locatorGate;
					await route.continue();
				}
			);
			const locatorRequest = page.waitForRequest( ( request ) =>
				request
					.url()
					.includes(
						`/wp-json/cortext/v1/documents/${ fixture.secondPage.id }`
					)
			);

			await page
				.locator( '.cortext-sidebar' )
				.getByRole( 'button', {
					name: NO_FLASH_SECOND_PAGE_TITLE,
					exact: true,
				} )
				.click();
			await locatorRequest;
			await page.waitForTimeout( 100 );
			if (
				! ( await canvasContainsAnyTitle( page, [
					NO_FLASH_FIRST_PAGE_TITLE,
					NO_FLASH_SECOND_PAGE_TITLE,
				] ) )
			) {
				await expectOldCanvasSnapshotVisible( page );
			}

			releaseLocator();
			await waitForCanvasTitleWithoutBlanking(
				page,
				[ NO_FLASH_FIRST_PAGE_TITLE, NO_FLASH_SECOND_PAGE_TITLE ],
				NO_FLASH_SECOND_PAGE_TITLE
			);

			await waitForEditorPost( page, fixture.secondPage.id );
			await expect(
				canvas.getByText( NO_FLASH_SECOND_PAGE_TITLE, {
					exact: true,
				} )
			).toBeVisible();
		} finally {
			releaseLocator();
			await deleteIfCreated(
				requestUtils,
				fixture.secondPage &&
					`/wp/v2/crtxt_documents/${ fixture.secondPage.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.firstPage &&
					`/wp/v2/crtxt_documents/${ fixture.firstPage.id }`
			);
		}
	} );

	test( 'opens the next page at the top and reveals it after scrolling the previous one', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			fixture.icon = await uploadCoverMedia(
				requestUtils,
				`e2e-scroll-icon-${ SUFFIX }.png`
			);
			fixture.firstPage = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: SCROLL_FIRST_PAGE_TITLE,
					status: 'private',
					content: LONG_CONTENT,
				},
			} );
			fixture.secondPage = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: SCROLL_SECOND_PAGE_TITLE,
					status: 'private',
					content: LONG_CONTENT,
					// The reveal waits for an image icon, which never loads
					// if it opens scrolled out of view.
					meta: {
						cortext_document_icon: JSON.stringify( {
							type: 'image',
							id: fixture.icon.id,
						} ),
					},
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.firstPage.id }`
			);
			await waitForEditorPost( page, fixture.firstPage.id );

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			await canvas
				.getByText( 'Line 199', { exact: true } )
				.scrollIntoViewIfNeeded();
			const scrollY = () =>
				page
					.frame( { name: 'editor-canvas' } )
					.evaluate( () => window.scrollY );
			expect( await scrollY() ).toBeGreaterThan( 0 );

			await page
				.locator( '.cortext-sidebar' )
				.getByRole( 'button', {
					name: SCROLL_SECOND_PAGE_TITLE,
					exact: true,
				} )
				.click();
			await waitForEditorPost( page, fixture.secondPage.id );
			await expect.poll( scrollY ).toBe( 0 );
			// Well under the 8 s image timeout, so a stalled reveal fails.
			await expect(
				page.getByRole( 'navigation', { name: 'Breadcrumb' } )
			).toContainText( SCROLL_SECOND_PAGE_TITLE, { timeout: 4000 } );
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.secondPage &&
					`/wp/v2/crtxt_documents/${ fixture.secondPage.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.firstPage &&
					`/wp/v2/crtxt_documents/${ fixture.firstPage.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.icon && `/wp/v2/media/${ fixture.icon.id }`
			);
		}
	} );

	test( 'loads a dark-mode document on the dark canvas', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};
		let releaseFirstLocator = () => {};

		try {
			fixture.firstPage = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: DARK_LOADING_FIRST_PAGE_TITLE,
					status: 'private',
				},
			} );

			await setColorScheme( requestUtils, 'dark' );

			const firstLocatorGate = new Promise( ( resolve ) => {
				releaseFirstLocator = resolve;
			} );
			await page.route(
				`**/wp-json/cortext/v1/documents/${ fixture.firstPage.id }`,
				async ( route ) => {
					await firstLocatorGate;
					await route.continue();
				}
			);
			const firstLocatorRequest = page.waitForRequest( ( request ) =>
				request
					.url()
					.includes(
						`/wp-json/cortext/v1/documents/${ fixture.firstPage.id }`
					)
			);

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.firstPage.id }`
			);
			await firstLocatorRequest;

			await expect( page.locator( 'html' ) ).toHaveAttribute(
				'data-cortext-scheme',
				'dark'
			);
			await expect( page.locator( '.cortext-workspace' ) ).toHaveCSS(
				'background-color',
				'rgb(39, 42, 49)'
			);
			await expect(
				page.locator( '.cortext-workspace__pane[data-active="true"]' )
			).toHaveCSS( 'background-color', 'rgb(39, 42, 49)' );

			const loadingSurface = await canvasSurfaceState( page );
			expect( loadingSurface ).toEqual(
				expect.objectContaining( {
					activePaneBackground: 'rgb(39, 42, 49)',
					hasLoadingPane: true,
					hasSkeleton: true,
					rootTheme: 'dark',
					transitionSurface: '#272a31',
					workspaceBackground: 'rgb(39, 42, 49)',
					workspaceKind: 'document',
				} )
			);
			expect( loadingSurface.transitionBackgrounds ).toEqual( {
				group: 'rgb(39, 42, 49)',
				new: 'rgb(39, 42, 49)',
				old: 'rgb(39, 42, 49)',
			} );

			releaseFirstLocator();
			await waitForEditorPost( page, fixture.firstPage.id );

			// The canvas iframe follows the scheme too.
			await expect(
				page
					.frameLocator( 'iframe[name="editor-canvas"]' )
					.first()
					.locator( 'body' )
			).toHaveCSS( 'background-color', 'rgb(39, 42, 49)' );
		} finally {
			releaseFirstLocator();
			await setColorScheme( requestUtils, 'auto' );
			await deleteIfCreated(
				requestUtils,
				fixture.firstPage &&
					`/wp/v2/crtxt_documents/${ fixture.firstPage.id }`
			);
		}
	} );

	test( 'waits for cover images before revealing the next page', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};
		let releaseCoverImage = () => {};
		let markCoverImageRequested = () => {};

		try {
			fixture.firstMedia = await uploadCoverMedia(
				requestUtils,
				`cover-a-${ SUFFIX }.png`
			);
			fixture.secondMedia = await uploadCoverMedia(
				requestUtils,
				`cover-b-${ SUFFIX }.png`
			);
			fixture.firstPage = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: COVER_FIRST_PAGE_TITLE,
					status: 'private',
					featured_media: fixture.firstMedia.id,
				},
			} );
			fixture.secondPage = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: COVER_SECOND_PAGE_TITLE,
					status: 'private',
					featured_media: fixture.secondMedia.id,
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.firstPage.id }`
			);
			await waitForEditorPost( page, fixture.firstPage.id );
			await waitForCoverImagePainted( page );

			const coverImageGate = new Promise( ( resolve ) => {
				releaseCoverImage = resolve;
			} );
			const coverImageRequested = new Promise( ( resolve ) => {
				markCoverImageRequested = resolve;
			} );
			const coverImageName = `cover-b-${ SUFFIX }.png`;
			await page.route( `**/${ coverImageName }**`, async ( route ) => {
				markCoverImageRequested();
				await coverImageGate;
				await route.continue();
			} );

			await page
				.locator( '.cortext-sidebar' )
				.getByRole( 'button', {
					name: COVER_SECOND_PAGE_TITLE,
					exact: true,
				} )
				.click();
			await coverImageRequested;
			await page.waitForTimeout( 100 );
			if ( ! ( await coverImagePainted( page ) ) ) {
				await expectOldCanvasSnapshotHeld( page );
			}

			releaseCoverImage();
			await waitForTransitionModeToClear( page );
			await waitForEditorPost( page, fixture.secondPage.id );
			await waitForCoverImagePainted( page );
		} finally {
			releaseCoverImage();
			await deleteIfCreated(
				requestUtils,
				fixture.secondPage &&
					`/wp/v2/crtxt_documents/${ fixture.secondPage.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.firstPage &&
					`/wp/v2/crtxt_documents/${ fixture.firstPage.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.secondMedia &&
					`/wp/v2/media/${ fixture.secondMedia.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.firstMedia && `/wp/v2/media/${ fixture.firstMedia.id }`
			);
		}
	} );

	test( 'keeps the current page visible while collection rows load', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};
		let releaseCollection = () => {};
		let releaseRows = () => {};

		try {
			fixture.firstPage = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: { title: FIRST_PAGE_TITLE, status: 'private' },
			} );
			fixture.secondPage = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: { title: SECOND_PAGE_TITLE, status: 'private' },
			} );
			fixture.collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: COLLECTION_TITLE,
					status: 'private',
				},
			} );
			// Promote the document to a collection so the trait mirror term
			// gets created; without `cortext_fields` the row insert below
			// would be a silent no-op on `cortext_trait`.
			fixture.field = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
				data: {
					title: 'Title',
					type: 'text',
				},
			} );
			fixture.entry = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: ENTRY_TITLE,
					status: 'private',
					cortext_trait: fixture.collection.id,
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.firstPage.id }`
			);
			await waitForEditorPost( page, fixture.firstPage.id );

			const canvasBefore = await page
				.locator( '.cortext-canvas' )
				.elementHandle();
			expect( canvasBefore ).not.toBeNull();

			const sidebar = page.locator( '.cortext-sidebar' );
			await sidebar
				.getByRole( 'button', {
					name: SECOND_PAGE_TITLE,
					exact: true,
				} )
				.click();
			await waitForEditorPost( page, fixture.secondPage.id );
			await waitForTransitionModeToClear( page );

			const canvasAfter = await page
				.locator( '.cortext-canvas' )
				.elementHandle();
			expect( canvasAfter ).not.toBeNull();
			await expect( page.locator( '.cortext-canvas' ) ).toHaveCount( 1 );
			const keptCanvas = await page.evaluate(
				( [ before, after ] ) => before === after,
				[ canvasBefore, canvasAfter ]
			);
			expect( keptCanvas ).toBe( true );

			const pagePane = page
				.locator( '.cortext-workspace__pane' )
				.filter( { has: page.locator( '.cortext-canvas' ) } );
			await expect( pagePane ).toHaveAttribute( 'data-active', 'true' );

			const collectionGate = new Promise( ( resolve ) => {
				releaseCollection = resolve;
			} );
			await page.route(
				`**/wp-json/wp/v2/crtxt_documents/${ fixture.collection.id }**`,
				async ( route ) => {
					await collectionGate;
					await route.continue();
				}
			);
			const collectionRequest = page.waitForRequest( ( request ) =>
				request
					.url()
					.includes(
						`/wp-json/wp/v2/crtxt_documents/${ fixture.collection.id }`
					)
			);
			const rowsGate = new Promise( ( resolve ) => {
				releaseRows = resolve;
			} );
			await page.route(
				'**/wp-json/cortext/v1/rows**',
				async ( route ) => {
					if (
						route
							.request()
							.url()
							.includes( `trait=${ fixture.collection.id }` )
					) {
						await rowsGate;
					}
					await route.continue();
				}
			);
			const rowsRequest = page.waitForRequest(
				( request ) =>
					request.url().includes( '/wp-json/cortext/v1/rows' ) &&
					request.url().includes( `trait=${ fixture.collection.id }` )
			);

			await resetViewTransitionProbe( page );
			await sidebar
				.getByRole( 'button', {
					name: COLLECTION_TITLE,
					exact: true,
				} )
				.click();
			await collectionRequest;
			await expect( pagePane ).toHaveAttribute( 'data-active', 'true' );
			releaseCollection();
			await rowsRequest;
			await expect( pagePane ).toHaveAttribute( 'data-active', 'true' );
			// While rows are held, the current page stays on screen, either
			// live or as the held view transition snapshot.
			expect(
				( await canvasContainsAnyTitle( page, [
					SECOND_PAGE_TITLE,
				] ) ) || ( await isOldCanvasSnapshotVisible( page ) )
			).toBe( true );

			// Full-page collections now render inside the BlockCanvas iframe,
			// so the data-view is never directly under the workspace pane.
			await expect(
				page.locator(
					'.cortext-workspace__pane[data-active="true"] > .cortext-data-view'
				)
			).toHaveCount( 0 );

			const dataViewPaint = waitForActiveDataViewWithoutBlanking( page, [
				ENTRY_TITLE,
			] );
			releaseRows();
			await expectRouteViewTransition(
				page,
				'document to collection',
				'hold-old-canvas'
			);
			await dataViewPaint;

			const activeCollection = page
				.frameLocator( '[name="editor-canvas"]' )
				.locator( '.cortext-data-view' );
			await expect( activeCollection ).toBeVisible();
			await expect( activeCollection ).toContainText( ENTRY_TITLE );

			// Pages and collections share the Canvas pane now, so the pane
			// stays active through the swap; the document inside the iframe
			// is what changes.
			await expect( pagePane ).toHaveAttribute( 'data-active', 'true' );
			await expect( pagePane ).toHaveCSS( 'visibility', 'visible' );

			await resetViewTransitionProbe( page );
			await sidebar
				.getByRole( 'button', {
					name: FIRST_PAGE_TITLE,
					exact: true,
				} )
				.click();
			await waitForEditorPost( page, fixture.firstPage.id );
			await expectRouteViewTransition(
				page,
				'collection to document',
				'hold-old-canvas'
			);
			await expect( pagePane ).toHaveAttribute( 'data-active', 'true' );
			// Pages and collections share the Canvas pane, so the round trip
			// keeps the pane alive instead of swapping in a different one.
			// React may or may not reuse the same .cortext-canvas DOM node
			// when the inner postType changes, so assert presence and
			// content rather than strict node identity.
			await expect( page.locator( '.cortext-canvas' ) ).toHaveCount( 1 );
		} finally {
			releaseCollection();
			releaseRows();
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.secondPage &&
					`/wp/v2/crtxt_documents/${ fixture.secondPage.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.firstPage &&
					`/wp/v2/crtxt_documents/${ fixture.firstPage.id }`
			);
		}
	} );
} );
