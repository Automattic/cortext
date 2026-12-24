/**
 * Fields on a phone: Safari zooms into any with text under 16 px when it
 * takes focus, and stays zoomed in.
 */
const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const REST = '/wp/v2/crtxt_documents';

test.use( {
	viewport: { width: 390, height: 844 },
	hasTouch: true,
	isMobile: true,
} );

test.describe( 'Mobile fields', () => {
	const created = [];
	let collection;
	let row;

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
		row = await create( {
			title: 'Summer trip',
			cortext_trait: collection.id,
		} );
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

	test( 'are large enough to focus without a zoom', async ( {
		admin,
		page,
	} ) => {
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ collection.id }`
		);
		const canvas = page
			.frameLocator( 'iframe[name="editor-canvas"]' )
			.first();
		await canvas
			.locator( '.cortext-title-cell .cortext-editable-cell__shell' )
			.tap( { timeout: 15_000 } );
		await expect( canvas.locator( '.cortext-title-cell input' ) ).toHaveCSS(
			'font-size',
			'16px'
		);

		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ collection.id }&peek=side:${ row.id }`
		);
		await expect(
			page
				.getByRole( 'dialog', { name: 'Detail' } )
				.frameLocator( 'iframe[name="editor-canvas"]' )
				.locator( '.cortext-row-detail__property' )
				.filter( { hasText: 'Destination' } )
				.locator( 'input, textarea' )
				.first()
		).toHaveCSS( 'font-size', '16px', { timeout: 15_000 } );
	} );

	test( 'keep their size in a side peek on a wide touch screen', async ( {
		admin,
		page,
	} ) => {
		await page.setViewportSize( { width: 1200, height: 800 } );
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ collection.id }&peek=side:${ row.id }`
		);
		const properties = page
			.getByRole( 'dialog', { name: 'Detail' } )
			.frameLocator( 'iframe[name="editor-canvas"]' )
			.locator( '.cortext-row-detail__properties' );
		await expect( properties ).toBeVisible( { timeout: 15_000 } );
		await expect( properties ).not.toHaveCSS( 'font-size', '16px' );
	} );
} );
