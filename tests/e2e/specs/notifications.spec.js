/**
 * E2E coverage for notifications.
 *
 * The admin mentions a new editor in a document. The editor signs in, finds
 * the mention in their notifications, opens it, and the unread count goes away.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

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

test.describe( 'Notifications', () => {
	test( 'shows a mention and opens its document', async ( {
		browser,
		baseURL,
		requestUtils,
	} ) => {
		const suffix = `${ Date.now().toString( 36 ) }${ Math.floor(
			Math.random() * 1000
		) }`;
		const account = {
			username: `notifications-${ suffix }`,
			email: `notifications-${ suffix }@example.test`,
			password: `notifications-password-${ suffix }`,
			roles: [ 'editor' ],
		};
		const title = `E2E Notifications ${ suffix }`;
		let user;
		let doc;
		let context;

		try {
			user = await requestUtils.createUser( account );
			doc = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title,
					status: 'private',
					content: `<!-- wp:paragraph --><p>Ask <span class="cortext-person-mention" data-crtxt-user="${ user.id }">Mentioned Person</span></p><!-- /wp:paragraph -->`,
				},
			} );

			let page;
			( { context, page } = await signIn( browser, baseURL, account ) );
			await page.goto( '/wp-admin/admin.php?page=cortext' );
			await page.evaluate( () =>
				window.wp.apiFetch( {
					path: '/cortext/v1/tour',
					method: 'PUT',
					data: { off: true, done: [] },
				} )
			);
			await page.reload();

			const sidebar = page.locator( '.cortext-sidebar' );
			const notificationsButton = sidebar.getByRole( 'button', {
				name: 'Notifications, 1 unread',
			} );
			await expect( notificationsButton ).toBeVisible( {
				timeout: 15_000,
			} );
			await notificationsButton.click();

			const item = page.getByRole( 'button', {
				name: new RegExp( `mentioned you in ${ title }` ),
			} );
			await expect( item ).toBeVisible();
			await item.click();

			await expect( page ).toHaveURL(
				new RegExp( `p=%2F[^&]*${ doc.id }` )
			);
			await expect(
				sidebar.getByRole( 'button', {
					name: 'Notifications',
					exact: true,
				} )
			).toBeVisible();
		} finally {
			await context?.close();
			if ( doc?.id ) {
				await requestUtils
					.rest( {
						method: 'DELETE',
						path: `/wp/v2/crtxt_documents/${ doc.id }`,
						params: { force: true },
					} )
					.catch( () => {} );
			}
			if ( user?.id ) {
				await requestUtils
					.rest( {
						method: 'DELETE',
						path: `/wp/v2/users/${ user.id }`,
						params: { force: true, reassign: 1 },
					} )
					.catch( () => {} );
			}
		}
	} );
} );
