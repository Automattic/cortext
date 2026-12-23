/**
 * Android's Back gesture on a phone: it closes what covers the page before it
 * leaves the document.
 */
const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const REST = '/wp/v2/crtxt_documents';

test.use( { viewport: { width: 390, height: 844 } } );

test.describe( 'Mobile Back gesture', () => {
	let documentId;

	test.beforeAll( async ( { requestUtils } ) => {
		const created = await requestUtils.rest( {
			method: 'POST',
			path: REST,
			data: { title: 'Trip budget', status: 'private' },
		} );
		documentId = created.id;
	} );

	test.afterAll( async ( { requestUtils } ) => {
		await requestUtils.rest( {
			method: 'DELETE',
			path: `${ REST }/${ documentId }`,
			params: { force: true },
		} );
	} );

	test( 'closes the sidebar and the panels over the document', async ( {
		admin,
		page,
	} ) => {
		// Playwright has no Back gesture. The browser hands it to the newest
		// close watcher, and goes back when there is none.
		await page.addInitScript( () => {
			const watchers = new Set();
			window.CloseWatcher = class extends window.CloseWatcher {
				constructor() {
					super();
					watchers.add( this );
					this.addEventListener( 'close', () =>
						watchers.delete( this )
					);
				}
				destroy() {
					watchers.delete( this );
					super.destroy();
				}
			};
			window.pressBack = () => {
				const newest = [ ...watchers ].pop();
				if ( newest ) {
					newest.requestClose();
				} else {
					window.history.back();
				}
			};
		} );
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ documentId }`
		);
		const name = page.locator( '.cortext-breadcrumbs' );
		await expect( name ).toContainText( 'Trip budget' );
		const pressBack = () => page.evaluate( () => window.pressBack() );
		const url = page.url();

		for ( const [ opener, panel ] of [
			[ 'Open sidebar', page.locator( '#cortext-sidebar' ) ],
			[
				'Add block',
				page.getByRole( 'region', { name: 'Block Library' } ),
			],
			[
				'Document details',
				page.getByRole( 'button', { name: 'Close document details' } ),
			],
			[ 'Open sidebar', page.locator( '#cortext-sidebar' ) ],
		] ) {
			await page
				.getByRole( 'button', { name: opener, exact: true } )
				.click();
			await expect( panel ).toBeVisible();
			await pressBack();
			await expect( panel ).toBeHidden();
			expect( page.url() ).toBe( url );
		}

		// From a version it goes to the list of versions, and from there to the
		// document.
		const list = page.locator( '.cortext-revision-history' );
		const restore = page.getByRole( 'button', {
			name: 'Restore',
			exact: true,
		} );
		await page
			.getByRole( 'button', { name: 'History', exact: true } )
			.click();
		await list.locator( '.cortext-revision-history__button' ).click();
		await page
			.getByRole( 'button', { name: 'History, hide the list' } )
			.click();
		await expect( list ).toBeHidden();
		await pressBack();
		await expect( list ).toBeVisible();
		await expect( restore ).toBeVisible();
		await pressBack();
		await expect( restore ).toBeHidden();
		await expect( list ).toBeHidden();
		expect( page.url() ).toBe( url );
	} );
} );
