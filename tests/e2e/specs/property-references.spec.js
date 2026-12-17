/**
 * E2E coverage for property references: typing `@` in a row offers its
 * properties, and a picked property shows the current value in the text.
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

// Popovers render inside the editor iframe or in the admin page around it,
// depending on where WordPress mounts the popover slot. Wait for the element
// in whichever one shows it.
async function inEditor( page, canvas, getLocator ) {
	let found;
	await expect( async () => {
		for ( const root of [ canvas, page ] ) {
			const candidate = getLocator( root );
			if ( await candidate.count() ) {
				found = candidate;
				return;
			}
		}
		throw new Error( 'Not rendered yet.' );
	} ).toPass( { timeout: 10_000 } );
	return found;
}

test.describe( 'Property references', () => {
	test( 'shows a picked property in the text and follows its value', async ( {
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

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			// A new row opens with an empty paragraph to type in.
			await canvas
				.locator( '[data-type="core/paragraph"]' )
				.last()
				.click();
			await page.keyboard.type( 'Written by @Aut' );

			const option = await inEditor( page, canvas, ( root ) =>
				root.getByRole( 'option', { name: /^Property: Author/ } )
			);
			// Properties come first, so the property is already selected.
			await expect( option ).toHaveAttribute( 'aria-selected', 'true' );
			await page.keyboard.press( 'Enter' );

			const reference = canvas.locator( '.cortext-property' );
			await expect( reference ).toHaveText( 'Ursula K. Le Guin' );

			// Removing the space after the reference and typing on still
			// works: the caret must not stay inside the reference.
			await page.keyboard.press( 'Backspace' );
			await page.keyboard.type( '. Then' );
			await expect(
				canvas.locator( '[data-type="core/paragraph"]' ).last()
			).toContainText( 'Ursula K. Le Guin. Then' );

			await page.evaluate(
				( { rowId, key } ) =>
					window.wp.data
						.dispatch( 'core' )
						.editEntityRecord(
							'postType',
							'crtxt_document',
							rowId,
							{
								meta: { [ key ]: 'Le Guin' },
							}
						),
				{ rowId: row.id, key: `field-${ field.id }` }
			);
			await expect( reference ).toHaveText( 'Le Guin' );

			// An empty property keeps its name in the text as a placeholder.
			await page.evaluate(
				( { rowId, key } ) =>
					window.wp.data
						.dispatch( 'core' )
						.editEntityRecord(
							'postType',
							'crtxt_document',
							rowId,
							{
								meta: { [ key ]: '' },
							}
						),
				{ rowId: row.id, key: `field-${ field.id }` }
			);
			await expect( reference ).toHaveText( 'Author' );
			await expect( reference ).toHaveAttribute(
				'data-crtxt-empty',
				'true'
			);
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

	test( "fills a template's references in the rows made from it", async ( {
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		const templateTitle = `E2E Book template ${ suffix }`;
		let collection;
		let field;
		let template;
		let rowId;

		try {
			collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: { title: `E2E Shelf ${ suffix }`, status: 'publish' },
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
						title: templateTitle,
						content:
							'<!-- wp:paragraph --><p>Written by </p><!-- /wp:paragraph -->',
					},
				} )
			).template;

			// In the template, `@` offers the collection's properties and
			// inserts each one as a placeholder with its name.
			await page.goto(
				`/wp-admin/admin.php?page=cortext&p=${ encodeURIComponent(
					`/${ collection.slug }-${ collection.id }`
				) }`
			);
			const canvas = page.frameLocator( 'iframe[name="editor-canvas"]' );
			await canvas
				.locator( '.cortext-data-view__toolbar-new-controls' )
				.getByRole( 'button', {
					name: 'Choose how to create a document',
				} )
				.click();
			await page
				.getByRole( 'menuitem', { name: 'Manage templates…' } )
				.click();
			await page
				.locator( '.cortext-templates-manager' )
				.getByRole( 'button', { name: templateTitle, exact: true } )
				.click();
			// A collection's template opens in the peek.
			const peek = page.locator( '.cortext-row-detail' );
			await expect(
				peek.locator( '.cortext-template-bar' )
			).toBeVisible();
			const editorCanvas = peek.frameLocator( 'iframe' ).first();
			const paragraph = editorCanvas
				.locator( '[data-type="core/paragraph"]' )
				.first();
			await paragraph.click();
			await page.keyboard.press( 'End' );
			await page.keyboard.type( '@Aut' );
			const option = await inEditor( page, editorCanvas, ( root ) =>
				root.getByRole( 'option', { name: /^Property: Author/ } )
			);
			await expect( option ).toHaveAttribute( 'aria-selected', 'true' );
			await page.keyboard.press( 'Enter' );
			const placeholder = editorCanvas.locator( '.cortext-property' );
			await expect( placeholder ).toHaveText( 'Author' );
			await expect( placeholder ).toHaveAttribute(
				'data-crtxt-empty',
				'true'
			);
			await expect( async () => {
				const stored = await requestUtils.rest( {
					path: `/wp/v2/crtxt_templates/${ template.id }`,
					params: { context: 'edit' },
				} );
				expect( stored.content.raw ).toContain(
					`data-crtxt-property="${ field.id }"`
				);
			} ).toPass( { timeout: 10_000 } );

			// A row made from it gets its own value in the saved text.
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
			const row = await requestUtils.rest( {
				method: 'POST',
				path: `/wp/v2/crtxt_documents/${ rowId }`,
				data: { status: 'publish' },
			} );
			const saved = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ rowId }`,
				params: { context: 'edit' },
			} );
			expect( saved.content.raw ).toContain(
				'>Ursula K. Le Guin</span>'
			);
			expect( saved.content.raw ).not.toContain( 'data-crtxt-empty' );

			await page.goto( `/wp-admin/admin.php?page=cortext&p=/${ rowId }` );
			await expect(
				page
					.frameLocator( '[name="editor-canvas"]' )
					.locator( '.cortext-property' )
			).toHaveText( 'Ursula K. Le Guin' );

			// The reference in the text, not the same value in the
			// properties above it.
			await page.goto( row.link );
			await expect(
				page.locator( '.cortext-property[data-crtxt-property]' )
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
