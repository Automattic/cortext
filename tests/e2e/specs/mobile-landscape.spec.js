/**
 * A phone on its side is wide enough for the desktop layout, but too short for
 * the sidebar and the details panel to open beside the document.
 */
const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const REST = '/wp/v2/crtxt_documents';

test.use( {
	viewport: { width: 863, height: 360 },
	hasTouch: true,
	isMobile: true,
} );

test.describe( 'Phone on its side', () => {
	let documentId;

	test.beforeAll( async ( { requestUtils } ) => {
		await requestUtils.resetPreferences();
		const created = await requestUtils.rest( {
			method: 'POST',
			path: REST,
			data: { title: 'Trip budget', status: 'private' },
		} );
		documentId = created.id;
	} );

	test.afterAll( async ( { requestUtils } ) => {
		await requestUtils.resetPreferences();
		await requestUtils.rest( {
			method: 'DELETE',
			path: `${ REST }/${ documentId }`,
			params: { force: true },
		} );
	} );

	test( 'gives the document the whole width, before and after turning', async ( {
		admin,
		page,
	} ) => {
		// The canvas has a 1 px border before it.
		const canvasWidth = async () =>
			(
				await page
					.locator( 'iframe[name="editor-canvas"]' )
					.boundingBox()
			)?.width;
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ documentId }`
		);
		await expect( page.locator( '#cortext-sidebar' ) ).toBeHidden();
		await expect.poll( canvasWidth ).toBeGreaterThanOrEqual( 862 );

		await page.getByRole( 'button', { name: 'Open sidebar' } ).tap();
		await expect( page.locator( '#cortext-sidebar' ) ).toBeVisible();
		expect( await canvasWidth() ).toBeGreaterThanOrEqual( 862 );
		await page.touchscreen.tap( 800, 200 );
		await expect( page.locator( '#cortext-sidebar' ) ).toBeHidden();

		await page.setViewportSize( { width: 360, height: 863 } );
		await expect.poll( canvasWidth ).toBeGreaterThanOrEqual( 359 );
		await page.setViewportSize( { width: 863, height: 360 } );
		await expect.poll( canvasWidth ).toBeGreaterThanOrEqual( 862 );
		await expect(
			page.getByRole( 'button', { name: 'Close document details' } )
		).toBeHidden();
	} );
} );
