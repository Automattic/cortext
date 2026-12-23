/**
 * E2E coverage for what each WordPress role can open in Cortext.
 *
 * The admin (requestUtils) creates the documents other roles try to open.
 * Every other role signs in with a context and a user of its own.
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
	// wp-login.php focuses the username field a moment after load; wait for
	// it so it doesn't land in the middle of filling the form.
	await expect( page.locator( '#user_login' ) ).toBeFocused();
	await page.locator( '#user_login' ).fill( user.username );
	await page.locator( '#user_pass' ).fill( user.password );
	await expect( page.locator( '#user_login' ) ).toHaveValue( user.username );
	await expect( page.locator( '#user_pass' ) ).toHaveValue( user.password );
	await page.locator( '#wp-submit' ).click();
	await page.waitForURL( /wp-admin/ );
	// Roles without Cortext can't save tour progress, and don't need to.
	await page.evaluate( () =>
		window.wp
			?.apiFetch?.( {
				path: '/cortext/v1/tour',
				method: 'PUT',
				data: { off: true, done: [] },
			} )
			?.catch( () => null )
	);
	return { context, page };
}

async function createUser( requestUtils, role ) {
	const suffix = `${ Date.now().toString( 36 ) }${ Math.floor(
		Math.random() * 1000
	) }`;
	const account = {
		username: `${ role }-${ suffix }`,
		email: `${ role }-${ suffix }@example.test`,
		password: `${ role }-password-${ suffix }`,
		roles: [ role ],
	};
	const created = await requestUtils.createUser( account );
	return { ...account, id: created.id };
}

async function deleteUser( requestUtils, user ) {
	try {
		await requestUtils.rest( {
			method: 'DELETE',
			path: `/wp/v2/users/${ user?.id }`,
			params: { force: true, reassign: 1 },
		} );
	} catch {
		// Cleanup is best effort.
	}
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
		author = await createUser( requestUtils, 'author' );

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

test.describe( "What an Author can do in a kind of someone else's collection", () => {
	let author;
	let parent;
	let collection;
	let field;
	let row;
	let context;
	let page;

	test.beforeEach( async ( { browser, baseURL, requestUtils } ) => {
		const suffix = Date.now().toString( 36 );
		const create = ( data ) =>
			requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data,
			} );
		author = await createUser( requestUtils, 'author' );
		( { context, page } = await signIn( browser, baseURL, author ) );

		// The Author can open and edit their collection. Its documents also
		// join the admin's, which the Author can't add to.
		parent = await create( {
			title: `Admin plans ${ suffix }`,
			status: 'publish',
			cortext_collection: true,
		} );
		collection = await page.evaluate(
			( data ) =>
				window.wp.apiFetch( {
					path: '/wp/v2/crtxt_documents',
					method: 'POST',
					data,
				} ),
			{
				title: `Author plans ${ suffix }`,
				status: 'private',
				cortext_collection: true,
			}
		);
		await requestUtils.rest( {
			method: 'PUT',
			path: `/cortext/v1/documents/${ collection.id }/kind-of`,
			data: { collection_ids: [ parent.id ] },
		} );
		field = await requestUtils.rest( {
			method: 'POST',
			path: `/cortext/v1/collections/${ collection.id }/fields`,
			data: { title: 'Due', type: 'date' },
		} );
		row = await create( {
			title: `Admin task ${ suffix }`,
			status: 'private',
			cortext_trait: collection.id,
			meta: {
				[ `field-${ field.id }` ]: new Date()
					.toISOString()
					.slice( 0, 10 ),
			},
		} );
	} );

	test.afterEach( async ( { requestUtils } ) => {
		await context?.close();
		for ( const path of [
			`/wp/v2/crtxt_documents/${ row?.id }`,
			`/wp/v2/crtxt_fields/${ field?.id }`,
			`/wp/v2/crtxt_documents/${ collection?.id }`,
			`/wp/v2/crtxt_documents/${ parent?.id }`,
		] ) {
			try {
				await requestUtils.rest( {
					method: 'DELETE',
					path,
					params: { force: true },
				} );
			} catch {
				// Cleanup is best effort.
			}
		}
		await deleteUser( requestUtils, author );
	} );

	// Opens a page of the Author's own with a view of the collection.
	async function openView( type ) {
		const attributes = {
			collectionId: collection.id,
			view_list: [
				{
					slug: 'default',
					title: 'Plans',
					view: {
						type,
						fields: [],
						layout: { dateField: `field-${ field.id }` },
					},
				},
			],
		};
		const own = await page.evaluate(
			( content ) =>
				window.wp.apiFetch( {
					path: '/wp/v2/crtxt_documents',
					method: 'POST',
					data: { title: 'My page', status: 'private', content },
				} ),
			`<!-- wp:cortext/data-view ${ JSON.stringify( attributes ) } /-->`
		);
		await openApp( page, String( own.id ) );
		return page.frameLocator( '[name="editor-canvas"]' ).first();
	}

	test( 'refuses moving and adding documents', async () => {
		const statuses = await page.evaluate(
			( [ rowId, collectionId, key ] ) =>
				Promise.all(
					[
						[ `/wp/v2/crtxt_documents/${ rowId }`, {} ],
						[
							'/wp/v2/crtxt_documents',
							{ title: 'Mine', cortext_trait: collectionId },
						],
					].map( ( [ path, data ] ) =>
						window.wp
							.apiFetch( {
								path,
								method: 'POST',
								data: {
									...data,
									meta: { [ key ]: '2030-01-01' },
								},
							} )
							.then(
								() => 200,
								( error ) => error.data?.status
							)
					)
				),
			[ row.id, collection.id, `field-${ field.id }` ]
		);
		expect( statuses ).toEqual( [ 403, 403 ] );
	} );

	test( 'offers neither on a timeline', async () => {
		const canvas = await openView( 'timeline' );
		const timeline = canvas.locator( '.cortext-timeline' );
		await expect(
			timeline.getByRole( 'listitem' ).getByText( row.title.raw ).first()
		).toBeVisible();

		await expect(
			timeline.getByRole( 'button', { name: row.title.raw } )
		).toHaveCount( 0 );
		await expect(
			canvas.getByRole( 'button', { name: 'New', exact: true } )
		).toHaveCount( 0 );
	} );

	test( 'offers neither on a calendar', async () => {
		const canvas = await openView( 'calendar' );
		const calendar = canvas.locator( '.cortext-calendar' );
		await expect(
			calendar.getByText( row.title.raw, { exact: true } )
		).toBeVisible();

		await expect(
			calendar.getByRole( 'button', { name: row.title.raw } )
		).toHaveCount( 0 );
		await expect(
			calendar.getByRole( 'button', { name: /^New document/ } )
		).toHaveCount( 0 );
		await expect(
			canvas.getByRole( 'button', { name: 'New', exact: true } )
		).toHaveCount( 0 );
	} );
} );

for ( const role of [ 'contributor', 'subscriber' ] ) {
	test.describe( `What a ${ role } can open`, () => {
		let user;
		let context;
		let page;

		test.beforeEach( async ( { browser, baseURL, requestUtils } ) => {
			user = await createUser( requestUtils, role );
			( { context, page } = await signIn( browser, baseURL, user ) );
		} );

		test.afterEach( async ( { requestUtils } ) => {
			await context?.close();
			await deleteUser( requestUtils, user );
		} );

		test( "can't get into Cortext", async () => {
			await page.goto( '/wp-admin/' );
			await expect(
				page.locator( '#adminmenu' ).getByRole( 'link', {
					name: 'Cortext',
					exact: true,
				} )
			).toHaveCount( 0 );

			await page.goto( '/wp-admin/admin.php?page=cortext' );
			await expect( page.locator( '.cortext-root' ) ).toHaveCount( 0 );
			await expect( page.locator( 'body' ) ).toContainText(
				'not allowed'
			);
		} );
	} );
}

test.describe( 'What an Editor can open', () => {
	let editor;
	let adminPage;
	let context;
	let page;

	test.beforeEach( async ( { browser, baseURL, requestUtils } ) => {
		editor = await createUser( requestUtils, 'editor' );
		const suffix = Date.now().toString( 36 );
		adminPage = await requestUtils.rest( {
			method: 'POST',
			path: '/wp/v2/crtxt_documents',
			data: { title: `Admin plans ${ suffix }`, status: 'private' },
		} );
		( { context, page } = await signIn( browser, baseURL, editor ) );
	} );

	test.afterEach( async ( { requestUtils } ) => {
		await context?.close();
		try {
			await requestUtils.rest( {
				method: 'DELETE',
				path: `/wp/v2/crtxt_documents/${ adminPage?.id }`,
				params: { force: true },
			} );
		} catch {
			// Cleanup is best effort.
		}
		await deleteUser( requestUtils, editor );
	} );

	test( "opens someone else's private document", async () => {
		await openApp( page, String( adminPage.id ) );

		await expect(
			page.getByText( "You don't have access to this document." )
		).toHaveCount( 0 );
		await expect(
			page
				.frameLocator( '[name="editor-canvas"]' )
				.first()
				.getByText( adminPage.title.raw )
		).toBeVisible();
		await expect(
			page.locator( '.cortext-sidebar' ).getByRole( 'button', {
				name: adminPage.title.raw,
				exact: true,
			} )
		).toBeVisible();
	} );
} );
