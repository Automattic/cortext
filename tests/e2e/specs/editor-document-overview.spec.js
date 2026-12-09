/**
 * E2E coverage for the document overview beside the canvas: the block tree
 * and the heading outline, in the panel the inserter also uses.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const CONTENT = [
	'<!-- wp:heading --><h2 class="wp-block-heading">Overview first</h2><!-- /wp:heading -->',
	'<!-- wp:paragraph --><p>Opening paragraph</p><!-- /wp:paragraph -->',
	// Pushes the columns below the fold, so picking them scrolls the canvas.
	`<!-- wp:paragraph --><p>${ 'Long enough to scroll. '.repeat(
		120
	) }</p><!-- /wp:paragraph -->`,
	'<!-- wp:columns --><div class="wp-block-columns"><!-- wp:column --><div class="wp-block-column"><!-- wp:heading {"level":3} --><h3 class="wp-block-heading">Overview nested</h3><!-- /wp:heading --></div><!-- /wp:column --><!-- wp:column --><div class="wp-block-column"><!-- wp:paragraph --><p>Right column</p><!-- /wp:paragraph --></div><!-- /wp:column --></div><!-- /wp:columns -->',
].join( '\n\n' );

async function openDocument(
	{ admin, page, requestUtils },
	content = CONTENT
) {
	const doc = await requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: { title: 'E2E Document overview', status: 'private', content },
	} );
	await admin.visitAdminPage( 'admin.php', `page=cortext&p=/${ doc.id }` );
	await page.waitForFunction(
		( id ) =>
			window.wp?.data?.select( 'core/editor' )?.getCurrentPostId?.() ===
			id,
		doc.id,
		{ timeout: 15_000 }
	);
	// The overview button and its shortcut mount with the top bar, a moment
	// after the editor has the post.
	await expect( overviewButton( page ) ).toBeVisible();
	// Panels left open by an earlier test are saved preferences; start clean.
	await page.evaluate( () => {
		const { dispatch } = window.wp.data;
		dispatch( 'core/interface' ).disableComplementaryArea( 'cortext' );
		dispatch( 'core/editor' ).setIsListViewOpened( false );
		dispatch( 'core/editor' ).setIsInserterOpened( false );
	} );
	return doc;
}

function selectedBlockName( page ) {
	return page.evaluate( () => {
		const store = window.wp.data.select( 'core/block-editor' );
		return store.getBlockName( store.getSelectedBlockClientId() );
	} );
}

function overviewButton( page ) {
	return page
		.locator( '.cortext-document-actions' )
		.getByRole( 'button', { name: 'Document overview' } );
}

function overview( page ) {
	return page.locator( '.cortext-list-view-sidebar' );
}

test.describe( 'Document overview', () => {
	let doc;

	test.afterEach( async ( { requestUtils } ) => {
		if ( doc ) {
			await requestUtils.rest( {
				method: 'DELETE',
				path: `/wp/v2/crtxt_documents/${ doc.id }`,
				params: { force: true },
			} );
			doc = null;
		}
	} );

	test( 'lists headings and selects one in place', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		doc = await openDocument( { admin, page, requestUtils } );

		await overviewButton( page ).click();
		await overview( page ).getByRole( 'tab', { name: 'Outline' } ).click();

		const outline = overview( page ).locator( '.document-outline' );
		await expect( outline ).toContainText( 'Overview first' );
		await expect( outline ).toContainText( 'Overview nested' );

		await outline.getByRole( 'link', { name: /Overview nested/ } ).click();
		expect( await selectedBlockName( page ) ).toBe( 'core/heading' );
		// The entry is a #block-… link; following it would add a history entry.
		expect( new URL( page.url() ).hash ).toBe( '' );
		await expect( overview( page ) ).toBeVisible();
	} );

	test( 'selects a block from the tree and scrolls only the canvas', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		doc = await openDocument( { admin, page, requestUtils } );

		await overviewButton( page ).click();
		const tree = overview( page ).getByRole( 'treegrid' );
		await tree.getByRole( 'link', { name: /^Columns/ } ).click();
		expect( await selectedBlockName( page ) ).toBe( 'core/columns' );

		// The canvas scrolls to the block, and only the canvas: the top bar
		// stays where it was.
		await expect
			.poll( () =>
				page
					.frameLocator( 'iframe[name="editor-canvas"]' )
					.locator( 'body' )
					.evaluate(
						( body ) => body.ownerDocument.defaultView.scrollY
					)
			)
			.toBeGreaterThan( 0 );
		await expect( page.locator( '.cortext-topbar' ) ).toBeInViewport( {
			ratio: 1,
		} );
	} );

	test( 'shares the panel with the inserter', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		doc = await openDocument( { admin, page, requestUtils } );

		await overviewButton( page ).click();
		await expect( overview( page ) ).toBeVisible();

		await page
			.locator( '.cortext-document-actions' )
			.getByRole( 'button', { name: 'Add block' } )
			.click();
		await expect( overview( page ) ).toBeHidden();
		await expect(
			page.locator( '.cortext-inserter-sidebar' )
		).toBeVisible();

		await overviewButton( page ).click();
		await expect( overview( page ) ).toBeVisible();
		await expect(
			page.locator( '.cortext-inserter-sidebar' )
		).toBeHidden();
	} );

	test( 'toggles with the List View shortcut', async ( {
		admin,
		page,
		pageUtils,
		requestUtils,
	} ) => {
		doc = await openDocument( { admin, page, requestUtils } );

		await pageUtils.pressKeys( 'access+o' );
		await expect( overview( page ) ).toBeVisible();
		await expect( overviewButton( page ) ).toHaveAttribute(
			'aria-pressed',
			'true'
		);

		await pageUtils.pressKeys( 'access+o' );
		await expect( overview( page ) ).toBeHidden();
	} );

	test( 'shows on the canvas where a block dragged in the tree lands', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const paragraph = ( text ) =>
			`<!-- wp:paragraph --><p>${ text }</p><!-- /wp:paragraph -->`;
		doc = await openDocument(
			{ admin, page, requestUtils },
			[
				paragraph( 'Drag first' ),
				`<!-- wp:columns --><div class="wp-block-columns"><!-- wp:column --><div class="wp-block-column">${ paragraph(
					'Left A'
				) }${ paragraph(
					'Left B'
				) }</div><!-- /wp:column --></div><!-- /wp:columns -->`,
				paragraph( 'Drag me' ),
			].join( '\n\n' )
		);
		const blockId = ( text ) =>
			page.evaluate( ( start ) => {
				const find = ( blocks ) => {
					for ( const block of blocks ) {
						if (
							String( block.attributes.content ?? '' ).startsWith(
								start
							)
						) {
							return block.clientId;
						}
						const nested = find( block.innerBlocks );
						if ( nested ) {
							return nested;
						}
					}
				};
				return find(
					window.wp.data.select( 'core/block-editor' ).getBlocks()
				);
			}, text );
		const leftB = await blockId( 'Left B' );
		const dragged = await blockId( 'Drag me' );

		// Selecting Left B makes the tree show its column.
		await page.evaluate(
			( clientId ) =>
				window.wp.data
					.dispatch( 'core/block-editor' )
					.selectBlock( clientId ),
			leftB
		);
		await overviewButton( page ).click();

		const row = ( clientId ) =>
			overview( page ).locator(
				`.block-editor-list-view-leaf[data-block="${ clientId }"] a`
			);
		const from = await row( dragged ).boundingBox();
		const to = await row( leftB ).boundingBox();
		await page.mouse.move( from.x + 40, from.y + from.height / 2 );
		await page.mouse.down();
		await page.mouse.move( from.x + 40, from.y + from.height / 2 - 10, {
			steps: 5,
		} );
		await page.mouse.move( to.x + 40, to.y + to.height * 0.25, {
			steps: 20,
		} );

		// The canvas shows the line between Left A and Left B.
		await expect
			.poll( () =>
				page.evaluate( () => {
					const store = window.wp.data.select( 'core/block-editor' );
					const point = store.getBlockInsertionPoint();
					return (
						store.isBlockInsertionPointVisible() &&
						`${ store.getBlockName( point.rootClientId ) }:${
							point.index
						}`
					);
				} )
			)
			.toBe( 'core/column:1' );
		// Block popovers render in the admin page, over the canvas.
		await expect(
			page.locator(
				'.block-editor-block-list__insertion-point-indicator'
			)
		).toBeVisible();

		await page.mouse.up();
		// The block lands where the line was, and the line goes away.
		await expect
			.poll( () =>
				page.evaluate(
					( clientId ) =>
						window.wp.data
							.select( 'core/block-editor' )
							.getBlockIndex( clientId ),
					dragged
				)
			)
			.toBe( 1 );
		expect(
			await page.evaluate( () =>
				window.wp.data
					.select( 'core/block-editor' )
					.isBlockInsertionPointVisible()
			)
		).toBe( false );
	} );
} );
