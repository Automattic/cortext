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

async function setTemplatesExperiment( requestUtils, enabled ) {
	await requestUtils.rest( {
		method: 'PUT',
		path: '/cortext/v1/experiments',
		data: { enabled: { templates: enabled } },
	} );
}

test.describe( 'Templates', () => {
	test.beforeAll( async ( { requestUtils } ) => {
		await setTemplatesExperiment( requestUtils, true );
	} );

	test.afterAll( async ( { requestUtils } ) => {
		await setTemplatesExperiment( requestUtils, false );
	} );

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
	test( 'keeps property defaults when a template is reopened', async ( {
		page,
		requestUtils,
	} ) => {
		const fixture = {};
		const suffix = Date.now().toString( 36 ).slice( -4 );
		const templateTitle = `E2E Reopen Template ${ suffix }`;

		try {
			const collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `E2E Reopen Rows ${ suffix }`,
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
				},
			} );
			fixture.templateId = template.template.id;

			const saved = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ fixture.collectionId }`,
				params: { context: 'edit' },
			} );
			await page.goto(
				`/wp-admin/admin.php?page=cortext&p=${ encodeURIComponent(
					`/${ saved.slug }-${ fixture.collectionId }`
				) }`
			);
			const canvas = page.frameLocator( 'iframe[name="editor-canvas"]' );
			const menuToggle = canvas.getByRole( 'button', {
				name: 'Choose how to create a document',
			} );
			const editor = page.locator( '.cortext-template-editor-modal' );
			const editorCanvas = editor.frameLocator( 'iframe' ).first();
			const valueOf = ( label ) =>
				editorCanvas
					.locator( '.cortext-row-detail__property', {
						has: editorCanvas.locator(
							'.cortext-row-detail__property-label-text',
							{ hasText: new RegExp( `^${ label }$` ) }
						),
					} )
					.locator( '.cortext-row-detail__property-value' );
			const list = page.locator( '.cortext-templates-manager' );
			const openTemplate = async () => {
				if ( ! ( await list.isVisible() ) ) {
					await menuToggle.click();
					await page
						.getByRole( 'menuitem', { name: 'Manage templates…' } )
						.click();
				}
				await list
					.getByRole( 'button', { name: templateTitle } )
					.click();
				await expect(
					editorCanvas.locator( '.wp-block-post-title' )
				).toHaveText( templateTitle );
			};
			const setValue = async ( label, value ) => {
				await valueOf( label ).click();
				await page.keyboard.type( value );
				await page.keyboard.press( 'Enter' );
				await expect( valueOf( label ) ).toContainText( value );
			};

			await openTemplate();
			await setValue( 'Status', 'hello' );
			await editor.getByRole( 'button', { name: 'Close' } ).click();
			await expect( editor ).toBeHidden();

			await openTemplate();
			await expect( valueOf( 'Status' ) ).toContainText( 'hello' );
			await setValue( 'Owner', 'ada' );
			await editor.getByRole( 'button', { name: 'Close' } ).click();
			await expect( editor ).toBeHidden();

			const stored = await requestUtils.rest( {
				path: `/cortext/v1/templates/${ fixture.templateId }`,
			} );
			expect( stored.template.field_values ).toEqual( {
				[ `field-${ statusField.id }` ]: 'hello',
				[ `field-${ ownerField.id }` ]: 'ada',
			} );
		} finally {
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
