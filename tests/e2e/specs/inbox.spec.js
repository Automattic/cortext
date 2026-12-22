/**
 * E2E coverage for the Inbox.
 *
 * The admin mentions a new editor in a document. The editor signs in, finds
 * the mention in the Inbox, opens it, and the unread count goes away.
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

test.describe( 'Inbox', () => {
	test( 'shows a mention and opens its document', async ( {
		browser,
		baseURL,
		requestUtils,
	} ) => {
		const suffix = `${ Date.now().toString( 36 ) }${ Math.floor(
			Math.random() * 1000
		) }`;
		const account = {
			username: `inbox-${ suffix }`,
			email: `inbox-${ suffix }@example.test`,
			password: `inbox-password-${ suffix }`,
			roles: [ 'editor' ],
		};
		const title = `E2E Inbox ${ suffix }`;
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
					content: `<!-- wp:paragraph --><p>Ask <span class="cortext-person-mention" data-crtxt-user="${ user.id }">Inbox Person</span></p><!-- /wp:paragraph -->`,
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
			const inboxButton = sidebar.getByRole( 'button', {
				name: 'Inbox, 1 unread',
			} );
			await expect( inboxButton ).toBeVisible( { timeout: 15_000 } );
			await inboxButton.click();

			const item = page.getByRole( 'button', {
				name: new RegExp( `mentioned you in ${ title }` ),
			} );
			await expect( item ).toBeVisible();
			await item.click();

			await expect( page ).toHaveURL(
				new RegExp( `p=%2F[^&]*${ doc.id }` )
			);
			await expect(
				sidebar.getByRole( 'button', { name: 'Inbox', exact: true } )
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
