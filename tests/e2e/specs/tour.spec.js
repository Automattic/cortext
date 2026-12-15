/**
 * E2E coverage for the guided tour.
 *
 * Tour progress is saved per user and the other specs share the admin, whose
 * tour is off. Every test here signs in as a user of its own, so a first visit
 * is a real first visit and nothing leaks into specs running in parallel.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const INTRO = [
	'welcome',
	'look',
	'demo-content',
	'create-document',
	'wrap-up',
];
const CONTEXTUAL = [
	'collection',
	'properties',
	'relation',
	'peek',
	'templates',
	'add-trait',
	'mentions',
	'traits',
	'trash',
	'archived',
	'import',
	'command-palette',
	'wrap-up',
];

const signedOut = { cookies: [], origins: [] };

async function signIn( browser, baseURL, user ) {
	const context = await browser.newContext( {
		baseURL,
		storageState: signedOut,
	} );
	const page = await context.newPage();
	await page.goto( '/wp-login.php' );
	await page.locator( '#user_login' ).fill( user.username );
	await page.locator( '#user_pass' ).fill( user.password );
	await page.locator( '#wp-submit' ).click();
	await page.waitForURL( /wp-admin/ );
	return { context, page };
}

async function openApp( page, appPath = '' ) {
	const query = appPath ? `&p=/${ appPath }` : '';
	await page.goto( `/wp-admin/admin.php?page=cortext${ query }` );
	await expect( page.locator( '.cortext-root' ) ).toBeVisible( {
		timeout: 15000,
	} );
}

// Saves tour progress for the signed-in user, as the app would.
async function saveTour( page, progress ) {
	await page.evaluate(
		( data ) =>
			window.wp.apiFetch( {
				path: '/cortext/v1/tour',
				method: 'PUT',
				data,
			} ),
		progress
	);
}

function allBut( ...pending ) {
	return [ ...INTRO, ...CONTEXTUAL ].filter(
		( step ) => ! pending.includes( step )
	);
}

function step( page, name ) {
	return page.getByRole( 'dialog', { name } );
}

test.describe( 'Guided tour', () => {
	let user;
	let seededPage;
	let context;
	let page;

	test.beforeEach( async ( { browser, baseURL, requestUtils } ) => {
		const suffix = `${ Date.now().toString( 36 ) }${ Math.floor(
			Math.random() * 1000
		) }`;
		const account = {
			username: `tour-${ suffix }`,
			email: `tour-${ suffix }@example.test`,
			password: `tour-password-${ suffix }`,
			roles: [ 'editor' ],
		};
		const created = await requestUtils.createUser( account );
		user = { ...account, id: created.id };

		// The workspace is never empty here, so the step that offers demo
		// content stays out of the way.
		seededPage = await requestUtils.rest( {
			method: 'POST',
			path: '/wp/v2/crtxt_documents',
			data: { title: `Tour page ${ suffix }`, status: 'private' },
		} );

		( { context, page } = await signIn( browser, baseURL, user ) );
	} );

	test.afterEach( async ( { requestUtils } ) => {
		await context?.close();
		const cleanups = [
			[ `/wp/v2/crtxt_documents/${ seededPage?.id }`, { force: true } ],
			[ `/wp/v2/users/${ user?.id }`, { force: true, reassign: 1 } ],
		];
		for ( const [ path, params ] of cleanups ) {
			try {
				await requestUtils.rest( { method: 'DELETE', path, params } );
			} catch {
				// Cleanup is best effort.
			}
		}
	} );

	test( 'welcomes a first visit, then offers a look and a mode', async () => {
		await openApp( page, String( seededPage.id ) );

		const welcome = step( page, 'Welcome aboard!' );
		await expect( welcome ).toBeVisible();
		await expect( welcome ).toContainText( 'still in beta' );
		await expect( welcome ).toContainText( 'play with test content first' );
		await expect(
			welcome.getByRole( 'link', { name: /Share feedback on GitHub/ } )
		).toBeVisible();
		await expect( welcome ).toBeFocused();
		await expect( welcome.getByRole( 'radio' ) ).toHaveCount( 0 );
		await expect(
			page.getByRole( 'button', { name: 'Got it' } )
		).toHaveCount( 0 );

		await welcome.getByRole( 'button', { name: 'Let’s go' } ).click();
		const look = step( page, 'Make it yours' );
		await expect( look ).toBeVisible();

		await look.getByRole( 'radio', { name: 'Dark' } ).click();
		await expect( page.locator( 'html' ) ).toHaveAttribute(
			'data-cortext-scheme',
			'dark'
		);

		// The arrow keys pick a color scheme while it has the focus.
		await page.keyboard.press( 'ArrowLeft' );
		await expect(
			look.getByRole( 'radio', { name: 'Light' } )
		).toBeChecked();
		await expect( look ).toBeVisible();

		await expect(
			look.getByRole( 'radio', { name: 'Cortext' } )
		).toBeChecked();
		await look.getByText( 'Console', { exact: true } ).click();
		await expect( page.locator( 'html' ) ).toHaveAttribute(
			'data-cortext-interface',
			'console'
		);

		// And move between looks.
		await page.keyboard.press( 'ArrowRight' );
		await expect(
			look.getByRole( 'radio', { name: 'Gazette' } )
		).toBeChecked();
		await expect( look ).toBeVisible();

		await look.getByRole( 'button', { name: 'Looks good' } ).click();
		const create = step( page, 'Your first document' );
		await expect( create ).toBeVisible();

		await page.keyboard.press( 'ArrowLeft' );
		await expect( look ).toBeVisible();
		await look.getByRole( 'button', { name: 'Close this tip' } ).focus();
		await page.keyboard.press( 'ArrowRight' );
		await expect( create ).toBeVisible();

		await page.keyboard.press( 'Escape' );
		await expect( create ).toBeHidden();
		await expect(
			step( page, 'Is this a Book? A Person? A Task?' )
		).toBeVisible();
	} );

	test( 'shows a step on its screen and brings it back on return', async () => {
		await openApp( page );
		await saveTour( page, { off: false, done: allBut( 'traits' ) } );
		await openApp( page, String( seededPage.id ) );

		const traits = step( page, 'Your traits, all lined up' );
		await expect(
			page.locator( 'iframe[name="editor-canvas"]' ).first()
		).toBeVisible( { timeout: 15000 } );
		await expect( traits ).toBeHidden();

		await page
			.locator( '.cortext-sidebar' )
			.getByRole( 'button', { name: 'Traits', exact: true } )
			.click();
		await expect( traits ).toBeVisible();

		await page.goBack();
		await expect( traits ).toBeHidden();

		await page.goForward();
		await expect( traits ).toBeVisible();
	} );

	test( 'finishes a step when you do what it points at', async ( {
		requestUtils,
	} ) => {
		await openApp( page );
		await saveTour( page, {
			off: false,
			done: [ 'welcome', 'look', 'demo-content' ],
		} );
		await openApp( page, String( seededPage.id ) );

		const create = step( page, 'Your first document' );
		await expect( create ).toBeVisible();

		const saved = page.waitForResponse(
			( response ) =>
				response.url().includes( 'cortext/v1/tour' ) && response.ok()
		);
		await page
			.getByRole( 'button', { name: 'New document', exact: true } )
			.click();
		await expect( create ).toBeHidden();
		// The app rewrites the seeded page's URL to its slug on load, so wait
		// for a different document id, not just a different URL.
		const openId = ( url ) =>
			Number( url.searchParams.get( 'p' )?.match( /(\d+)$/ )?.[ 1 ] );
		await page.waitForURL(
			( url ) => openId( url ) > 0 && openId( url ) !== seededPage.id
		);
		const createdId = openId( new URL( page.url() ) );
		await saved;

		try {
			await page.reload();
			await expect(
				step( page, 'Is this a Book? A Person? A Task?' )
			).toBeVisible( {
				timeout: 15000,
			} );
			await expect( create ).toBeHidden();
		} finally {
			await requestUtils.rest( {
				method: 'DELETE',
				path: `/wp/v2/crtxt_documents/${ createdId }`,
				params: { force: true },
			} );
		}
	} );

	test( 'keeps a closed step closed and stays out of the way', async () => {
		await openApp( page );
		await saveTour( page, {
			off: false,
			done: allBut( 'traits', 'import' ),
		} );
		await openApp( page, 'traits' );

		const traits = step( page, 'Your traits, all lined up' );
		await expect( traits ).toBeVisible();

		// A click elsewhere only hides the step until the next screen.
		await page.locator( '.cortext-topbar' ).click();
		await expect( traits ).toBeHidden();
		await page.reload();
		await expect( traits ).toBeVisible( { timeout: 15000 } );

		const saved = page.waitForResponse(
			( response ) =>
				response.url().includes( 'cortext/v1/tour' ) && response.ok()
		);
		await traits.getByRole( 'button', { name: 'Close this tip' } ).click();
		await expect( traits ).toBeHidden();
		await saved;
		await page.reload();
		await expect( page.locator( '.cortext-traits-pane' ) ).toBeVisible( {
			timeout: 15000,
		} );
		await expect( traits ).toBeHidden();
	} );

	test( 'skips the tour for good, in this browser and any other', async ( {
		browser,
		baseURL,
	} ) => {
		await openApp( page, String( seededPage.id ) );

		const welcome = step( page, 'Welcome aboard!' );
		const saved = page.waitForResponse(
			( response ) =>
				response.url().includes( 'cortext/v1/tour' ) && response.ok()
		);
		await welcome.getByRole( 'button', { name: 'Skip the tour' } ).click();
		await expect( welcome ).toBeHidden();
		await saved;
		await expect( page.getByTestId( 'snackbar' ) ).toContainText(
			'Tour skipped'
		);

		await page.reload();
		await expect( page.locator( '.cortext-sidebar' ) ).toBeVisible( {
			timeout: 15000,
		} );
		await expect( welcome ).toBeHidden();

		const other = await signIn( browser, baseURL, user );
		try {
			await openApp( other.page, String( seededPage.id ) );
			await expect(
				other.page.locator( '.cortext-sidebar' )
			).toBeVisible( { timeout: 15000 } );
			await expect( step( other.page, 'Welcome aboard!' ) ).toBeHidden();
		} finally {
			await other.context.close();
		}
	} );

	test( 'starts over from the command palette', async () => {
		await openApp( page );
		await saveTour( page, { off: true, done: [ 'welcome' ] } );
		await openApp( page, String( seededPage.id ) );

		const welcome = step( page, 'Welcome aboard!' );
		await expect( page.locator( '.cortext-sidebar' ) ).toBeVisible( {
			timeout: 15000,
		} );
		await expect( welcome ).toBeHidden();

		// The keyboard shortcut is flaky in headless Chromium, so open the
		// palette through the bridge event it shares with the sidebar button.
		await page.evaluate( () => {
			window.dispatchEvent( new Event( 'cortext:open-command-palette' ) );
		} );
		await page.getByRole( 'option', { name: /Take the tour/ } ).click();

		await expect( welcome ).toBeVisible();
	} );

	test( 'starts over on the screen where a step was hidden', async () => {
		await openApp( page, String( seededPage.id ) );

		const welcome = step( page, 'Welcome aboard!' );
		await expect( welcome ).toBeVisible();

		// Opening the palette from the sidebar is a click outside the step,
		// which hides it for this screen.
		await page.locator( '.cortext-sidebar__quick-action--search' ).click();
		await expect( welcome ).toBeHidden();
		await page.getByRole( 'option', { name: /Take the tour/ } ).click();

		await expect( welcome ).toBeVisible();
	} );

	test( 'ends with how to see it again once the rest are done', async () => {
		await openApp( page );
		await saveTour( page, {
			off: false,
			done: allBut( 'wrap-up', 'demo-content', 'import' ),
		} );
		await openApp( page, String( seededPage.id ) );

		const end = step( page, 'You’re all set' );
		await expect( end ).toBeVisible();
		await expect( end ).toContainText( 'Take the tour' );
		await expect(
			end.getByRole( 'link', { name: /Share feedback on GitHub/ } )
		).toBeVisible();
	} );

	test( 'gets out of the way when you click into the document', async () => {
		await openApp( page, String( seededPage.id ) );

		const welcome = step( page, 'Welcome aboard!' );
		await expect( welcome ).toBeVisible();

		// The click lands in the editor canvas, inside its own iframe.
		await page
			.frameLocator( 'iframe[name="editor-canvas"]' )
			.first()
			.locator( '[data-type="core/post-title"]' )
			.click();

		await expect( welcome ).toBeHidden();
	} );
} );
