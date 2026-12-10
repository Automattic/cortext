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
		// Cleanup is idempotent; the record may already be gone.
	}
}

test.describe( 'Templates', () => {
	test( 'instantiates page and row templates as snapshots', async ( {
		requestUtils,
	} ) => {
		const fixture = {};
		const suffix = Date.now().toString( 36 ).slice( -4 );

		try {
			const pageTemplateResponse = await requestUtils.rest( {
				method: 'POST',
				path: '/cortext/v1/templates',
				data: {
					kind: 'page',
					title: `E2E Page Template Source ${ suffix }`,
					content:
						'<!-- wp:paragraph --><p>Original page body</p><!-- /wp:paragraph -->',
				},
			} );
			fixture.pageTemplateId = pageTemplateResponse.template.id;

			const pageResponse = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/templates/${ fixture.pageTemplateId }/instantiate`,
			} );
			fixture.pageId = pageResponse.document.id;

			await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/templates/${ fixture.pageTemplateId }`,
				data: {
					content:
						'<!-- wp:paragraph --><p>Mutated page body</p><!-- /wp:paragraph -->',
				},
			} );

			const page = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ fixture.pageId }`,
				params: { context: 'edit' },
			} );
			expect( page.content.raw ).toContain( 'Original page body' );
			expect( page.content.raw ).not.toContain( 'Mutated page body' );

			const collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `E2E Template Rows ${ suffix }`,
					status: 'private',
				},
			} );
			fixture.collectionId = collection.id;

			const field = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ fixture.collectionId }/fields`,
				data: {
					title: `Status ${ suffix }`,
					type: 'text',
				},
			} );
			fixture.fieldId = field.id;

			const rowTemplateResponse = await requestUtils.rest( {
				method: 'POST',
				path: '/cortext/v1/templates',
				data: {
					kind: 'row',
					collection_id: fixture.collectionId,
					title: `E2E Row Template Source ${ suffix }`,
					content:
						'<!-- wp:paragraph --><p>Original row body</p><!-- /wp:paragraph -->',
					field_values: {
						[ `field-${ fixture.fieldId }` ]: 'template default',
					},
				},
			} );
			fixture.rowTemplateId = rowTemplateResponse.template.id;

			const rowResponse = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/templates/${ fixture.rowTemplateId }/instantiate`,
				data: {
					field_values: {
						[ `field-${ fixture.fieldId }` ]: 'filter prefill',
					},
				},
			} );
			fixture.rowId = rowResponse.document.id;

			await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/templates/${ fixture.rowTemplateId }`,
				data: {
					content:
						'<!-- wp:paragraph --><p>Mutated row body</p><!-- /wp:paragraph -->',
					field_values: {
						[ `field-${ fixture.fieldId }` ]: 'mutated default',
					},
				},
			} );

			const row = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ fixture.rowId }`,
				params: { context: 'edit' },
			} );
			expect( row.content.raw ).toContain( 'Original row body' );
			expect( row.content.raw ).not.toContain( 'Mutated row body' );
			expect( row.meta[ `field-${ fixture.fieldId }` ] ).toBe(
				'filter prefill'
			);
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.rowId && `/wp/v2/crtxt_documents/${ fixture.rowId }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.pageId && `/wp/v2/crtxt_documents/${ fixture.pageId }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.rowTemplateId &&
					`/wp/v2/crtxt_templates/${ fixture.rowTemplateId }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.pageTemplateId &&
					`/wp/v2/crtxt_templates/${ fixture.pageTemplateId }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collectionId &&
					`/wp/v2/crtxt_documents/${ fixture.collectionId }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.fieldId && `/wp/v2/crtxt_fields/${ fixture.fieldId }`
			);
		}
	} );
	test( 'edits a template full screen and creates a document from it', async ( {
		page,
		requestUtils,
	} ) => {
		const fixture = {};
		const suffix = Date.now().toString( 36 ).slice( -4 );
		const templateTitle = `E2E Full Screen Template ${ suffix }`;

		try {
			const collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `E2E Template Rows ${ suffix }`,
					status: 'private',
				},
			} );
			fixture.collectionId = collection.id;
			const statusField = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ fixture.collectionId }/fields`,
				data: { title: 'Status', type: 'text' },
			} );
			const ownerField = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ fixture.collectionId }/fields`,
				data: { title: 'Owner', type: 'text' },
			} );
			fixture.fieldIds = [ statusField.id, ownerField.id ];
			const template = await requestUtils.rest( {
				method: 'POST',
				path: '/cortext/v1/templates',
				data: {
					kind: 'row',
					collection_id: fixture.collectionId,
					title: templateTitle,
					content:
						'<!-- wp:paragraph --><p>Steps to reproduce</p><!-- /wp:paragraph -->',
				},
			} );
			fixture.templateId = template.template.id;
			const stored = () =>
				requestUtils.rest( {
					path: `/wp/v2/crtxt_templates/${ fixture.templateId }`,
					params: { context: 'edit' },
				} );

			const saved = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ fixture.collectionId }`,
				params: { context: 'edit' },
			} );
			const collectionUri = `/${ saved.slug }-${ fixture.collectionId }`;
			await page.goto(
				`/wp-admin/admin.php?page=cortext&p=${ encodeURIComponent(
					collectionUri
				) }`
			);
			const canvas = page.frameLocator( 'iframe[name="editor-canvas"]' );
			const menuToggle = canvas.getByRole( 'button', {
				name: 'Choose how to create a document',
			} );

			// The list opens a template full screen, at its own address.
			await menuToggle.click();
			await page
				.getByRole( 'menuitem', { name: 'Manage templates…' } )
				.click();
			await page
				.locator( '.cortext-templates-manager' )
				.getByRole( 'button', { name: templateTitle } )
				.click();
			await expect( page ).toHaveURL(
				new RegExp( `templates%2F${ fixture.templateId }` )
			);
			await expect(
				page.locator( '.cortext-template-bar' )
			).toContainText( "You're editing a template for" );
			const templateCanvas = page
				.frameLocator( 'iframe[name="editor-canvas"]' )
				.first();
			await expect(
				templateCanvas.locator( '.wp-block-post-title' )
			).toHaveText( templateTitle );

			// Its properties save as defaults.
			const valueOf = ( label ) =>
				templateCanvas
					.locator( '.cortext-row-detail__property', {
						has: templateCanvas.locator(
							'.cortext-row-detail__property-label-text',
							{ hasText: new RegExp( `^${ label }$` ) }
						),
					} )
					.locator( '.cortext-row-detail__property-value' );
			await valueOf( 'Status' ).click();
			await page.keyboard.type( 'hello' );
			await page.keyboard.press( 'Enter' );
			await expect( valueOf( 'Status' ) ).toContainText( 'hello' );

			// Block settings are there, like in any document.
			await templateCanvas
				.locator( 'p', { hasText: 'Steps to reproduce' } )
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
				page.getByRole( 'tab', { name: 'Template' } )
			).toBeVisible();
			await page.getByRole( 'button', { name: 'Advanced' } ).click();
			await page
				.getByLabel( 'Additional CSS class(es)' )
				.fill( 'e2e-from-template' );

			await expect
				.poll( async () => ( await stored() ).content.raw )
				.toContain( 'e2e-from-template' );
			expect(
				( await stored() ).meta.cortext_template_field_values
			).toEqual( { [ `field-${ statusField.id }` ]: 'hello' } );

			// A reload keeps both, and the breadcrumb leads to the list.
			await page.reload();
			await expect( valueOf( 'Status' ) ).toContainText( 'hello' );
			await page
				.locator( '.cortext-breadcrumbs' )
				.getByRole( 'button', { name: 'Templates' } )
				.click();
			await expect(
				page
					.locator( '.cortext-templates-pane' )
					.getByRole( 'button', { name: templateTitle } )
			).toBeVisible();

			// A document created from it gets both.
			await page.goto(
				`/wp-admin/admin.php?page=cortext&p=${ encodeURIComponent(
					collectionUri
				) }`
			);
			await menuToggle.click();
			const instantiated = page.waitForResponse(
				( response ) =>
					response
						.url()
						.includes(
							`templates%2F${ fixture.templateId }%2Finstantiate`
						) ||
					response
						.url()
						.includes(
							`templates/${ fixture.templateId }/instantiate`
						)
			);
			await page
				.getByRole( 'menuitem', {
					name: `Create from “${ templateTitle }”`,
				} )
				.click();
			fixture.rowId = ( await ( await instantiated ).json() ).document.id;
			const row = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ fixture.rowId }`,
				params: { context: 'edit' },
			} );
			expect( row.content.raw ).toContain( 'e2e-from-template' );
			expect( row.meta[ `field-${ statusField.id }` ] ).toBe( 'hello' );
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.rowId && `/wp/v2/crtxt_documents/${ fixture.rowId }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.templateId &&
					`/wp/v2/crtxt_templates/${ fixture.templateId }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collectionId &&
					`/wp/v2/crtxt_documents/${ fixture.collectionId }`
			);
			for ( const fieldId of fixture.fieldIds ?? [] ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_fields/${ fieldId }`
				);
			}
		}
	} );
} );
