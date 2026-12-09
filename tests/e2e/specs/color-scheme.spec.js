const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const workspace = '/wp-admin/admin.php?page=cortext';
const root = '#cortext-root';

test( 'applies the account color scheme before the shell loads in another browser', async ( {
	browser,
	baseURL,
	requestUtils,
} ) => {
	const username = `theme-${ Date.now().toString( 36 ) }`;
	const password = `${ username }-password`;
	const user = await requestUtils.createUser( {
		username,
		email: `${ username }@example.test`,
		password,
		roles: [ 'editor' ],
	} );
	const first = await browser.newContext( {
		baseURL,
		colorScheme: 'light',
		storageState: { cookies: [], origins: [] },
	} );
	let second;

	try {
		const page = await first.newPage();
		await page.goto( '/wp-login.php', { waitUntil: 'domcontentloaded' } );
		await page.locator( '#user_login' ).fill( username );
		await page.locator( '#user_pass' ).fill( password );
		await page.locator( '#wp-submit' ).click();
		await page.waitForURL( /wp-admin/, { waitUntil: 'domcontentloaded' } );
		await page.goto( workspace, { waitUntil: 'domcontentloaded' } );
		const welcome = page.getByRole( 'dialog', { name: 'Welcome aboard!' } );
		await expect( welcome ).toBeVisible();
		const chooseScheme = async ( name ) => {
			const saved = page.waitForResponse( ( response ) =>
				response.url().includes( '/cortext/v1/color-scheme' )
			);
			await welcome.getByRole( 'radio', { name } ).click();
			expect( ( await saved ).ok() ).toBe( true );
		};
		await chooseScheme( 'Dark' );
		await expect( page.locator( root ) ).toHaveAttribute(
			'data-theme',
			'dark'
		);

		const { cookies } = await first.storageState();
		second = await browser.newContext( {
			baseURL,
			colorScheme: 'light',
			storageState: { cookies, origins: [] },
		} );
		const otherPage = await second.newPage();
		await otherPage.route(
			'**/plugins/cortext/build/index.js*',
			( route ) => route.abort()
		);
		await otherPage.goto( workspace, { waitUntil: 'domcontentloaded' } );
		await expect( otherPage.locator( root ) ).toBeEmpty();
		await expect( otherPage.locator( root ) ).toHaveAttribute(
			'data-theme',
			'dark'
		);
		await expect( otherPage.locator( 'body' ) ).toHaveAttribute(
			'data-cortext-theme',
			'dark'
		);

		// Match system is an account choice too. It beats an old local choice
		// but still resolves against the browser opening the workspace.
		await chooseScheme( 'Match system' );
		await otherPage.evaluate( () => {
			localStorage.setItem( 'cortext.colorScheme', 'dark' );
		} );
		await otherPage.reload( { waitUntil: 'domcontentloaded' } );
		await expect( otherPage.locator( root ) ).toHaveAttribute(
			'data-theme',
			'light'
		);
	} finally {
		await second?.close();
		await first.close();
		await requestUtils.rest( {
			method: 'DELETE',
			path: `/wp/v2/users/${ user.id }`,
			params: { force: true, reassign: 1 },
		} );
	}
} );
