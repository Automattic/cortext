const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

async function createFixture( requestUtils ) {
	const suffix = Date.now().toString( 36 ).slice( -4 );
	const collection = await requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: { title: `E2E Property order ${ suffix }`, status: 'private' },
	} );
	const fieldIds = [];
	for ( const title of [ 'First', 'Second', 'Third' ] ) {
		const field = await requestUtils.rest( {
			method: 'POST',
			path: `/cortext/v1/collections/${ collection.id }/fields`,
			data: { title, type: 'text' },
		} );
		fieldIds.push( field.id );
	}
	const row = await requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: {
			title: 'Property order row',
			status: 'private',
			cortext_trait: collection.id,
		},
	} );
	return { collection, fieldIds, row };
}

async function deleteFixture( requestUtils, fixture ) {
	for ( const id of fixture.fieldIds ?? [] ) {
		await requestUtils
			.rest( {
				method: 'DELETE',
				path: `/wp/v2/crtxt_fields/${ id }`,
				params: { force: true },
			} )
			.catch( () => null );
	}
	for ( const doc of [ fixture.row, fixture.collection ] ) {
		if ( doc ) {
			await requestUtils
				.rest( {
					method: 'DELETE',
					path: `/wp/v2/crtxt_documents/${ doc.id }`,
					params: { force: true },
				} )
				.catch( () => null );
		}
	}
}

async function visitRow( admin, page, row ) {
	await admin.visitAdminPage(
		'admin.php',
		`page=cortext&p=/${ row.slug }-${ row.id }`
	);
	const canvas = page.frameLocator( '[name="editor-canvas"]' );
	await expect(
		canvas.getByRole( 'button', { name: 'Reorder property' } )
	).toHaveCount( 3 );
	return canvas;
}

function propertyOrder( canvas ) {
	return canvas
		.locator( '.cortext-row-detail__property-label-text' )
		.allTextContents();
}

test.describe( 'Row property order', () => {
	let fixture = {};

	test.afterEach( async ( { requestUtils } ) => {
		await deleteFixture( requestUtils, fixture );
		fixture = {};
	} );

	test( 'moves a property by dragging its handle', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		fixture = await createFixture( requestUtils );
		const canvas = await visitRow( admin, page, fixture.row );
		const handles = canvas.getByRole( 'button', {
			name: 'Reorder property',
		} );
		const from = await handles.nth( 2 ).boundingBox();
		const to = await handles.nth( 0 ).boundingBox();

		await page.mouse.move(
			from.x + from.width / 2,
			from.y + from.height / 2
		);
		await page.mouse.down();
		await page.mouse.move( from.x + 6, from.y + 6, { steps: 4 } );
		await page.mouse.move( to.x + to.width / 2, to.y, { steps: 12 } );
		// The property's place shows the drop outline while it's dragged.
		const place = canvas.locator(
			'.cortext-row-detail__property.cortext-drop-placeholder'
		);
		await expect( place ).toHaveCount( 1 );
		// Its outline shows at full strength, as a table row's does.
		await expect( place ).toHaveCSS( 'opacity', '1' );
		await page.mouse.up();

		await expect
			.poll( () => propertyOrder( canvas ) )
			.toEqual( [ 'Third', 'First', 'Second' ] );
		await page.reload();
		await visitRow( admin, page, fixture.row );
		await expect
			.poll( () => propertyOrder( canvas ) )
			.toEqual( [ 'Third', 'First', 'Second' ] );
	} );

	test( 'outlines the hidden zone a property is dropped on', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		fixture = await createFixture( requestUtils );
		const canvas = await visitRow( admin, page, fixture.row );
		await page
			.getByRole( 'button', { name: 'Customize', exact: true } )
			.click();
		const zone = canvas.locator(
			'.cortext-row-detail__property-hidden-dropzone'
		);
		await expect( zone ).toBeVisible();

		const handle = await canvas
			.getByRole( 'button', { name: 'Reorder property' } )
			.nth( 2 )
			.boundingBox();
		const target = await zone.boundingBox();
		await page.mouse.move(
			handle.x + handle.width / 2,
			handle.y + handle.height / 2
		);
		await page.mouse.down();
		await page.mouse.move( handle.x + 6, handle.y + 6, { steps: 4 } );
		await page.mouse.move(
			target.x + target.width / 2,
			target.y + target.height / 2,
			{ steps: 12 }
		);

		// While the property is over it, the zone is where it lands, so it
		// takes the accent drop outline.
		await expect( zone ).toHaveClass( /is-over/ );
		const outline = await zone.evaluate( ( el ) => {
			const style = window.getComputedStyle( el, '::before' );
			return { style: style.borderTopStyle, color: style.borderTopColor };
		} );
		expect( outline.style ).toBe( 'dashed' );
		expect( outline.color ).not.toMatch( /rgba\(0, 0, 0, 0\)/ );
		await page.mouse.up();

		await expect(
			canvas.locator( '.cortext-row-detail__property.is-hidden' )
		).toHaveText( /Third/ );
	} );

	test( 'moves a property with the keyboard', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		fixture = await createFixture( requestUtils );
		const canvas = await visitRow( admin, page, fixture.row );

		// The keyboard sensor listens from the next tick, so each key waits.
		await canvas
			.getByRole( 'button', { name: 'Reorder property' } )
			.nth( 2 )
			.focus();
		await page.keyboard.press( 'Space' );
		await page.waitForTimeout( 300 );
		await page.keyboard.press( 'ArrowUp' );
		await page.waitForTimeout( 300 );
		await page.keyboard.press( 'ArrowUp' );
		await page.waitForTimeout( 300 );
		await page.keyboard.press( 'Space' );

		await expect
			.poll( () => propertyOrder( canvas ) )
			.toEqual( [ 'Third', 'First', 'Second' ] );
	} );
} );
