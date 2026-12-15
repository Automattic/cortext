/**
 * Smoke test for the Cortext wp-admin shell page.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const { setColorScheme } = require( '../utils' );

test.describe( 'Cortext shell', () => {
	test( 'admin reaches the shell via the admin menu', async ( {
		admin,
		page,
	} ) => {
		await admin.visitAdminPage( 'admin.php', 'page=cortext' );

		await expect( page ).toHaveURL(
			/\/wp-admin\/admin\.php\?page=cortext(?:&p=.*)?$/
		);

		const root = page.locator( '#cortext-root' );
		await expect( root ).toBeVisible();
		// Assert React actually mounted content, not just the empty container.
		await expect( root.locator( ':scope > *' ).first() ).toBeVisible( {
			timeout: 15_000,
		} );
	} );

	test( 'keeps the color scheme in another browser', async ( {
		admin,
		browser,
		baseURL,
		page,
		requestUtils,
	} ) => {
		try {
			await admin.visitAdminPage( 'admin.php', 'page=cortext' );
			await page
				.locator( '.cortext-sidebar' )
				.getByRole( 'button', { name: 'Color scheme' } )
				.click();
			const saved = page.waitForResponse(
				( response ) =>
					response.url().includes( 'users/me' ) && response.ok()
			);
			await page.getByRole( 'menuitem', { name: 'Dark' } ).click();
			await saved;
			await expect( page.locator( 'html' ) ).toHaveAttribute(
				'data-cortext-scheme',
				'dark'
			);

			// Same account, nothing from this browser's storage.
			const { cookies } = await page.context().storageState();
			const other = await browser.newContext( {
				baseURL,
				storageState: { cookies, origins: [] },
			} );
			try {
				const otherPage = await other.newPage();
				await otherPage.goto( '/wp-admin/admin.php?page=cortext' );
				await expect( otherPage.locator( 'html' ) ).toHaveAttribute(
					'data-cortext-scheme',
					'dark'
				);
			} finally {
				await other.close();
			}
		} finally {
			await setColorScheme( requestUtils, 'auto' );
		}
	} );

	test( 'moves a scheme picked in this browser to the account', async ( {
		browser,
		baseURL,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 );
		const account = {
			username: `scheme-${ suffix }`,
			email: `scheme-${ suffix }@example.test`,
			password: `scheme-password-${ suffix }`,
			roles: [ 'editor' ],
		};
		const user = await requestUtils.createUser( account );
		const context = await browser.newContext( {
			baseURL,
			storageState: { cookies: [], origins: [] },
		} );
		try {
			const page = await context.newPage();
			await page.goto( '/wp-login.php' );
			await page.locator( '#user_login' ).fill( account.username );
			await page.locator( '#user_pass' ).fill( account.password );
			await page.locator( '#wp-submit' ).click();
			await page.waitForURL( /wp-admin/ );

			// Before the account had one, the scheme lived in the browser.
			await page.evaluate( () =>
				window.localStorage.setItem( 'cortext.colorScheme', 'dark' )
			);
			const saved = page.waitForResponse(
				( response ) =>
					response.url().includes( 'users/me' ) &&
					response.request().method() === 'POST' &&
					response.ok()
			);
			await page.goto( '/wp-admin/admin.php?page=cortext' );
			await expect( page.locator( 'html' ) ).toHaveAttribute(
				'data-cortext-scheme',
				'dark'
			);
			await saved;

			expect(
				await page.evaluate( () =>
					window.localStorage.getItem( 'cortext.colorScheme' )
				)
			).toBeNull();
			const me = await page.evaluate( () =>
				window.wp.apiFetch( { path: '/wp/v2/users/me?context=edit' } )
			);
			expect( me.meta.cortext_appearance.colorScheme ).toBe( 'dark' );
		} finally {
			await context.close();
			await requestUtils.rest( {
				method: 'DELETE',
				path: `/wp/v2/users/${ user.id }`,
				params: { force: true, reassign: 1 },
			} );
		}
	} );
} );
