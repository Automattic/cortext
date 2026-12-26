/**
 * The sidebar on a phone: a drawer over the document, opened from the top bar.
 */
const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const POST_TYPE = 'crtxt_document';
const REST = '/wp/v2/crtxt_documents';

test.use( { viewport: { width: 390, height: 844 } } );

test.describe( 'Mobile navigation', () => {
	const documents = [];

	test.beforeAll( async ( { requestUtils } ) => {
		await requestUtils.activatePlugin( 'cortext' );
		for ( const title of [ 'Packing list', 'Trip budget' ] ) {
			documents.push(
				await requestUtils.rest( {
					method: 'POST',
					path: REST,
					data: { title, status: 'private', type: POST_TYPE },
				} )
			);
		}
	} );

	test.afterAll( async ( { requestUtils } ) => {
		// Opening a document on a narrow screen saves the details panel as
		// closed, and other specs expect it open.
		await requestUtils.resetPreferences();
		for ( const { id } of documents ) {
			await requestUtils.rest( {
				method: 'DELETE',
				path: `${ REST }/${ id }`,
				params: { force: true },
			} );
		}
	} );

	test.beforeEach( async ( { admin } ) => {
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ documents[ 0 ].id }`
		);
	} );

	test( 'gives the document the whole width and opens over it', async ( {
		page,
	} ) => {
		const sidebar = page.locator( '#cortext-sidebar' );
		const main = page.locator( '.cortext-shell__canvas' );
		const opener = page.getByRole( 'button', { name: 'Open sidebar' } );

		await expect( opener ).toBeVisible();
		await expect( sidebar ).toBeHidden();
		expect( ( await main.boundingBox() ).width ).toBe( 390 );

		await opener.click();
		await expect( sidebar ).toBeVisible();
		await expect(
			page.getByRole( 'button', { name: 'Close sidebar' } )
		).toBeFocused();
		expect( ( await main.boundingBox() ).width ).toBe( 390 );

		await page.keyboard.press( 'Escape' );
		await expect( sidebar ).toBeHidden();
		await expect( opener ).toBeFocused();

		await opener.click();
		await expect( sidebar ).toBeVisible();
		await page.mouse.click( 375, 500 );
		await expect( sidebar ).toBeHidden();
	} );

	test( 'closes on the document you pick, the current one included', async ( {
		page,
	} ) => {
		const sidebar = page.locator( '#cortext-sidebar' );
		const opener = page.getByRole( 'button', { name: 'Open sidebar' } );
		const row = ( title ) =>
			sidebar
				.locator( '.cortext-sidebar__node' )
				.getByRole( 'button', { name: title, exact: true } );

		await opener.click();
		await row( 'Trip budget' ).click();
		await expect( sidebar ).toBeHidden();
		await expect( page.locator( '.cortext-breadcrumbs' ) ).toContainText(
			'Trip budget'
		);

		await opener.click();
		await row( 'Trip budget' ).click();
		await expect( sidebar ).toBeHidden();
	} );

	test( "adds inside a document only from the document's menu", async ( {
		page,
	} ) => {
		await page.getByRole( 'button', { name: 'Open sidebar' } ).click();
		const row = page.locator(
			`#cortext-sidebar [data-cortext-document-id="${ documents[ 1 ].id }"]`
		);
		const actions = row.getByRole( 'button', { name: /^Actions for/ } );
		await expect( actions ).toBeVisible();
		await expect(
			row.getByRole( 'button', { name: /^New document inside/ } )
		).toBeHidden();
		expect( ( await actions.boundingBox() ).width ).toBe( 44 );

		await actions.click();
		await expect(
			page.getByRole( 'menuitem', { name: 'Add blank document' } )
		).toBeVisible();
	} );

	test( 'stays open for the lists that live in the sidebar', async ( {
		page,
	} ) => {
		const sidebar = page.locator( '#cortext-sidebar' );

		await page.getByRole( 'button', { name: 'Open sidebar' } ).click();
		await sidebar
			.getByRole( 'button', { name: 'Settings', exact: true } )
			.click();
		await expect( page ).toHaveURL( /p=(\/|%2F)settings/ );
		await expect( sidebar ).toBeVisible();

		// Back shows the main sidebar again.
		await sidebar.getByRole( 'button', { name: 'Back' } ).click();
		await expect( page ).not.toHaveURL( /settings/ );
		await expect( sidebar ).toBeVisible();

		await sidebar
			.getByRole( 'button', { name: 'Settings', exact: true } )
			.click();
		await sidebar.getByRole( 'button', { name: 'Experiments' } ).click();
		await expect( sidebar ).toBeHidden();
	} );

	test( 'goes back to the sidebar after loading Settings', async ( {
		admin,
		page,
	} ) => {
		const sidebar = page.locator( '#cortext-sidebar' );

		await admin.visitAdminPage(
			'admin.php',
			'page=cortext&p=/settings/experiments'
		);
		await page.getByRole( 'button', { name: 'Open sidebar' } ).click();
		await sidebar.getByRole( 'button', { name: 'Back' } ).click();
		// With nowhere to go back to, it opens the home.
		await expect( page ).toHaveURL( /p=(\/|%2F)[^&]*\d/ );
		await expect( sidebar ).toBeVisible();
	} );

	test( 'stays open in Trash until you pick an item', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const title = 'Old itinerary';
		const { id } = await requestUtils.rest( {
			method: 'POST',
			path: REST,
			data: { title, status: 'private' },
		} );
		documents.push( { id } );
		await requestUtils.rest( {
			method: 'DELETE',
			path: `${ REST }/${ id }`,
		} );
		// The page loaded Trash before this was in it.
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ documents[ 0 ].id }`
		);
		const sidebar = page.locator( '#cortext-sidebar' );

		await page.getByRole( 'button', { name: 'Open sidebar' } ).click();
		// The button's name ends with how many items there are.
		await sidebar.getByRole( 'button', { name: /^Trash/ } ).click();
		// Trash selects an item on its own, which changes the address.
		await expect( page ).toHaveURL( /trash(\/|%2F)\d+/ );
		await expect( sidebar ).toBeVisible();

		await sidebar.getByRole( 'option', { name: title } ).click();
		await expect( sidebar ).toBeHidden();
	} );

	test( 'moves focus into a document opened from the keyboard', async ( {
		page,
	} ) => {
		const sidebar = page.locator( '#cortext-sidebar' );

		await page.getByRole( 'button', { name: 'Open sidebar' } ).click();
		await sidebar
			.locator( '.cortext-sidebar__node' )
			.getByRole( 'button', { name: 'Trip budget', exact: true } )
			.press( 'Enter' );
		await expect( sidebar ).toBeHidden();
		await expect(
			page.locator( 'iframe[name="editor-canvas"]' )
		).toBeFocused();
	} );
} );
