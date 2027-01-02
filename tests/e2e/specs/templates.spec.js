const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const { waitForDragKeys } = require( '../utils' );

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

// Opens a template in the peek, and waits until it can be edited: the editor
// checks first that nobody else has it open.
async function openTemplateInPeek( page, templateId, open ) {
	const lock = page.waitForResponse( ( response ) =>
		decodeURIComponent( response.url() ).includes(
			`/documents/${ templateId }/lock`
		)
	);
	await open();
	await lock;
	await expect(
		page.locator( '.cortext-row-detail .cortext-canvas__locked[inert]' )
	).toHaveCount( 0 );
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
	test( 'edits a template in the peek and full screen, and creates a document from it', async ( {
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
			const menuToggle = canvas
				.locator( '.cortext-data-view__toolbar-new-controls' )
				.getByRole( 'button', {
					name: 'Choose how to create a document',
				} );

			// The list opens a collection's template in the peek, centered
			// where the list was, with its own address.
			await menuToggle.click();
			await page
				.getByRole( 'menuitem', { name: 'Manage templates…' } )
				.click();
			// The list shows how the template starts, under its name.
			await expect(
				page
					.locator( '.cortext-templates-manager' )
					.locator( '.cortext-templates-list__excerpt' )
			).toHaveText( 'Steps to reproduce' );
			await openTemplateInPeek( page, fixture.templateId, () =>
				page
					.locator( '.cortext-templates-manager' )
					.getByRole( 'button', { name: templateTitle, exact: true } )
					.click()
			);
			const peek = page.locator( '.cortext-row-detail' );
			await expect(
				peek.locator( '.cortext-template-bar' )
			).toContainText( "You're editing a template for" );
			await expect( page ).toHaveURL(
				new RegExp(
					`peek=center%3Atemplates%2F${ fixture.templateId }`
				)
			);
			const valueIn = ( frame, label ) =>
				frame
					.locator( '.cortext-row-detail__property', {
						has: frame.locator(
							'.cortext-row-detail__property-label-text',
							{ hasText: new RegExp( `^${ label }$` ) }
						),
					} )
					.locator( '.cortext-row-detail__property-value' );
			const peekCanvas = peek.frameLocator( 'iframe' ).first();

			// Its properties save as defaults.
			await valueIn( peekCanvas, 'Status' ).click();
			await page.keyboard.type( 'hello' );
			await page.keyboard.press( 'Enter' );
			await expect( valueIn( peekCanvas, 'Status' ) ).toContainText(
				'hello'
			);
			await expect
				.poll(
					async () =>
						( await stored() ).meta.cortext_template_field_values
				)
				.toEqual( { [ `field-${ statusField.id }` ]: 'hello' } );

			// A reload keeps the peek open on the template.
			await page.reload();
			await expect( valueIn( peekCanvas, 'Status' ) ).toContainText(
				'hello'
			);

			// Full screen goes to its own address.
			await peek.getByRole( 'button', { name: 'Full screen' } ).click();
			await expect( page ).toHaveURL(
				new RegExp( `p=%2Ftemplates%2F${ fixture.templateId }` )
			);
			const templateCanvas = page
				.frameLocator( 'iframe[name="editor-canvas"]' )
				.first();
			await expect(
				templateCanvas.locator( '.wp-block-post-title' )
			).toHaveText( templateTitle );
			const valueOf = ( label ) => valueIn( templateCanvas, label );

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
					.getByRole( 'button', { name: templateTitle, exact: true } )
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
	test( 'opens a template from the list over the row in the peek, with a way back to the list', async ( {
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		const templateTitle = `E2E Over Template ${ suffix }`;
		const fixture = {};

		try {
			const collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `E2E Over Rows ${ suffix }`,
					status: 'private',
				},
			} );
			fixture.collectionId = collection.id;
			// A property makes it a collection, which a row template needs.
			fixture.fieldId = (
				await requestUtils.rest( {
					method: 'POST',
					path: `/cortext/v1/collections/${ collection.id }/fields`,
					data: { title: 'Status', type: 'text' },
				} )
			).id;
			fixture.templateId = (
				await requestUtils.rest( {
					method: 'POST',
					path: '/cortext/v1/templates',
					data: {
						kind: 'row',
						collection_id: collection.id,
						title: templateTitle,
					},
				} )
			).template.id;
			const row = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `E2E Over Row ${ suffix }`,
					status: 'private',
					cortext_trait: collection.id,
				},
			} );
			fixture.rowIds = [ row.id ];
			const rowPeek = `side%3A${ row.slug }-${ row.id }`;
			const templatePeek = `center%3Atemplates%2F${ fixture.templateId }`;

			await page.goto(
				`/wp-admin/admin.php?page=cortext&p=${ encodeURIComponent(
					`/${ collection.id }`
				) }&peek=${ encodeURIComponent(
					`side:${ row.slug }-${ row.id }`
				) }`
			);
			const peek = page.locator( '.cortext-row-detail' );
			const templateBar = peek.locator( '.cortext-template-bar' );
			await expect( peek ).toBeVisible();
			// The page's canvas; the peek has its own.
			const canvas = page
				.frameLocator( 'iframe[name="editor-canvas"]' )
				.first();
			// The table's New, which the side peek leaves in sight.
			const menuToggle = canvas
				.locator( '.cortext-data-view__new-row-controls' )
				.getByRole( 'button', {
					name: 'Choose how to create a document',
				} );
			const manager = page.locator( '.cortext-templates-manager' );
			const openFromList = async () => {
				await manager
					.getByRole( 'button', { name: templateTitle, exact: true } )
					.click();
				await expect( templateBar ).toBeVisible();
			};

			// From the list, the template opens centered over the row.
			await menuToggle.click();
			await page
				.getByRole( 'menuitem', { name: 'Manage templates…' } )
				.click();
			await openTemplateInPeek( page, fixture.templateId, openFromList );
			await expect( page ).toHaveURL(
				new RegExp( `peek=${ rowPeek }&peek=${ templatePeek }` )
			);

			// Templates goes back to the list, and the row is under it again.
			// The list shows the template's new start.
			await peek
				.frameLocator( 'iframe' )
				.first()
				.locator(
					'.block-editor-default-block-appender__content, p[data-empty="true"]'
				)
				.first()
				.click();
			await page.keyboard.type( 'Stack trace and environment' );
			await peek.getByRole( 'button', { name: 'Templates' } ).click();
			await expect( manager ).toBeVisible();
			await expect(
				manager.locator( '.cortext-templates-list__excerpt' )
			).toHaveText( 'Stack trace and environment' );
			await expect( page ).toHaveURL(
				new RegExp( `peek=${ rowPeek }$` )
			);

			// Close goes back to the row.
			await openFromList();
			await peek.getByRole( 'button', { name: 'Close' } ).click();
			await expect( manager ).toBeHidden();
			await expect( templateBar ).toBeHidden();
			await expect( peek ).toBeVisible();
			await expect( page ).toHaveURL(
				new RegExp( `peek=${ rowPeek }$` )
			);

			// So does the browser's Back.
			await menuToggle.click();
			await page
				.getByRole( 'menuitem', { name: 'Manage templates…' } )
				.click();
			await openFromList();
			await page.goBack();
			await expect( templateBar ).toBeHidden();
			await expect( peek ).toBeVisible();
			await expect( page ).toHaveURL(
				new RegExp( `peek=${ rowPeek }$` )
			);

			// The list that manages templates creates documents from them too.
			await menuToggle.click();
			await page
				.getByRole( 'menuitem', { name: 'Manage templates…' } )
				.click();
			const instantiated = page.waitForResponse( ( response ) =>
				decodeURIComponent( response.url() ).includes(
					`templates/${ fixture.templateId }/instantiate`
				)
			);
			// Use shows with its row, under the pointer.
			const templateRow = manager.getByRole( 'row', {
				name: new RegExp( templateTitle ),
			} );
			await templateRow.hover();
			await templateRow
				.getByRole( 'button', { name: `Use “${ templateTitle }”` } )
				.click();
			fixture.rowIds.push(
				( await ( await instantiated ).json() ).document.id
			);
			await expect( manager ).toBeHidden();

			// A template started from the list leads back to it too.
			await menuToggle.click();
			await page
				.getByRole( 'menuitem', { name: 'Manage templates…' } )
				.click();
			await manager
				.getByRole( 'button', { name: 'New template' } )
				.click();
			await expect( templateBar ).toBeVisible();
			await expect( page ).toHaveURL(
				new RegExp( `peek=${ rowPeek }&peek=center%3Atemplates%2F\\d+` )
			);
			fixture.newTemplateId = Number(
				new URL( page.url() ).searchParams
					.getAll( 'peek' )
					.at( -1 )
					.split( '/' )
					.at( -1 )
			);
			await peek.getByRole( 'button', { name: 'Templates' } ).click();
			await expect( manager ).toBeVisible();
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.newTemplateId &&
					`/wp/v2/crtxt_templates/${ fixture.newTemplateId }`
			);
			for ( const id of fixture.rowIds ?? [] ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_documents/${ id }`
				);
			}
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
			await deleteIfCreated(
				requestUtils,
				fixture.fieldId && `/wp/v2/crtxt_fields/${ fixture.fieldId }`
			);
		}
	} );

	test( 'duplicates and deletes a template from the peek', async ( {
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		const fixture = {};

		try {
			const collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `E2E Peek Templates ${ suffix }`,
					status: 'private',
				},
			} );
			fixture.collectionId = collection.id;
			// A property makes it a collection, which a row template needs.
			fixture.fieldId = (
				await requestUtils.rest( {
					method: 'POST',
					path: `/cortext/v1/collections/${ collection.id }/fields`,
					data: { title: 'Status', type: 'text' },
				} )
			).id;
			fixture.templateId = (
				await requestUtils.rest( {
					method: 'POST',
					path: '/cortext/v1/templates',
					data: {
						kind: 'row',
						collection_id: collection.id,
						title: `E2E Peek Template ${ suffix }`,
					},
				} )
			).template.id;
			const templatesOf = async () =>
				(
					await requestUtils.rest( {
						path: '/wp/v2/crtxt_templates',
						params: {
							status: 'private',
							context: 'edit',
							cortext_collection: collection.id,
						},
					} )
				).map( ( template ) => template.id );

			// A template in the address opens in the peek over its collection.
			await page.goto(
				`/wp-admin/admin.php?page=cortext&p=${ encodeURIComponent(
					`/${ collection.id }`
				) }&peek=${ encodeURIComponent(
					`side:templates/${ fixture.templateId }`
				) }`
			);
			const peek = page.locator( '.cortext-row-detail' );
			await expect(
				peek.locator( '.cortext-template-bar' )
			).toBeVisible();

			// The copy opens in the peek.
			await peek
				.getByRole( 'button', { name: 'Duplicate template' } )
				.click();
			await expect
				.poll( async () => ( await templatesOf() ).length )
				.toBe( 2 );
			fixture.copyId = ( await templatesOf() ).find(
				( id ) => id !== fixture.templateId
			);
			await expect( page ).toHaveURL(
				new RegExp( `peek=side%3Atemplates%2F${ fixture.copyId }` )
			);

			// Deleting it closes the peek.
			await peek
				.getByRole( 'button', { name: 'Delete template' } )
				.click();
			await page
				.getByRole( 'dialog' )
				.filter( { hasText: 'can’t be undone' } )
				.getByRole( 'button', { name: 'Delete', exact: true } )
				.click();
			await expect( peek ).toBeHidden();
			await expect
				.poll( async () => await templatesOf() )
				.toEqual( [ fixture.templateId ] );
		} finally {
			for ( const id of [ fixture.copyId, fixture.templateId ] ) {
				await deleteIfCreated(
					requestUtils,
					id && `/wp/v2/crtxt_templates/${ id }`
				);
			}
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

	test( 'reorders templates by dragging them in the view bar’s New menu', async ( {
		page,
		requestUtils,
	} ) => {
		const fixture = { templateIds: [] };
		const suffix = Date.now().toString( 36 ).slice( -4 );
		const titles = [ 'Alpha', 'Beta', 'Gamma' ].map(
			( name ) => `${ name } ${ suffix }`
		);

		try {
			const collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `E2E Template Order ${ suffix }`,
					status: 'private',
				},
			} );
			fixture.collectionId = collection.id;
			// A document becomes a collection with its first property.
			await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ fixture.collectionId }/fields`,
				data: { title: 'Status', type: 'text' },
			} );
			for ( const title of titles ) {
				const created = await requestUtils.rest( {
					method: 'POST',
					path: '/cortext/v1/templates',
					data: {
						kind: 'row',
						collection_id: fixture.collectionId,
						title,
					},
				} );
				fixture.templateIds.push( created.template.id );
			}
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
			const toolbarNew = canvas.locator(
				'.cortext-data-view__toolbar-new-controls'
			);
			const menuOrder = async () => {
				await toolbarNew
					.getByRole( 'button', {
						name: 'Choose how to create a document',
					} )
					.click();
				const items = page.locator( '.cortext-sortable-template' );
				await expect( items ).toHaveCount( 3 );
				return items.allTextContents();
			};

			// Templates nobody placed yet list the newest first.
			expect( await menuOrder() ).toEqual(
				[ ...titles ]
					.reverse()
					.map( ( title ) => `Create from “${ title }”` )
			);

			const editDates = async () =>
				Object.fromEntries(
					(
						await requestUtils.rest( {
							path: '/wp/v2/crtxt_templates',
							params: {
								include: fixture.templateIds.join( ',' ),
								status: 'private,draft,publish',
								context: 'edit',
							},
						} )
					).map( ( record ) => [ record.id, record.modified_gmt ] )
				);
			const datesBefore = await editDates();

			// Drag Alpha, last, above Gamma, first.
			const alpha = page
				.locator( '.cortext-sortable-template' )
				.filter( { hasText: titles[ 0 ] } );
			const gamma = page
				.locator( '.cortext-sortable-template' )
				.filter( { hasText: titles[ 2 ] } );
			await alpha.hover();
			const handle = alpha.getByRole( 'button', {
				name: `Move “${ titles[ 0 ] }”`,
			} );
			const from = await handle.boundingBox();
			const to = await gamma.boundingBox();
			await page.mouse.move(
				from.x + from.width / 2,
				from.y + from.height / 2
			);
			await page.mouse.down();
			await page.mouse.move(
				from.x + from.width / 2,
				to.y + to.height / 4,
				{ steps: 12 }
			);
			await page.mouse.up();

			const [ alphaId, betaId, gammaId ] = fixture.templateIds;
			const storedOrder = async () => {
				const records = await requestUtils.rest( {
					path: '/wp/v2/crtxt_templates',
					params: {
						include: fixture.templateIds.join( ',' ),
						status: 'private,draft,publish',
						context: 'edit',
					},
				} );
				return Object.fromEntries(
					records.map( ( record ) => [
						record.id,
						record.menu_order,
					] )
				);
			};
			await expect
				.poll( storedOrder )
				.toEqual( { [ alphaId ]: 0, [ gammaId ]: 1, [ betaId ]: 2 } );

			// The order holds after a reload.
			await page.reload();
			expect( await menuOrder() ).toEqual(
				[ titles[ 0 ], titles[ 2 ], titles[ 1 ] ].map(
					( title ) => `Create from “${ title }”`
				)
			);

			// Without a mouse: the handle picks Gamma up, an arrow moves it
			// above Alpha, and Space drops it. Escape cancels a move and
			// leaves the menu open. Each key waits for what the screen
			// reader hears.
			const gammaHandle = page.getByRole( 'button', {
				name: `Move “${ titles[ 2 ] }”`,
			} );
			const items = page.locator( '.cortext-sortable-template' );
			await gammaHandle.focus();
			await page.keyboard.press( 'Space' );
			await expect(
				page.getByRole( 'status' ).filter( { hasText: 'Picked up' } )
			).toBeAttached();
			await waitForDragKeys( page );
			await page.keyboard.press( 'ArrowUp' );
			await expect(
				page.getByRole( 'status' ).filter( { hasText: ' is over ' } )
			).toBeAttached();
			await page.keyboard.press( 'Escape' );
			await expect( items ).toHaveCount( 3 );
			await expect( items ).toHaveText(
				[ titles[ 0 ], titles[ 2 ], titles[ 1 ] ].map(
					( title ) => `Create from “${ title }”`
				)
			);
			await expect( gammaHandle ).toBeFocused();

			await page.keyboard.press( 'Space' );
			await expect(
				page.getByRole( 'status' ).filter( { hasText: 'Picked up' } )
			).toBeAttached();
			await waitForDragKeys( page );
			await page.keyboard.press( 'ArrowUp' );
			await expect(
				page.getByRole( 'status' ).filter( { hasText: ' is over ' } )
			).toBeAttached();
			// The template's place shows the drop outline under its copy.
			await expect(
				page.locator(
					'.cortext-sortable-template.cortext-drop-placeholder'
				)
			).toHaveCount( 1 );
			await page.keyboard.press( 'Space' );
			await expect( items ).toHaveText(
				[ titles[ 2 ], titles[ 0 ], titles[ 1 ] ].map(
					( title ) => `Create from “${ title }”`
				)
			);
			await expect
				.poll( storedOrder )
				.toEqual( { [ gammaId ]: 0, [ alphaId ]: 1, [ betaId ]: 2 } );

			// Manage templates lists them in the same order, and dragging
			// there moves Beta, last, to the top.
			await page
				.getByRole( 'menuitem', { name: 'Manage templates…' } )
				.click();
			const rows = page.locator( '.cortext-templates-manager tbody tr' );
			await expect( rows ).toHaveCount( 4 );
			await expect( rows.nth( 3 ) ).toContainText( 'Blank document' );
			const listHandle = await rows
				.nth( 2 )
				.locator( '.cortext-row-drag-handle' )
				.boundingBox();
			const firstRow = await rows.nth( 0 ).boundingBox();
			await page.mouse.move(
				listHandle.x + listHandle.width / 2,
				listHandle.y + listHandle.height / 2
			);
			await page.mouse.down();
			await page.mouse.move(
				listHandle.x + listHandle.width / 2,
				firstRow.y + 4,
				{ steps: 12 }
			);
			await page.mouse.up();
			await expect
				.poll( storedOrder )
				.toEqual( { [ betaId ]: 0, [ gammaId ]: 1, [ alphaId ]: 2 } );

			// Moving templates isn't editing them.
			expect( await editDates() ).toEqual( datesBefore );
		} finally {
			for ( const id of fixture.templateIds ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_templates/${ id }`
				);
			}
			await deleteIfCreated(
				requestUtils,
				fixture.collectionId &&
					`/wp/v2/crtxt_documents/${ fixture.collectionId }`
			);
		}
	} );

	test( 'opens the document the view bar’s New creates', async ( {
		page,
		requestUtils,
	} ) => {
		const fixture = {};
		const suffix = Date.now().toString( 36 ).slice( -4 );

		try {
			const collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `E2E Toolbar New ${ suffix }`,
					status: 'private',
				},
			} );
			fixture.collectionId = collection.id;
			const field = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ fixture.collectionId }/fields`,
				data: { title: 'Status', type: 'text' },
			} );
			fixture.fieldId = field.id;
			const saved = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ fixture.collectionId }`,
				params: { context: 'edit' },
			} );
			await page.goto(
				`/wp-admin/admin.php?page=cortext&p=${ encodeURIComponent(
					`/${ saved.slug }-${ fixture.collectionId }`
				) }`
			);
			// The peek brings its own editor frame; the collection's is first.
			const canvas = page
				.frameLocator( 'iframe[name="editor-canvas"]' )
				.first();

			await canvas
				.locator( '.cortext-data-view__toolbar-new-controls' )
				.getByRole( 'button', { name: 'New', exact: true } )
				.click();

			// The new document opens; its title in the table isn't put in
			// edit mode behind it.
			await expect( page.locator( '.cortext-row-detail' ) ).toBeVisible();
			await expect(
				canvas.locator( '.dataviews-view-table tbody tr' )
			).toHaveCount( 1 );
			await expect(
				canvas.locator( '.cortext-editable-cell--editing' )
			).toHaveCount( 0 );
		} finally {
			const rows = fixture.collectionId
				? await requestUtils.rest( {
						path: '/cortext/v1/rows',
						params: { trait: fixture.collectionId, per_page: 100 },
				  } )
				: { rows: [] };
			for ( const row of rows.rows ?? [] ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_documents/${ row.id }`
				);
			}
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

	test( 'has no history, even when History was open on a document', async ( {
		page,
		requestUtils,
	} ) => {
		const fixture = {};
		const suffix = Date.now().toString( 36 ).slice( -4 );
		try {
			const document = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `E2E History Page ${ suffix }`,
					status: 'private',
				},
			} );
			fixture.documentId = document.id;
			const template = await requestUtils.rest( {
				method: 'POST',
				path: '/cortext/v1/templates',
				data: {
					kind: 'page',
					title: `E2E History Template ${ suffix }`,
					content:
						'<!-- wp:paragraph --><p>Template body</p><!-- /wp:paragraph -->',
				},
			} );
			fixture.templateId = template.template.id;

			await page.goto(
				`/wp-admin/admin.php?page=cortext&p=/${ fixture.documentId }`
			);
			const actions = page.locator( '.cortext-document-actions' );
			await actions
				.getByRole( 'button', { name: 'History', exact: true } )
				.click();
			await expect(
				page.locator( '.cortext-revision-history' )
			).toBeVisible();

			// Navigate within the app, as a link would, so the open sidebar
			// carries over.
			await page.evaluate( ( templateId ) => {
				window.history.pushState(
					{},
					'',
					`/wp-admin/admin.php?page=cortext&p=${ encodeURIComponent(
						`/templates/${ templateId }`
					) }`
				);
				window.dispatchEvent( new window.PopStateEvent( 'popstate' ) );
			}, fixture.templateId );
			await expect(
				page.getByRole( 'tab', { name: 'Template' } )
			).toBeVisible();
			await expect(
				actions.getByRole( 'button', { name: 'History', exact: true } )
			).toHaveCount( 0 );
			await expect(
				page.locator( '.cortext-revision-history' )
			).toHaveCount( 0 );
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.templateId &&
					`/wp/v2/crtxt_templates/${ fixture.templateId }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.documentId &&
					`/wp/v2/crtxt_documents/${ fixture.documentId }`
			);
		}
	} );
} );
