/**
 * Editing a document on a phone: the selected block's tools sit in a bar over
 * the canvas, and the panels take the whole width.
 */
const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const REST = '/wp/v2/crtxt_documents';

test.use( { viewport: { width: 390, height: 844 } } );

test.describe( 'Mobile editor', () => {
	let documentId;

	test.afterAll( async ( { requestUtils } ) => {
		// Opening a document on a narrow screen saves the details panel as
		// closed, and other specs expect it open.
		await requestUtils.resetPreferences();
	} );

	test.beforeEach( async ( { admin, requestUtils } ) => {
		const created = await requestUtils.rest( {
			method: 'POST',
			path: REST,
			data: {
				title: 'Trip budget',
				status: 'private',
				content:
					'<!-- wp:paragraph --><p>Train tickets</p><!-- /wp:paragraph -->',
			},
		} );
		documentId = created.id;
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ documentId }`
		);
	} );

	test.afterEach( async ( { requestUtils } ) => {
		await requestUtils.rest( {
			method: 'DELETE',
			path: `${ REST }/${ documentId }`,
			params: { force: true },
		} );
	} );

	test( 'formats the selected text from the bar over the canvas', async ( {
		page,
	} ) => {
		const paragraph = page
			.frameLocator( 'iframe[name="editor-canvas"]' )
			.getByText( 'Train tickets' );
		const tools = page.getByRole( 'toolbar', { name: 'Block tools' } );

		await expect( paragraph ).toBeVisible();
		await expect(
			tools.getByRole( 'button', { name: 'Bold' } )
		).toBeHidden();

		// The bar already has its place, so the text doesn't move between
		// the two clicks.
		await paragraph.dblclick();
		await tools.getByRole( 'button', { name: 'Bold' } ).click();
		await expect( paragraph.locator( 'strong' ) ).toHaveCount( 1 );
	} );

	test( 'keeps the first block under the title', async ( { page } ) => {
		await page
			.frameLocator( 'iframe[name="editor-canvas"]' )
			.getByText( 'Train tickets' )
			.click();
		await expect(
			page
				.getByRole( 'toolbar', { name: 'Block tools' } )
				.getByRole( 'button', { name: 'Move up' } )
		).toBeDisabled();
	} );

	test( 'keeps the top bar in place after adding a block', async ( {
		page,
	} ) => {
		const topBar = page.locator( '.cortext-topbar' );

		await page.getByRole( 'button', { name: 'Add block' } ).click();
		const library = page.getByRole( 'region', { name: 'Block Library' } );
		await expect
			.poll( async () => ( await library.boundingBox() ).width )
			.toBe( 390 );

		await library
			.getByRole( 'option', { name: 'Quote', exact: true } )
			.click();
		await expect( library ).toBeHidden();
		await expect(
			page.getByRole( 'toolbar', { name: 'Block tools' } )
		).toBeVisible();
		expect( ( await topBar.boundingBox() ).y ).toBe( 0 );
	} );

	test( 'keeps the mention menu inside the screen', async ( { page } ) => {
		await page
			.frameLocator( 'iframe[name="editor-canvas"]' )
			.getByText( 'Train tickets' )
			.click();
		await page.keyboard.press( 'End' );
		const menu = page.locator(
			'.components-autocomplete__popover .components-popover__content'
		);
		// Neither place leaves room for the menu to the right of the caret or to
		// its left.
		for ( const text of [ ' ', ' and a few more ' ] ) {
			await page.keyboard.type( `${ text }@Trip` );
			await expect(
				page.getByRole( 'option', { name: /Trip budget/ } ).first()
			).toBeVisible();
			await expect
				.poll( () =>
					menu.evaluate( ( node ) => {
						const { left, right } = node.getBoundingClientRect();
						return left >= 0 && right <= 390;
					} )
				)
				.toBe( true );
			await page.keyboard.press( 'Escape' );
		}
	} );
} );
