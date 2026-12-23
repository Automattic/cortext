/**
 * E2E coverage for what an Author sees of other people's documents.
 *
 * The admin (requestUtils) publishes a page and adds a row to a collection the
 * Author owns. The Author signs in with a context of their own.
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
	await page.evaluate( () =>
		window.wp.apiFetch( {
			path: '/cortext/v1/tour',
			method: 'PUT',
			data: { off: true, done: [] },
		} )
	);
	return { context, page };
}

async function openApp( page, appPath ) {
	await page.goto( `/wp-admin/admin.php?page=cortext&p=/${ appPath }` );
	await expect( page.locator( '.cortext-root' ) ).toBeVisible( {
		timeout: 15000,
	} );
}

test.describe( 'What an Author can open', () => {
	let author;
	let adminPage;
	let collection;
	let ownRow;
	let adminRow;
	let context;
	let page;

	test.beforeEach( async ( { browser, baseURL, requestUtils } ) => {
		const suffix = `${ Date.now().toString( 36 ) }${ Math.floor(
			Math.random() * 1000
		) }`;
		const account = {
			username: `author-${ suffix }`,
			email: `author-${ suffix }@example.test`,
			password: `author-password-${ suffix }`,
			roles: [ 'author' ],
		};
		const created = await requestUtils.createUser( account );
		author = { ...account, id: created.id };

		adminPage = await requestUtils.rest( {
			method: 'POST',
			path: '/wp/v2/crtxt_documents',
			data: { title: `Admin notes ${ suffix }`, status: 'publish' },
		} );
		( { context, page } = await signIn( browser, baseURL, author ) );

		// The Author creates the collection and one row from their own session;
		// the admin adds the other row.
		const create = ( data ) =>
			page.evaluate(
				( body ) =>
					window.wp.apiFetch( {
						path: '/wp/v2/crtxt_documents',
						method: 'POST',
						data: body,
					} ),
				data
			);
		collection = await create( {
			title: `Author books ${ suffix }`,
			status: 'private',
			cortext_collection: true,
		} );
		ownRow = await create( {
			title: `Author row ${ suffix }`,
			status: 'private',
			cortext_trait: collection.id,
		} );
		adminRow = await requestUtils.rest( {
			method: 'POST',
			path: '/wp/v2/crtxt_documents',
			data: {
				title: `Admin row ${ suffix }`,
				status: 'private',
				cortext_trait: collection.id,
			},
		} );
	} );

	test.afterEach( async ( { requestUtils } ) => {
		await context?.close();
		const cleanups = [
			[ `/wp/v2/crtxt_documents/${ adminRow?.id }`, { force: true } ],
			[ `/wp/v2/crtxt_documents/${ ownRow?.id }`, { force: true } ],
			[ `/wp/v2/crtxt_documents/${ collection?.id }`, { force: true } ],
			[ `/wp/v2/crtxt_documents/${ adminPage?.id }`, { force: true } ],
			[ `/wp/v2/users/${ author?.id }`, { force: true, reassign: 1 } ],
		];
		for ( const [ path, params ] of cleanups ) {
			try {
				await requestUtils.rest( { method: 'DELETE', path, params } );
			} catch {
				// Cleanup is best effort.
			}
		}
	} );

	test( "says so when a document isn't theirs to open", async () => {
		await openApp( page, String( adminPage.id ) );

		await expect(
			page.getByText( "You don't have access to this document." )
		).toBeVisible();
		await expect(
			page
				.locator( '.cortext-sidebar' )
				.getByRole( 'button', { name: adminPage.title.raw } )
		).toHaveCount( 0 );
	} );

	test( 'keeps rows someone else added read-only', async () => {
		await openApp( page, String( collection.id ) );

		const canvas = page.frameLocator( '[name="editor-canvas"]' ).first();
		const theirs = canvas.getByRole( 'row', {
			name: new RegExp( adminRow.title.raw ),
		} );
		const mine = canvas.getByRole( 'row', {
			name: new RegExp( ownRow.title.raw ),
		} );
		await expect( theirs ).toBeVisible();
		await expect( mine ).toBeVisible();

		await mine.hover();
		await expect(
			mine.getByRole( 'button', { name: 'Actions' } )
		).toHaveCount( 1 );
		await expect(
			mine.getByRole( 'button', { name: 'Open' } )
		).toHaveCount( 1 );

		await theirs.hover();
		await expect(
			theirs.getByRole( 'button', { name: 'Actions' } )
		).toHaveCount( 0 );
		await expect(
			theirs.getByRole( 'button', { name: 'Open' } )
		).toHaveCount( 0 );
		await expect(
			theirs.locator( `[aria-label="Reorder: ${ adminRow.title.raw }"]` )
		).toHaveAttribute( 'aria-disabled', 'true' );
	} );
} );
