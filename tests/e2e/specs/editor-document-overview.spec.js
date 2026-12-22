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

function paragraph( text ) {
	return `<!-- wp:paragraph --><p>${ text }</p><!-- /wp:paragraph -->`;
}

function blockId( page, start ) {
	return page.evaluate( ( text ) => {
		const find = ( blocks ) => {
			for ( const block of blocks ) {
				if (
					String( block.attributes.content ?? '' ).startsWith( text )
				) {
					return block.clientId;
				}
				const nested = find( block.innerBlocks );
				if ( nested ) {
					return nested;
				}
			}
		};
		return find( window.wp.data.select( 'core/block-editor' ).getBlocks() );
	}, start );
}

function blockOrder( page ) {
	return page.evaluate( () => {
		const walk = ( blocks ) =>
			blocks.map( ( block ) => [
				block.clientId,
				walk( block.innerBlocks ),
			] );
		return JSON.stringify(
			walk( window.wp.data.select( 'core/block-editor' ).getBlocks() )
		);
	} );
}

function canvas( page ) {
	return page.frameLocator( 'iframe[name="editor-canvas"]' );
}

function dropCopy( page ) {
	return canvas( page ).locator( '.cortext-drop-ghost' );
}

// Starts a mouse drag on a tree row and moves it over another row, at `ratio`
// of that row's height (above its middle lands before it).
async function dragInTree( page, fromId, toId, ratio ) {
	const row = ( clientId ) =>
		overview( page ).locator(
			`.block-editor-list-view-leaf[data-block="${ clientId }"] a`
		);
	const from = await row( fromId ).boundingBox();
	const to = await row( toId ).boundingBox();
	await page.mouse.move( from.x + 40, from.y + from.height / 2 );
	await page.mouse.down();
	// Give the browser a moment to take the press as the start of a drag.
	await page.waitForTimeout( 100 );
	await page.mouse.move( from.x + 40, from.y + from.height / 2 - 10, {
		steps: 5,
	} );
	await page.mouse.move( to.x + 40, to.y + to.height * ratio, { steps: 20 } );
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
		// The document header stays out of the tree; its blocks are locked.
		await expect(
			tree.getByRole( 'link', { name: /^Columns/ } )
		).toBeVisible();
		await expect(
			tree.getByRole( 'link', { name: /^(Title|Properties)\b/ } )
		).toHaveCount( 0 );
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

	test( 'shows a block dragged in the tree where it will land in the canvas', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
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
		const leftA = await blockId( page, 'Left A' );
		const leftB = await blockId( page, 'Left B' );
		const dragged = await blockId( page, 'Drag me' );
		// Selecting Left B makes the tree show its column.
		await page.evaluate(
			( clientId ) =>
				window.wp.data
					.dispatch( 'core/block-editor' )
					.selectBlock( clientId ),
			leftB
		);
		await overviewButton( page ).click();
		const orderBefore = await blockOrder( page );

		await dragInTree( page, dragged, leftB, 0.25 );

		// A copy of the block shows between Left A and Left B, and the block
		// hides in its place.
		const copy = dropCopy( page );
		await expect( copy ).toBeVisible();
		await expect( copy ).toContainText( 'Drag me' );
		await expect(
			copy.locator( 'xpath=preceding-sibling::*[1]' )
		).toHaveAttribute( 'data-block', leftA );
		await expect(
			copy.locator( 'xpath=following-sibling::*[1]' )
		).toHaveAttribute( 'data-block', leftB );
		await expect(
			canvas( page ).locator( `[data-block="${ dragged }"]` )
		).toBeHidden();
		// The copy is a picture only: screen readers don't read it, and
		// nothing in the document changed yet.
		expect(
			await canvas( page ).locator( 'body' ).ariaSnapshot()
		).not.toContain( 'Drag me' );
		expect( await blockOrder( page ) ).toBe( orderBefore );
		// The copy takes the line's place.
		await expect(
			page.locator(
				'.block-editor-block-list__insertion-point-indicator'
			)
		).toHaveCount( 0 );

		await page.mouse.up();
		// The block lands where its copy was, and the copy goes away.
		await expect
			.poll( () =>
				page.evaluate( ( clientId ) => {
					const store = window.wp.data.select( 'core/block-editor' );
					return `${ store.getBlockName(
						store.getBlockRootClientId( clientId )
					) }:${ store.getBlockIndex( clientId ) }`;
				}, dragged )
			)
			.toBe( 'core/column:1' );
		await expect( copy ).toHaveCount( 0 );
		await expect(
			canvas( page ).locator( `[data-block="${ dragged }"]` )
		).toBeVisible();
	} );

	test( 'leaves the document as it was when a drag in the tree is cancelled', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		doc = await openDocument(
			{ admin, page, requestUtils },
			[
				paragraph( 'Stay first' ),
				paragraph( 'Stay second' ),
				paragraph( 'Drag me' ),
			].join( '\n\n' )
		);
		const first = await blockId( page, 'Stay first' );
		const dragged = await blockId( page, 'Drag me' );
		await overviewButton( page ).click();
		const orderBefore = await blockOrder( page );

		await dragInTree( page, dragged, first, 0.8 );
		await expect( dropCopy( page ) ).toBeVisible();
		await page.keyboard.press( 'Escape' );
		await page.mouse.up();

		await expect( dropCopy( page ) ).toHaveCount( 0 );
		await expect(
			canvas( page ).locator( `[data-block="${ dragged }"]` )
		).toBeVisible();
		expect( await blockOrder( page ) ).toBe( orderBefore );
	} );

	test( 'shows players in a dragged copy as empty boxes, without loading them again', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const mediaRequests = [];
		page.on( 'request', ( request ) => {
			if ( /e2e-drag-(clip|song)/.test( request.url() ) ) {
				mediaRequests.push( request.url() );
			}
		} );
		doc = await openDocument(
			{ admin, page, requestUtils },
			[
				paragraph( 'Stay first' ),
				'<!-- wp:group --><div class="wp-block-group"><!-- wp:video --><figure class="wp-block-video"><video controls src="/e2e-drag-clip.mp4"></video></figure><!-- /wp:video --><!-- wp:audio --><figure class="wp-block-audio"><audio controls src="/e2e-drag-song.mp3"></audio></figure><!-- /wp:audio --></div><!-- /wp:group -->',
			].join( '\n\n' )
		);
		const first = await blockId( page, 'Stay first' );
		const group = await page.evaluate(
			() =>
				window.wp.data
					.select( 'core/block-editor' )
					.getBlocks()
					.find( ( block ) => block.name === 'core/group' ).clientId
		);
		await overviewButton( page ).click();
		const loadsBefore = mediaRequests.length;

		await dragInTree( page, group, first, 0.25 );

		const copy = dropCopy( page );
		await expect( copy ).toBeVisible();
		await expect( copy.locator( 'video, audio, iframe' ) ).toHaveCount( 0 );
		await expect(
			copy.locator( '.cortext-drop-ghost__media' )
		).toHaveCount( 2 );
		expect( mediaRequests.length ).toBe( loadsBefore );

		await page.keyboard.press( 'Escape' );
		await page.mouse.up();
	} );
} );
