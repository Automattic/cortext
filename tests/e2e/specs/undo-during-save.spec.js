/**
 * E2E coverage for undoing a change while autosave is sending it: the change
 * stays undone, on screen and on the server.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const DOCUMENTS = '/wp/v2/crtxt_documents';
const paragraph = ( text ) =>
	`<!-- wp:paragraph --><p>${ text }</p><!-- /wp:paragraph -->`;

test.describe( 'Undoing a change while it is being saved', () => {
	let doc;
	let release;

	const canvas = ( page ) =>
		page.frameLocator( 'iframe[name="editor-canvas"]' );
	const paragraphs = ( page ) =>
		canvas( page ).locator( '[data-type="core/paragraph"]' );
	const title = ( page ) =>
		canvas( page ).locator( '[data-type="core/post-title"]' );
	const isSaving = ( page ) =>
		page.evaluate( () =>
			window.wp.data.select( 'core/editor' ).isSavingPost()
		);
	const saved = async ( requestUtils ) => {
		const { title: name, content } = await requestUtils.rest( {
			path: `${ DOCUMENTS }/${ doc.id }`,
			params: { context: 'edit' },
		} );
		const text = content.raw.match( /<p>.*?<\/p>/g ) ?? [];
		return `${ name.raw }: ${ text.join( '' ) }`;
	};

	// Undoes the last change while its save waits, then lets it finish.
	const undoDuringSave = async ( page, pageUtils ) => {
		await expect.poll( () => isSaving( page ) ).toBe( true );
		await pageUtils.pressKeys( 'primary+z' );
		release();
		await expect.poll( () => isSaving( page ) ).toBe( false );
	};

	test.beforeEach( async ( { admin, page, requestUtils } ) => {
		doc = await requestUtils.rest( {
			method: 'POST',
			path: DOCUMENTS,
			data: {
				title: 'E2E Undo',
				status: 'private',
				content: paragraph( 'One' ) + paragraph( 'Two' ),
			},
		} );
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ doc.id }`
		);
		await expect( paragraphs( page ) ).toHaveText( [ 'One', 'Two' ] );
		const released = new Promise( ( resolve ) => {
			release = resolve;
		} );
		await page.route(
			( url ) =>
				decodeURIComponent( url.href ).includes(
					`${ DOCUMENTS }/${ doc.id }`
				),
			async ( route ) => {
				if ( route.request().method() !== 'GET' ) {
					await released;
				}
				await route.continue();
			}
		);
	} );

	test.afterEach( async ( { requestUtils } ) => {
		await requestUtils.rest( {
			method: 'DELETE',
			path: `${ DOCUMENTS }/${ doc.id }`,
			params: { force: true },
		} );
	} );

	test( 'keeps the first change to the text undone, and the cursor in it', async ( {
		page,
		pageUtils,
		requestUtils,
	} ) => {
		await paragraphs( page ).last().click();
		await page.keyboard.press( 'End' );
		await page.keyboard.type( ' more' );
		await undoDuringSave( page, pageUtils );

		await expect( paragraphs( page ) ).toHaveText( [ 'One', 'Two' ] );
		await expect
			.poll( () => saved( requestUtils ), { timeout: 10000 } )
			.toBe( 'E2E Undo: <p>One</p><p>Two</p>' );
		await page.keyboard.type( '!' );
		await expect( paragraphs( page ) ).toHaveText( [ 'One', 'Two!' ] );
	} );

	test( 'keeps a deleted block back, and redo deletes it again', async ( {
		page,
		pageUtils,
		requestUtils,
	} ) => {
		await paragraphs( page ).last().click();
		await pageUtils.pressKeys( 'access+z' );
		await expect( paragraphs( page ) ).toHaveText( [ 'One' ] );
		await undoDuringSave( page, pageUtils );
		await expect
			.poll( () => saved( requestUtils ), { timeout: 10000 } )
			.toBe( 'E2E Undo: <p>One</p><p>Two</p>' );
		await expect( paragraphs( page ) ).toHaveText( [ 'One', 'Two' ] );

		await pageUtils.pressKeys( 'primaryShift+z' );
		await expect( paragraphs( page ) ).toHaveText( [ 'One' ] );
	} );

	test( 'keeps a title undone', async ( {
		page,
		pageUtils,
		requestUtils,
	} ) => {
		await title( page ).click();
		await page.keyboard.press( 'End' );
		await page.keyboard.type( 's' );
		await undoDuringSave( page, pageUtils );

		await expect( title( page ) ).toHaveText( 'E2E Undo' );
		await expect
			.poll( () => saved( requestUtils ), { timeout: 10000 } )
			.toBe( 'E2E Undo: <p>One</p><p>Two</p>' );
	} );
} );
