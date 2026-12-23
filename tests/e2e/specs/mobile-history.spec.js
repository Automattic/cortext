/**
 * History on a phone: the list of versions covers the document, so picking one
 * closes it to show that version.
 */
const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const REST = '/wp/v2/crtxt_documents';

test.use( {
	viewport: { width: 390, height: 844 },
	hasTouch: true,
	isMobile: true,
} );

test.describe( 'Mobile history', () => {
	let documentId;

	test.beforeAll( async ( { requestUtils } ) => {
		const created = await requestUtils.rest( {
			method: 'POST',
			path: REST,
			data: {
				title: 'Trip plan',
				status: 'private',
				content:
					'<!-- wp:cortext/document-icon /--><!-- wp:post-title /--><!-- wp:paragraph --><p>Go to Lisbon</p><!-- /wp:paragraph -->',
				meta: {
					cortext_document_icon: JSON.stringify( {
						type: 'emoji',
						value: '🧳',
					} ),
				},
			},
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

	test( 'shows the version you pick, and the list again', async ( {
		admin,
		page,
	} ) => {
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ documentId }`
		);
		const canvas = page.frameLocator( 'iframe[name="editor-canvas"]' );
		const list = page.locator( '.cortext-revision-history' );
		const versions = list.locator( '.cortext-revision-history__button' );
		const history = page.getByRole( 'button', {
			name: 'History',
			exact: true,
		} );

		await expect( canvas.getByText( 'Go to Lisbon' ) ).toBeVisible();
		await history.click();
		await versions.last().click();
		await expect( list ).toBeHidden();
		await expect( canvas.getByText( 'Go to Lisbon' ) ).toBeVisible();
		await expect(
			page.getByRole( 'button', { name: 'Restore' } )
		).toBeInViewport( { ratio: 1 } );

		await history.click();
		await expect( versions.last() ).toHaveAttribute(
			'aria-current',
			'true'
		);
		await versions.last().click();
		await expect( list ).toBeHidden();

		await page.getByRole( 'button', { name: 'Exit' } ).click();
		await expect(
			page.getByRole( 'button', { name: 'Restore' } )
		).toBeHidden();
	} );

	test( 'has versions a finger can hit and an icon that fits the page', async ( {
		admin,
		page,
	} ) => {
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ documentId }`
		);
		// Its box is what History outlines when the icon changed.
		const icon = page
			.frameLocator( 'iframe[name="editor-canvas"]' )
			.locator( '.cortext-document-icon-block' );
		await expect( icon ).toBeVisible();
		const { x, width } = await icon.boundingBox();
		expect( x + width ).toBeLessThanOrEqual( 390 );

		await page
			.getByRole( 'button', { name: 'History', exact: true } )
			.click();
		const version = page
			.locator( '.cortext-revision-history__button' )
			.first();
		await expect( version ).toBeVisible();
		expect( ( await version.boundingBox() ).height ).toBeGreaterThanOrEqual(
			44
		);
	} );
} );
