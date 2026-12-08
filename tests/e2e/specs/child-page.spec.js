/**
 * E2E coverage for the Page block: typing `/page` in a page creates a child
 * page, leaves a mention of it where the block was, and opens it.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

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
		// Best-effort cleanup; the record may already be gone.
	}
}

async function waitForDocument( page, postId ) {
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

async function openDocument( { admin, page }, postId ) {
	await admin.visitAdminPage( 'admin.php', `page=cortext&p=/${ postId }` );
	await waitForDocument( page, postId );
}

async function savedContent( requestUtils, id ) {
	const saved = await requestUtils.rest( {
		path: `/wp/v2/crtxt_documents/${ id }`,
		params: { context: 'edit' },
	} );
	return saved.content.raw;
}

async function childIds( requestUtils, parentId ) {
	const children = await requestUtils.rest( {
		path: '/wp/v2/crtxt_documents',
		params: {
			parent: parentId,
			status: [ 'draft', 'private', 'publish' ],
			context: 'edit',
		},
	} );
	return children.map( ( child ) => child.id );
}

// Types /page on the last empty line of the open document and waits for the
// new page to open. Returns its id.
async function insertPage( { editor, page }, parentId ) {
	await editor.canvas
		.locator( '[data-type="core/paragraph"]' )
		.last()
		.click();
	await page.keyboard.type( '/page' );
	await expect(
		editor.canvas.getByRole( 'option', { name: 'Page', exact: true } )
	).toBeVisible();
	await page.keyboard.press( 'Enter' );
	await page.waitForFunction(
		( id ) => {
			const current = window.wp?.data
				?.select( 'core/editor' )
				?.getCurrentPostId?.();
			return current && current !== id;
		},
		parentId,
		{ timeout: 15_000 }
	);
	return page.evaluate( () =>
		window.wp.data.select( 'core/editor' ).getCurrentPostId()
	);
}

test.describe( 'Page block', () => {
	test( 'creates a child page, links to it, and opens it', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		let parent;
		let childId;
		try {
			parent = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'E2E Child Page Parent',
					status: 'private',
					content: '',
				},
			} );
			await openDocument( { admin, page }, parent.id );

			// The new page opens with its title ready to type into.
			childId = await insertPage( { editor, page }, parent.id );
			const child = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ childId }`,
				params: { context: 'edit' },
			} );
			expect( child.parent ).toBe( parent.id );

			await waitForDocument( page, childId );
			await expect(
				editor.canvas.locator( '[data-type="core/post-title"]' )
			).toBeFocused();
			await page.keyboard.type( 'Meeting notes' );
			await expect(
				editor.canvas.locator( '[data-type="core/post-title"]' )
			).toHaveText( 'Meeting notes' );

			// The parent kept a mention of the child.
			await expect
				.poll( () => savedContent( requestUtils, parent.id ) )
				.toContain( `data-crtxt-mention="${ childId }"` );

			// Back on the parent, the link shows the child's new title.
			await expect
				.poll( async () => {
					const saved = await requestUtils.rest( {
						path: `/wp/v2/crtxt_documents/${ childId }`,
						params: { context: 'edit' },
					} );
					return saved.title.raw;
				} )
				.toBe( 'Meeting notes' );
			await openDocument( { admin, page }, parent.id );
			await expect(
				editor.canvas.locator( `a[data-crtxt-mention="${ childId }"]` )
			).toContainText( 'Meeting notes' );
		} finally {
			await deleteIfCreated( requestUtils, childId );
			await deleteIfCreated( requestUtils, parent?.id );
		}
	} );

	test( 'keeps the link when creating the page outlasts an autosave', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		let parent;
		let ids = [];
		try {
			parent = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'E2E Slow Child Page Parent',
					status: 'private',
					content: '',
				},
			} );
			await openDocument( { admin, page }, parent.id );

			// Hold the create past the 800 ms autosave, so the block is saved
			// before its page exists.
			await page.route( /crtxt_documents(\?|$)/, async ( route ) => {
				if ( route.request().method() === 'POST' ) {
					await new Promise( ( resolve ) =>
						setTimeout( resolve, 2500 )
					);
				}
				await route.continue();
			} );

			await insertPage( { editor, page }, parent.id );
			ids = await childIds( requestUtils, parent.id );
			expect( ids ).toHaveLength( 1 );

			await expect
				.poll( () => savedContent( requestUtils, parent.id ) )
				.toContain( `data-crtxt-mention="${ ids[ 0 ] }"` );
			expect(
				await savedContent( requestUtils, parent.id )
			).not.toContain( 'wp:cortext/page' );
		} finally {
			for ( const id of ids ) {
				await deleteIfCreated( requestUtils, id );
			}
			await deleteIfCreated( requestUtils, parent?.id );
		}
	} );

	test( 'a saved Page block stays out of the way instead of creating a page', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		let parent;
		try {
			parent = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'E2E Saved Page Block',
					status: 'private',
					content:
						'<!-- wp:paragraph --><p>Before</p><!-- /wp:paragraph --><!-- wp:cortext/page /-->',
				},
			} );
			await openDocument( { admin, page }, parent.id );

			await expect(
				editor.canvas.locator( '[data-type="cortext/page"]' )
			).toHaveCount( 0 );
			expect( await childIds( requestUtils, parent.id ) ).toEqual( [] );
			expect(
				await page.evaluate( () =>
					window.wp.data.select( 'core/editor' ).getCurrentPostId()
				)
			).toBe( parent.id );
		} finally {
			await deleteIfCreated( requestUtils, parent?.id );
		}
	} );

	test( 'is not offered in a collection row', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		let collection;
		let row;
		try {
			collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'E2E Child Page Collection',
					status: 'private',
					cortext_collection: true,
				},
			} );
			row = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'E2E Child Page Row',
					status: 'private',
					cortext_trait: collection.id,
				},
			} );
			await openDocument( { admin, page }, row.id );

			// Rows can't have child pages, so the slash menu leaves Page out.
			await editor.canvas
				.locator( '[data-type="core/paragraph"]' )
				.last()
				.click();
			await page.keyboard.type( '/call' );
			await expect(
				editor.canvas.getByRole( 'option', { name: 'Callout' } ).first()
			).toBeVisible();
			for ( let i = 0; i < 4; i++ ) {
				await page.keyboard.press( 'Backspace' );
			}
			await page.keyboard.type( 'page' );
			await expect(
				editor.canvas.getByRole( 'option', {
					name: 'Page',
					exact: true,
				} )
			).toHaveCount( 0 );
		} finally {
			await deleteIfCreated( requestUtils, row?.id );
			await deleteIfCreated( requestUtils, collection?.id );
		}
	} );
} );
