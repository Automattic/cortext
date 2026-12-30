/**
 * A collection on a phone: Open is in reach on every row without scrolling
 * sideways, and the view's controls fit the screen.
 */
const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const REST = '/wp/v2/crtxt_documents';
const WIDTH = 320;
const TITLE = 'A summer trip with a name longer than the screen is wide';

// Touch, since a pointer that can hover only sees Open on the row it's over.
test.use( {
	viewport: { width: WIDTH, height: 844 },
	hasTouch: true,
	isMobile: true,
} );

test.describe( 'Mobile collections', () => {
	const created = [];
	let collection;

	test.beforeAll( async ( { requestUtils } ) => {
		const create = async ( data ) => {
			const record = await requestUtils.rest( {
				method: 'POST',
				path: REST,
				data: { status: 'private', ...data },
			} );
			created.push( record.id );
			return record;
		};
		collection = await create( { title: 'Trips' } );
		await requestUtils.rest( {
			method: 'POST',
			path: `/cortext/v1/collections/${ collection.id }/fields`,
			data: { title: 'Destination', type: 'text' },
		} );
		await create( { title: TITLE, cortext_trait: collection.id } );
	} );

	test.afterAll( async ( { requestUtils } ) => {
		// Opening a document on a narrow screen saves the details panel as
		// closed, and other specs expect it open.
		await requestUtils.resetPreferences();
		for ( const id of created.reverse() ) {
			await requestUtils.rest( {
				method: 'DELETE',
				path: `${ REST }/${ id }`,
				params: { force: true },
			} );
		}
	} );

	test( 'opens a row from the visible end of its title, and fits the controls', async ( {
		admin,
		page,
	} ) => {
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ collection.id }`
		);
		const canvas = page.frameLocator( 'iframe[name="editor-canvas"]' );
		const row = canvas
			.locator( '.dataviews-view-table tbody tr' )
			.filter( { hasText: TITLE } );
		const open = row.getByRole( 'button', { name: 'Open', exact: true } );
		await expect( open ).toBeVisible( { timeout: 15_000 } );

		const openBox = await open.boundingBox();
		const actionsBox = await row
			.locator( '.dataviews-view-table__actions-column' )
			.boundingBox();
		expect( openBox.x + openBox.width ).toBeLessThanOrEqual( actionsBox.x );

		const controls = canvas
			.locator( '.dataviews__view-actions' )
			.getByRole( 'button' );
		for ( const control of await controls.all() ) {
			const box = await control.boundingBox();
			expect( box.x ).toBeGreaterThanOrEqual( 0 );
			expect( box.x + box.width ).toBeLessThanOrEqual( WIDTH );
		}

		await open.tap();
		await expect(
			page.getByRole( 'dialog', { name: 'Detail' } )
		).toBeVisible();
	} );

	test( 'adds views without making the page wider than the screen', async ( {
		admin,
		page,
	} ) => {
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ collection.id }`
		);
		const canvas = page.frameLocator( 'iframe[name="editor-canvas"]' );
		const newView = canvas.getByRole( 'button', { name: 'New view' } );

		for ( const name of [ 'Next summer', 'Next winter' ] ) {
			await newView.tap( { timeout: 15_000 } );
			await page.getByRole( 'textbox', { name: 'Name' } ).fill( name );
			await page
				.locator( '.cortext-collection-view-new' )
				.getByRole( 'button', { name: 'Table', exact: true } )
				.tap();
			await expect( canvas.getByRole( 'tab', { name } ) ).toBeVisible();
		}

		const overflow = await newView.evaluate(
			( { ownerDocument: { documentElement } } ) =>
				documentElement.scrollWidth - documentElement.clientWidth
		);
		expect( overflow ).toBe( 0 );
	} );
} );
