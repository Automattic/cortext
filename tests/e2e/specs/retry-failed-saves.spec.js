/**
 * E2E coverage for text typed while saving fails: it's sent on its own once
 * saving works again, without typing anything else.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );
const { uniqueSuffix } = require( '../utils' );

const DOCUMENTS = '/wp/v2/crtxt_documents';

test.describe( 'Text typed while saving fails', () => {
	let doc;
	let isSave;

	const savedText = async ( requestUtils ) =>
		(
			await requestUtils.rest( {
				path: `${ DOCUMENTS }/${ doc.id }`,
				params: { context: 'edit' },
			} )
		).content.raw
			.match( /<p>.*?<\/p>/g )
			?.join( '' );
	const notice = ( page, hasText ) =>
		page.getByTestId( 'snackbar' ).filter( { hasText } );
	const putCursorInText = async ( admin, page ) => {
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ doc.id }`
		);
		const paragraph = page
			.locator( 'iframe[name="editor-canvas"]' )
			.first()
			.contentFrame()
			.locator( '[data-type="core/paragraph"]' )
			.first();
		await expect( paragraph ).toHaveText( 'Old' );
		await paragraph.click();
		await page.keyboard.press( 'End' );
	};

	test.beforeEach( async ( { requestUtils } ) => {
		doc = await requestUtils.rest( {
			method: 'POST',
			path: DOCUMENTS,
			data: {
				status: 'private',
				title: `Failed save ${ uniqueSuffix() }`,
				content:
					'<!-- wp:paragraph --><p>Old</p><!-- /wp:paragraph -->',
			},
		} );
		isSave = ( url ) =>
			new RegExp( `crtxt_documents/${ doc.id }(?!\\d)` ).test(
				decodeURIComponent( url.href )
			);
	} );

	test.afterEach( async ( { requestUtils } ) => {
		await requestUtils.rest( {
			method: 'DELETE',
			path: `${ DOCUMENTS }/${ doc.id }`,
			params: { force: true },
		} );
	} );

	test( 'is saved when the connection comes back', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		await putCursorInText( admin, page );
		await page.context().setOffline( true );
		await page.keyboard.type( ' typed' );
		await expect(
			notice( page, "Couldn't save your changes." )
		).toBeVisible();
		expect( await savedText( requestUtils ) ).toBe( '<p>Old</p>' );

		await page.context().setOffline( false );

		await expect( notice( page, 'All changes saved.' ) ).toBeVisible();
		expect( await savedText( requestUtils ) ).toBe( '<p>Old typed</p>' );
	} );

	test( 'is saved when the server works again', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		await putCursorInText( admin, page );
		let tries = 0;
		await page.route( isSave, ( route ) => {
			if ( route.request().method() === 'GET' ) {
				return route.continue();
			}
			tries++;
			return route.fulfill( { status: 503, body: '' } );
		} );
		await page.keyboard.type( ' typed' );
		await expect(
			notice( page, "Couldn't save your changes." )
		).toBeVisible();
		const triesWhileTyping = tries;

		await expect
			.poll( () => tries, { timeout: 10000 } )
			.toBe( triesWhileTyping + 1 );
		await page.unroute( isSave );

		await expect( notice( page, 'All changes saved.' ) ).toBeVisible( {
			timeout: 15000,
		} );
		expect( await savedText( requestUtils ) ).toBe( '<p>Old typed</p>' );
	} );

	test( "stays on screen, unsaved, when the person can't edit the document", async ( {
		admin,
		page,
	} ) => {
		await putCursorInText( admin, page );
		let tries = 0;
		await page.route( isSave, ( route ) => {
			if ( route.request().method() === 'GET' ) {
				return route.continue();
			}
			tries++;
			return route.fulfill( {
				status: 403,
				json: {
					code: 'rest_cannot_edit',
					message: 'Sorry, you are not allowed to edit this post.',
					data: { status: 403 },
				},
			} );
		} );
		await page.keyboard.type( ' typed' );
		const failure = notice( page, "Couldn't save your changes." );
		await expect( failure ).toBeVisible();
		const triesWhileTyping = tries;

		// The first retry would come after 5 seconds.
		await page.waitForTimeout( 8000 );

		expect( tries ).toBe( triesWhileTyping );
		await expect( failure ).toBeVisible();
		await expect(
			page
				.locator( 'iframe[name="editor-canvas"]' )
				.first()
				.contentFrame()
				.locator( '[data-type="core/paragraph"]' )
				.first()
		).toHaveText( 'Old typed' );
	} );

	test( "isn't saved over a change made elsewhere in the meantime", async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		await putCursorInText( admin, page );
		await page.context().setOffline( true );
		await page.keyboard.type( ' typed' );
		await expect(
			notice( page, "Couldn't save your changes." )
		).toBeVisible();
		await requestUtils.rest( {
			method: 'POST',
			path: `${ DOCUMENTS }/${ doc.id }`,
			data: {
				content:
					'<!-- wp:paragraph --><p>New from elsewhere</p><!-- /wp:paragraph -->',
			},
		} );

		await page.context().setOffline( false );

		const keep = page.getByRole( 'button', { name: 'Keep my changes' } );
		await expect( keep ).toBeVisible();
		expect( await savedText( requestUtils ) ).toBe(
			'<p>New from elsewhere</p>'
		);

		await keep.click();
		await expect( notice( page, 'All changes saved.' ) ).toBeVisible();
		expect( await savedText( requestUtils ) ).toBe( '<p>Old typed</p>' );
	} );
} );
