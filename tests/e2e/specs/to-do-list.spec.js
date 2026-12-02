/**
 * E2E tests for the to-do list: list items with a `checked` attribute,
 * created with `[]`, ticked in the editor, and shown on the public page.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const { clearWordPressAuthCookies } = require( '../utils' );

async function deleteIfCreated( requestUtils, id ) {
	if ( ! id ) {
		return;
	}
	try {
		await requestUtils.rest( {
			method: 'DELETE',
			path: `/wp/v2/crtxt_documents/${ id }`,
			params: { force: true },
		} );
	} catch {
		// Best-effort cleanup.
	}
}

async function openDocument( admin, page, postId ) {
	await admin.visitAdminPage( 'admin.php', `page=cortext&p=/${ postId }` );
	await page.waitForFunction(
		( id ) =>
			window.wp?.data?.select( 'core/editor' )?.getCurrentPostId?.() ===
			id,
		postId,
		{ timeout: 15_000 }
	);
	await page.waitForFunction(
		() => ! document.documentElement.dataset.cortextViewTransition
	);
}

async function savePost( page ) {
	await page.evaluate( async () => {
		await window.wp.data.dispatch( 'core/editor' ).savePost();
	} );
	await page.waitForFunction(
		() => ! window.wp.data.select( 'core/editor' ).isSavingPost()
	);
}

// The document's lists as text and `checked` per item, nested items under
// `children`.
async function lists( page ) {
	return page.evaluate( () => {
		const items = ( list ) =>
			list.innerBlocks.map( ( item ) => ( {
				text: String( item.attributes.content ?? '' ),
				checked: item.attributes.checked,
				children: walk( item.innerBlocks ),
			} ) );
		const walk = ( blocks ) =>
			blocks.flatMap( ( block ) =>
				block.name === 'core/list'
					? [ items( block ) ]
					: walk( block.innerBlocks )
			);
		return walk( window.wp.data.select( 'core/block-editor' ).getBlocks() );
	} );
}

test.describe( 'To-do list', () => {
	test( 'typing [] starts a to-do list that keeps its ticks after a reload and on the public page', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		let doc;

		try {
			doc = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `To-dos ${ Date.now().toString( 36 ).slice( -4 ) }`,
					status: 'private',
					content:
						'<!-- wp:paragraph -->\n<p></p>\n<!-- /wp:paragraph -->',
				},
			} );
			await openDocument( admin, page, doc.id );

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			await canvas.locator( '[data-type="core/paragraph"]' ).click();
			await page.keyboard.type( '[] ' );
			await page.keyboard.type( 'Write the plan' );
			await page.keyboard.press( 'Enter' );
			await page.keyboard.type( 'Ship it' );

			await expect
				.poll( () => lists( page ) )
				.toEqual( [
					[
						{
							text: 'Write the plan',
							checked: false,
							children: [],
						},
						{ text: 'Ship it', checked: false, children: [] },
					],
				] );

			const items = canvas.locator( '[data-type="core/list-item"]' );

			// The checkbox sits in the gutter before the text.
			await items.first().click( { position: { x: -12, y: 10 } } );
			// Mod+Enter ticks the item the caret is in.
			await items.nth( 1 ).locator( '[contenteditable]' ).click();
			await page.keyboard.press( 'ControlOrMeta+Enter' );

			// Enter after a ticked item starts an unticked one; Tab nests it.
			await items.first().locator( '[contenteditable]' ).click();
			await page.keyboard.press( 'End' );
			await page.keyboard.press( 'Enter' );
			await page.keyboard.press( 'Tab' );
			await page.keyboard.type( 'Draft the outline' );

			const expected = [
				[
					{
						text: 'Write the plan',
						checked: true,
						children: [
							[
								{
									text: 'Draft the outline',
									checked: false,
									children: [],
								},
							],
						],
					},
					{ text: 'Ship it', checked: true, children: [] },
				],
			];
			await expect.poll( () => lists( page ) ).toEqual( expected );
			await expect( items.first() ).toHaveClass( /is-checked/ );

			await savePost( page );
			await page.reload();
			await openDocument( admin, page, doc.id );
			await expect.poll( () => lists( page ) ).toEqual( expected );

			const published = await requestUtils.rest( {
				method: 'POST',
				path: `/wp/v2/crtxt_documents/${ doc.id }`,
				data: { status: 'publish' },
			} );
			await clearWordPressAuthCookies( page.context() );
			await page.goto( `/cortext/${ published.slug }/` );

			const checkboxes = page.locator( '.cortext-to-do__checkbox' );
			await expect( checkboxes ).toHaveCount( 3 );
			await expect( checkboxes.nth( 0 ) ).toBeChecked();
			await expect( checkboxes.nth( 0 ) ).toHaveAccessibleName(
				'Write the plan'
			);
			await expect( checkboxes.nth( 1 ) ).not.toBeChecked();
			await expect( checkboxes.nth( 2 ) ).toBeChecked();
			await expect(
				page.locator(
					'.cortext-to-do.is-checked > .cortext-to-do__text'
				)
			).toHaveText( [ 'Write the plan', 'Ship it' ] );
		} finally {
			await deleteIfCreated( requestUtils, doc?.id );
		}
	} );

	test( 'keys in a nested to-do act on that to-do only', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		let doc;

		try {
			doc = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `Nested to-dos ${ Date.now()
						.toString( 36 )
						.slice( -4 ) }`,
					status: 'private',
					content:
						'<!-- wp:list --><ul class="wp-block-list">' +
						'<!-- wp:list-item {"checked":true} --><li>Plan</li><!-- /wp:list-item -->' +
						'<!-- wp:list-item {"checked":false} --><li>Ship' +
						'<!-- wp:list --><ul class="wp-block-list">' +
						'<!-- wp:list-item {"checked":false} --><li>Tests</li><!-- /wp:list-item -->' +
						'<!-- wp:list-item {"checked":false} --><li></li><!-- /wp:list-item -->' +
						'</ul><!-- /wp:list -->' +
						'</li><!-- /wp:list-item -->' +
						'</ul><!-- /wp:list -->',
				},
			} );
			await openDocument( admin, page, doc.id );

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			const text = ( index ) =>
				canvas
					.locator( '[data-type="core/list-item"]' )
					.nth( index )
					.locator( '> [contenteditable]' );

			// Mod+Enter in "Tests" ticks "Tests", not "Ship".
			await text( 2 ).click();
			await page.keyboard.press( 'ControlOrMeta+Enter' );
			await expect
				.poll( () => lists( page ) )
				.toEqual( [
					[
						{ text: 'Plan', checked: true, children: [] },
						{
							text: 'Ship',
							checked: false,
							children: [
								[
									{
										text: 'Tests',
										checked: true,
										children: [],
									},
									{ text: '', checked: false, children: [] },
								],
							],
						},
					],
				] );

			// Enter in the empty nested to-do moves it out a level and
			// leaves "Plan" ticked.
			await text( 3 ).click();
			await page.keyboard.press( 'Enter' );
			await expect
				.poll( () => lists( page ) )
				.toEqual( [
					[
						{ text: 'Plan', checked: true, children: [] },
						{
							text: 'Ship',
							checked: false,
							children: [
								[
									{
										text: 'Tests',
										checked: true,
										children: [],
									},
								],
							],
						},
						{ text: '', checked: false, children: [] },
					],
				] );
		} finally {
			await deleteIfCreated( requestUtils, doc?.id );
		}
	} );

	test( 'Transform turns a to-do list into a plain list and back', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		let doc;

		try {
			doc = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `To-do toggle ${ Date.now()
						.toString( 36 )
						.slice( -4 ) }`,
					status: 'private',
					content:
						'<!-- wp:list {"toDo":true} --><ul class="wp-block-list">' +
						'<!-- wp:list-item {"checked":true} --><li>One</li><!-- /wp:list-item -->' +
						'<!-- wp:list-item {"checked":false} --><li>Two</li><!-- /wp:list-item -->' +
						'</ul><!-- /wp:list -->',
				},
			} );
			await openDocument( admin, page, doc.id );

			await expect
				.poll( () => lists( page ) )
				.toEqual( [
					[
						{ text: 'One', checked: true, children: [] },
						{ text: 'Two', checked: false, children: [] },
					],
				] );

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			await canvas
				.locator( '[data-type="core/list-item"]' )
				.first()
				.locator( '[contenteditable]' )
				.click();
			await page.evaluate( () => {
				const { getSelectedBlockClientId, getBlockRootClientId } =
					window.wp.data.select( 'core/block-editor' );
				window.wp.data
					.dispatch( 'core/block-editor' )
					.selectBlock(
						getBlockRootClientId( getSelectedBlockClientId() )
					);
			} );

			const switcher = ( name ) =>
				page
					.getByRole( 'toolbar', { name: 'Block tools' } )
					.getByRole( 'button', { name, exact: true } );

			await switcher( 'To-do list' ).click();
			await page
				.getByRole( 'menuitem', { name: 'List', exact: true } )
				.click();
			await expect
				.poll( () => lists( page ) )
				.toEqual( [
					[
						{ text: 'One', checked: undefined, children: [] },
						{ text: 'Two', checked: undefined, children: [] },
					],
				] );

			await switcher( 'List' ).click();
			await page
				.getByRole( 'menuitem', { name: 'To-do list', exact: true } )
				.click();
			await expect
				.poll( () => lists( page ) )
				.toEqual( [
					[
						{ text: 'One', checked: false, children: [] },
						{ text: 'Two', checked: false, children: [] },
					],
				] );
		} finally {
			await deleteIfCreated( requestUtils, doc?.id );
		}
	} );

	test( 'an item added to a to-do list is a to-do', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		let doc;

		try {
			doc = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `To-do insert ${ Date.now()
						.toString( 36 )
						.slice( -4 ) }`,
					status: 'private',
					content:
						'<!-- wp:list {"toDo":true} --><ul class="wp-block-list">' +
						'<!-- wp:list-item {"checked":true} --><li>One</li><!-- /wp:list-item -->' +
						'<!-- wp:list-item {"checked":false} --><li>Two</li><!-- /wp:list-item -->' +
						'</ul><!-- /wp:list -->',
				},
			} );
			await openDocument( admin, page, doc.id );
			// Wait for the canvas, so the insert lands in the loaded document.
			await expect(
				page
					.frameLocator( '[name="editor-canvas"]' )
					.locator( '[data-type="core/list-item"]' )
					.first()
			).toBeVisible();

			// What the in-between inserter adds: a bare list item.
			await page.evaluate( () => {
				const { getBlocks } =
					window.wp.data.select( 'core/block-editor' );
				const listBlock = getBlocks().find(
					( block ) => block.name === 'core/list'
				);
				window.wp.data.dispatch( 'core/block-editor' ).insertBlock(
					window.wp.blocks.createBlock( 'core/list-item', {
						content: 'Inserted',
					} ),
					1,
					listBlock.clientId
				);
			} );
			await expect
				.poll( () => lists( page ) )
				.toEqual( [
					[
						{ text: 'One', checked: true, children: [] },
						{ text: 'Inserted', checked: false, children: [] },
						{ text: 'Two', checked: false, children: [] },
					],
				] );
		} finally {
			await deleteIfCreated( requestUtils, doc?.id );
		}
	} );

	test( 'Ordered numbers a to-do list and keeps its checkboxes', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		let doc;

		try {
			doc = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `Numbered to-dos ${ Date.now()
						.toString( 36 )
						.slice( -4 ) }`,
					status: 'private',
					content:
						'<!-- wp:list {"toDo":true} --><ul class="wp-block-list">' +
						'<!-- wp:list-item {"checked":true} --><li>One</li><!-- /wp:list-item -->' +
						'<!-- wp:list-item {"checked":false} --><li>Two</li><!-- /wp:list-item -->' +
						'</ul><!-- /wp:list -->',
				},
			} );
			await openDocument( admin, page, doc.id );

			const item = page
				.frameLocator( '[name="editor-canvas"]' )
				.locator( '[data-type="core/list-item"]' )
				.first();
			await expect( item ).toBeVisible();
			await page.evaluate( () => {
				const { getBlocks } =
					window.wp.data.select( 'core/block-editor' );
				window.wp.data
					.dispatch( 'core/block-editor' )
					.selectBlock(
						getBlocks().find(
							( block ) => block.name === 'core/list'
						).clientId
					);
			} );
			await page
				.getByRole( 'toolbar', { name: 'Block tools' } )
				.getByRole( 'button', { name: 'Ordered', exact: true } )
				.click();

			await expect
				.poll( () =>
					item.evaluate(
						( element ) =>
							element.ownerDocument.defaultView.getComputedStyle(
								element
							).listStyleType
					)
				)
				.toBe( 'decimal' );
			await expect( item ).toHaveClass( /is-checked/ );
			await expect
				.poll( () => lists( page ) )
				.toEqual( [
					[
						{ text: 'One', checked: true, children: [] },
						{ text: 'Two', checked: false, children: [] },
					],
				] );
		} finally {
			await deleteIfCreated( requestUtils, doc?.id );
		}
	} );
} );
