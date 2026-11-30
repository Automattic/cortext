/**
 * E2E coverage for the `cortext/property` block bindings source: a paragraph
 * in a row can be bound to one of its properties from the Attributes panel,
 * right after the row opens.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

async function deleteIfCreated( requestUtils, path ) {
	if ( ! path ) {
		return;
	}
	try {
		await requestUtils.rest( {
			method: 'DELETE',
			path,
			params: { force: true },
		} );
	} catch {
		// Best-effort cleanup; the record may already be gone.
	}
}

test.describe( 'Property bindings', () => {
	test( 'binds a paragraph to a row property from the Attributes panel', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		let collection;
		let field;
		let row;

		try {
			collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: { title: `E2E Books ${ suffix }`, status: 'private' },
			} );
			field = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ collection.id }/fields`,
				data: { title: 'Author', type: 'text' },
			} );
			row = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'The Dispossessed',
					status: 'private',
					cortext_trait: collection.id,
					meta: { [ `field-${ field.id }` ]: 'Ursula K. Le Guin' },
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ row.id }`
			);
			await page.waitForFunction(
				( expectedPostId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === expectedPostId,
				row.id,
				{ timeout: 15_000 }
			);

			// A new row opens with an empty paragraph; select it.
			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			const paragraph = canvas
				.locator( '[data-type="core/paragraph"]' )
				.last();
			await paragraph.click();

			await page.getByRole( 'tab', { name: 'Block' } ).click();
			await page
				.getByRole( 'button', { name: 'Attributes options' } )
				.click();
			await page
				.getByRole( 'menuitemcheckbox', { name: 'content' } )
				.click();
			await page.keyboard.press( 'Escape' );
			await page
				.locator( '.block-editor-block-inspector' )
				.getByText( 'Not connected' )
				.click();
			await page
				.getByRole( 'menuitem', { name: 'Document property' } )
				.click();
			await page
				.getByRole( 'menuitemcheckbox', { name: /^Author/ } )
				.click();

			await expect( paragraph ).toHaveText( 'Ursula K. Le Guin' );
		} finally {
			await deleteIfCreated(
				requestUtils,
				row && `/wp/v2/crtxt_documents/${ row.id }`
			);
			await deleteIfCreated(
				requestUtils,
				field && `/wp/v2/crtxt_fields/${ field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				collection && `/wp/v2/crtxt_documents/${ collection.id }`
			);
		}
	} );
} );
