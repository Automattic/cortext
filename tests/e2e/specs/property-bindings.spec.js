/**
 * E2E coverage for the `cortext/property` block bindings source: a paragraph
 * in a row can be bound to one of its properties from the Attributes panel,
 * right after the row opens, and a block bound in a row template shows each
 * row's own value.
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

	test( 'offers the properties of a template when they load after a block is selected', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		let collection;
		let field;
		let template;

		try {
			collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: { title: `E2E Films ${ suffix }`, status: 'private' },
			} );
			field = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ collection.id }/fields`,
				data: { title: 'Director', type: 'text' },
			} );
			template = (
				await requestUtils.rest( {
					method: 'POST',
					path: '/cortext/v1/templates',
					data: {
						kind: 'row',
						collection_id: collection.id,
						title: `E2E Film template ${ suffix }`,
						content:
							'<!-- wp:paragraph --><p>Directed by</p><!-- /wp:paragraph -->',
					},
				} )
			).template;

			// Hold the properties until the paragraph is selected.
			let release;
			const held = new Promise( ( resolve ) => {
				release = resolve;
			} );
			await page.route( /crtxt_fields/, async ( route ) => {
				await held;
				await route.continue();
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/templates/${ template.id }`
			);
			await page
				.frameLocator( '[name="editor-canvas"]' )
				.getByText( 'Directed by' )
				.click();
			await page.evaluate( () =>
				window.wp.data
					.dispatch( 'core/interface' )
					.enableComplementaryArea(
						'cortext',
						'cortext/block-inspector'
					)
			);
			await expect(
				page.locator( '.block-editor-block-inspector' )
			).toContainText( 'Paragraph' );
			const attributes = page.getByRole( 'button', {
				name: 'Attributes options',
			} );
			await expect( attributes ).toHaveCount( 0 );

			release();
			await expect( attributes ).toBeVisible();
		} finally {
			await page.unrouteAll( { behavior: 'ignoreErrors' } );
			await deleteIfCreated(
				requestUtils,
				template && `/wp/v2/crtxt_templates/${ template.id }`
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

	test( 'binds a block in a template, and each row made from it shows its own value', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		let collection;
		let field;
		let template;
		let rowId;

		try {
			collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: { title: `E2E Shelf ${ suffix }`, status: 'private' },
			} );
			field = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ collection.id }/fields`,
				data: { title: 'Author', type: 'text' },
			} );
			template = (
				await requestUtils.rest( {
					method: 'POST',
					path: '/cortext/v1/templates',
					data: {
						kind: 'row',
						collection_id: collection.id,
						title: `E2E Book template ${ suffix }`,
						content:
							'<!-- wp:paragraph --><p>Written by</p><!-- /wp:paragraph -->',
					},
				} )
			).template;

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/templates/${ template.id }`
			);
			await page.waitForFunction(
				( expectedPostId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === expectedPostId,
				template.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			// The template's only paragraph; its text changes once bound.
			const paragraph = canvas
				.locator( '[data-type="core/paragraph"]' )
				.first();
			await expect( paragraph ).toHaveText( 'Written by' );
			await paragraph.click();
			await page.evaluate( () =>
				window.wp.data
					.dispatch( 'core/interface' )
					.enableComplementaryArea(
						'cortext',
						'cortext/block-inspector'
					)
			);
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

			// The template has no author of its own, so it shows a blank.
			await expect( paragraph ).toHaveText( '[Author]' );
			await expect( async () => {
				const stored = await requestUtils.rest( {
					path: `/wp/v2/crtxt_templates/${ template.id }`,
					params: { context: 'edit' },
				} );
				expect( stored.content.raw ).toContain( 'cortext/property' );
				expect( stored.content.raw ).toContain(
					`"key":"${ field.id }"`
				);
			} ).toPass( { timeout: 10_000 } );

			rowId = (
				await requestUtils.rest( {
					method: 'POST',
					path: `/cortext/v1/templates/${ template.id }/instantiate`,
					data: {
						field_values: {
							[ `field-${ field.id }` ]: 'Ursula K. Le Guin',
						},
					},
				} )
			).document.id;

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ rowId }`
			);
			await page.waitForFunction(
				( expectedPostId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === expectedPostId,
				rowId,
				{ timeout: 15_000 }
			);
			await expect(
				page
					.frameLocator( '[name="editor-canvas"]' )
					.locator( '[data-type="core/paragraph"]' )
					.first()
			).toHaveText( 'Ursula K. Le Guin' );
		} finally {
			await deleteIfCreated(
				requestUtils,
				rowId && `/wp/v2/crtxt_documents/${ rowId }`
			);
			await deleteIfCreated(
				requestUtils,
				template && `/wp/v2/crtxt_templates/${ template.id }`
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
