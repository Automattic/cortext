/**
 * A document in a peek on a phone: the peek covers the page, and each
 * property's name sits above its value.
 */
const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const REST = '/wp/v2/crtxt_documents';

test.use( { viewport: { width: 390, height: 844 } } );

test.describe( 'Mobile peek', () => {
	const created = [];
	let collection;
	let row;

	const create = async ( requestUtils, path, data ) => {
		const record = await requestUtils.rest( {
			method: 'POST',
			path,
			data,
		} );
		created.push( record.id );
		return record;
	};

	test.beforeAll( async ( { requestUtils } ) => {
		collection = await create( requestUtils, REST, {
			title: 'Trips',
			status: 'private',
		} );
		const field = await requestUtils.rest( {
			method: 'POST',
			path: `/cortext/v1/collections/${ collection.id }/fields`,
			data: { title: 'Destination', type: 'text' },
		} );
		row = await create( requestUtils, REST, {
			title: 'Summer trip',
			status: 'private',
			cortext_trait: collection.id,
			meta: { [ `field-${ field.id }` ]: 'Lisbon' },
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

	for ( const mode of [ 'side', 'center' ] ) {
		test( `a ${ mode } peek covers the page and stacks its properties`, async ( {
			admin,
			page,
		} ) => {
			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ collection.id }&peek=${ mode }:${ row.id }`
			);
			const peek = page.getByRole( 'dialog', { name: 'Detail' } );
			const tools = peek.getByRole( 'toolbar', { name: 'Detail tools' } );
			const property = peek
				.frameLocator( 'iframe[name="editor-canvas"]' )
				.locator( '.cortext-row-detail__property' )
				.filter( { hasText: 'Destination' } );
			await expect( property ).toBeVisible( { timeout: 15_000 } );

			await expect
				.poll( () => peek.boundingBox() )
				.toEqual( { x: 0, y: 0, width: 390, height: 844 } );

			const label = await property
				.locator( '.cortext-row-detail__property-label' )
				.boundingBox();
			const value = await property
				.locator( '.cortext-row-detail__property-value' )
				.boundingBox();
			expect( value.y ).toBeGreaterThanOrEqual( label.y + label.height );
			expect( value.width ).toBeGreaterThan( 250 );

			const canvasOverflow = await property.evaluate(
				( { ownerDocument: { documentElement } } ) =>
					documentElement.scrollWidth - documentElement.clientWidth
			);
			expect( canvasOverflow ).toBe( 0 );

			// Only full screen looks different from here.
			await expect(
				tools.getByRole( 'button', { name: 'Full screen' } )
			).toBeVisible();
			await expect(
				tools.getByRole( 'button', { name: /peek|^Pin$/ } )
			).toHaveCount( 0 );

			// The sidebar would open over the peek.
			await tools.getByRole( 'button', { name: 'Close' } ).focus();
			await page.keyboard.press( 'Control+\\' );
			await expect( page.locator( '#cortext-sidebar' ) ).toBeHidden();

			await tools.getByRole( 'button', { name: 'Close' } ).click();
			await expect( peek ).toBeHidden();
		} );
	}

	test( 'keeps names beside values when there is room', async ( {
		admin,
		page,
	} ) => {
		await page.setViewportSize( { width: 700, height: 844 } );
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ collection.id }&peek=side:${ row.id }`
		);
		const property = page
			.getByRole( 'dialog', { name: 'Detail' } )
			.frameLocator( 'iframe[name="editor-canvas"]' )
			.locator( '.cortext-row-detail__property' )
			.filter( { hasText: 'Destination' } );
		await expect( property ).toBeVisible( { timeout: 15_000 } );

		const label = await property
			.locator( '.cortext-row-detail__property-label' )
			.boundingBox();
		const value = await property
			.locator( '.cortext-row-detail__property-value' )
			.boundingBox();
		expect( value.y ).toBeLessThan( label.y + label.height );
		expect( value.x ).toBeGreaterThanOrEqual( label.x + label.width );
	} );
} );
