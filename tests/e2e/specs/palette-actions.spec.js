/**
 * E2E coverage for running document actions from the command palette.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );
const { setColorScheme } = require( '../utils' );

const SEARCH_PLACEHOLDER = 'Search or run a command';

const COVER_PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAGklEQVR42mP8z8BQz0AEYBxVSFUBAAAcZgP9vyv3NwAAAABJRU5ErkJggg==',
	'base64'
);

async function createPage( requestUtils, data ) {
	return requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: { status: 'private', ...data },
	} );
}

async function deletePage( requestUtils, page ) {
	if ( ! page?.id ) {
		return;
	}
	// Archived documents refuse writes, deleting included.
	try {
		await requestUtils.rest( {
			method: 'POST',
			path: `/cortext/v1/documents/${ page.id }/unarchive`,
		} );
	} catch {
		// Not archived.
	}
	try {
		await requestUtils.rest( {
			method: 'DELETE',
			path: `/wp/v2/crtxt_documents/${ page.id }`,
			params: { force: true },
		} );
	} catch {
		// Cleanup is best effort.
	}
}

async function uploadImage( requestUtils, document, name ) {
	return requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/media',
		multipart: {
			file: { name, mimeType: 'image/png', buffer: COVER_PNG },
			post: String( document.id ),
		},
	} );
}

async function openCollection( admin, page, fixture ) {
	const { collection, row } = fixture;
	await admin.visitAdminPage(
		'admin.php',
		`page=cortext&p=/${ collection.slug }-${ collection.id }`
	);
	await expect(
		page
			.frameLocator( '[name="editor-canvas"]' )
			.locator( '.dataviews-view-table' )
			.getByText( row.title.rendered )
	).toBeVisible( { timeout: 15000 } );
}

async function deleteCollection( requestUtils, fixture ) {
	if ( ! fixture ) {
		return;
	}
	const record = await getPage( requestUtils, fixture.collection.id ).catch(
		() => null
	);
	for ( const id of new Set( [
		...fixture.fieldIds,
		...( record?.meta?.cortext_fields ?? [] ).map( Number ),
	] ) ) {
		try {
			await requestUtils.rest( {
				method: 'DELETE',
				path: `/wp/v2/crtxt_fields/${ id }`,
				params: { force: true },
			} );
		} catch {
			// Cleanup is best effort.
		}
	}
	await deletePage( requestUtils, fixture.row );
	await deletePage( requestUtils, fixture.collection );
}

async function createCollection( requestUtils, title ) {
	const collection = await createPage( requestUtils, { title } );
	const stage = await requestUtils.rest( {
		method: 'POST',
		path: `/cortext/v1/collections/${ collection.id }/fields`,
		data: {
			title: 'Stage',
			type: 'select',
			options: [ { value: 'idea', label: 'Idea' } ],
		},
	} );
	const row = await createPage( requestUtils, {
		title: `${ title } row`,
		cortext_trait: collection.id,
	} );
	return { collection, row, fieldIds: [ stage.id ] };
}

async function getPage( requestUtils, id ) {
	return requestUtils.rest( {
		path: `/wp/v2/crtxt_documents/${ id }`,
		params: { context: 'edit' },
	} );
}

async function openDocument( admin, page, document ) {
	await admin.visitAdminPage(
		'admin.php',
		`page=cortext&p=/${ document.slug }-${ document.id }`
	);
	await expect( page.locator( '.cortext-root' ) ).toBeVisible( {
		timeout: 15000,
	} );
	// The palette offers the document's actions once its record loads, and
	// the editor shows the title from that same record.
	await expect(
		page
			.frameLocator( '[name="editor-canvas"]' )
			.locator( '.wp-block-post-title' )
	).toHaveText( document.title.raw, { timeout: 15000 } );
}

async function openPalette( page ) {
	// The keyboard shortcut uses this same bridge but is flaky in headless
	// Chromium, so dispatch the event directly.
	await page.evaluate( () => {
		window.dispatchEvent( new Event( 'cortext:open-command-palette' ) );
	} );
	await expect( page.getByPlaceholder( SEARCH_PLACEHOLDER ) ).toBeVisible( {
		timeout: 5000,
	} );
}

// ID of the document the app shows, from the `p` query arg.
async function openedId( page ) {
	const path = await page.evaluate(
		() => new URL( window.location.href ).searchParams.get( 'p' ) || ''
	);
	return Number( path.match( /(\d+)$/ )?.[ 1 ] ?? 0 );
}

async function runFromPalette( page, search, option ) {
	await openPalette( page );
	await page.getByPlaceholder( SEARCH_PLACEHOLDER ).fill( search );
	await expect(
		page.getByRole( 'option', { name: option } )
	).toHaveAttribute( 'aria-selected', 'true' );
	await page.keyboard.press( 'Enter' );
}

test.describe( 'Command palette actions', () => {
	test( 'typing "archive" archives the open page, like the menu', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		let document;

		try {
			document = await createPage( requestUtils, {
				title: `Palette archive ${ suffix }`,
			} );
			await openDocument( admin, page, document );

			await openPalette( page );
			await page.getByPlaceholder( SEARCH_PLACEHOLDER ).fill( 'archive' );
			await expect(
				page.getByRole( 'option', { name: /^Archive/ } )
			).toHaveAttribute( 'aria-selected', 'true' );
			await page.keyboard.press( 'Enter' );

			await expect(
				page.locator( '.components-snackbar', {
					hasText: 'Document archived.',
				} )
			).toBeVisible();
			await expect
				.poll(
					async () =>
						( await getPage( requestUtils, document.id ) ).status
				)
				.toBe( 'crtxt_archived' );
		} finally {
			await deletePage( requestUtils, document );
		}
	} );

	test( '"Move to…" picks the new parent without leaving the palette', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		let parent;
		let document;

		try {
			parent = await createPage( requestUtils, {
				title: `Palette destination ${ suffix }`,
			} );
			document = await createPage( requestUtils, {
				title: `Palette moved ${ suffix }`,
			} );
			await openDocument( admin, page, document );

			await openPalette( page );
			const input = page.getByPlaceholder( SEARCH_PLACEHOLDER );
			await input.fill( 'Move to' );
			await page.getByRole( 'option', { name: /^Move to…/ } ).click();

			const destinationSearch = page.getByPlaceholder(
				'Search for a document to move it into'
			);
			await expect( destinationSearch ).toBeFocused();
			await destinationSearch.fill( `Palette destination ${ suffix }` );
			await expect(
				page.getByRole( 'option', {
					name: `Palette destination ${ suffix }`,
				} )
			).toHaveAttribute( 'aria-selected', 'true' );
			await page.keyboard.press( 'Enter' );

			await expect(
				page.locator( '.components-snackbar', {
					hasText: 'Document moved.',
				} )
			).toBeVisible();
			await expect
				.poll(
					async () =>
						( await getPage( requestUtils, document.id ) ).parent
				)
				.toBe( parent.id );
			// The parent was closed in the sidebar, and opens to show it.
			await expect(
				page
					.locator(
						'[data-sidebar-section="pages"] .cortext-sidebar__node',
						{ hasText: `Palette destination ${ suffix }` }
					)
					.locator( '.cortext-sidebar__children' )
					.getByText( `Palette moved ${ suffix }` )
			).toBeVisible();
		} finally {
			await deletePage( requestUtils, document );
			await deletePage( requestUtils, parent );
		}
	} );

	test( 'renames the open page and still finds documents by name', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		let document;

		try {
			document = await createPage( requestUtils, {
				title: `Palette rename ${ suffix }`,
			} );
			await openDocument( admin, page, document );

			await openPalette( page );
			await page.getByPlaceholder( SEARCH_PLACEHOLDER ).fill( 'Rename' );
			await expect(
				page.getByRole( 'option', { name: /^Rename…/ } )
			).toHaveAttribute( 'aria-selected', 'true' );
			await page.keyboard.press( 'Enter' );
			const titleInput = page.getByPlaceholder( 'New title' );
			await expect( titleInput ).toHaveValue(
				`Palette rename ${ suffix }`
			);
			await titleInput.fill( `Palette renamed ${ suffix }` );
			await page.keyboard.press( 'Enter' );

			await expect
				.poll(
					async () =>
						( await getPage( requestUtils, document.id ) ).title.raw
				)
				.toBe( `Palette renamed ${ suffix }` );

			const renamed = page.locator( '.components-snackbar', {
				hasText: 'Document renamed.',
			} );
			await renamed.getByRole( 'button', { name: 'Undo' } ).click();
			await expect
				.poll(
					async () =>
						( await getPage( requestUtils, document.id ) ).title.raw
				)
				.toBe( `Palette rename ${ suffix }` );
			await renamed.getByRole( 'button', { name: 'Undo' } ).click();
			await expect
				.poll(
					async () =>
						( await getPage( requestUtils, document.id ) ).title.raw
				)
				.toBe( `Palette renamed ${ suffix }` );

			await openPalette( page );
			await page
				.getByPlaceholder( SEARCH_PLACEHOLDER )
				.fill( `Palette renamed ${ suffix }` );
			await expect(
				page.getByRole( 'option', {
					name: `Palette renamed ${ suffix }`,
				} )
			).toBeVisible( { timeout: 5000 } );
		} finally {
			await deletePage( requestUtils, document );
		}
	} );

	test( 'duplicates, locks and favorites the open page', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		const title = `Palette more ${ suffix }`;
		let document;
		let copy;

		const runAction = ( search, option ) =>
			runFromPalette( page, search, option );
		const snackbar = ( hasText ) =>
			page.locator( '.components-snackbar', { hasText } );

		try {
			document = await createPage( requestUtils, { title } );
			await openDocument( admin, page, document );

			await runAction( 'Lock', /^Lock/ );
			await expect(
				page.locator( '.components-snackbar', {
					hasText: 'Document locked.',
				} )
			).toBeVisible();
			await expect
				.poll(
					async () =>
						( await getPage( requestUtils, document.id ) )
							.cortext_frozen
				)
				.toBeTruthy();
			await runAction( 'Unlock', /^Unlock/ );
			await expect
				.poll(
					async () =>
						( await getPage( requestUtils, document.id ) )
							.cortext_frozen
				)
				.toBeFalsy();

			await runAction( 'Add to favorites', /^Add to favorites/ );
			await expect
				.poll( async () =>
					(
						await requestUtils.rest( {
							path: '/cortext/v1/favorites',
						} )
					).favorites.map( ( favorite ) => favorite.id )
				)
				.toContain( document.id );
			await expect( snackbar( 'Added to favorites.' ) ).toBeVisible();
			await runAction(
				'Remove from favorites',
				/^Remove from favorites/
			);
			await expect
				.poll( async () =>
					(
						await requestUtils.rest( {
							path: '/cortext/v1/favorites',
						} )
					).favorites.map( ( favorite ) => favorite.id )
				)
				.not.toContain( document.id );
			await snackbar( 'Removed from favorites.' )
				.getByRole( 'button', { name: 'Undo' } )
				.click();
			await expect( snackbar( 'Added to favorites.' ) ).toBeVisible();

			await runAction( 'Duplicate', /^Duplicate/ );
			await expect
				.poll( () =>
					page.evaluate(
						() =>
							new URL( window.location.href ).searchParams.get(
								'p'
							) || ''
					)
				)
				.not.toContain( `-${ document.id }` );
			const copyId = Number(
				(
					await page.evaluate( () =>
						new URL( window.location.href ).searchParams.get( 'p' )
					)
				).match( /(\d+)$/ )[ 1 ]
			);
			copy = await getPage( requestUtils, copyId );

			// Undoing it trashes the copy and goes back to the original.
			await snackbar( 'Document duplicated.' )
				.getByRole( 'button', { name: 'Undo' } )
				.click();
			await expect.poll( () => openedId( page ) ).toBe( document.id );
			expect( ( await getPage( requestUtils, copyId ) ).status ).toBe(
				'trash'
			);
		} finally {
			await deletePage( requestUtils, copy );
			await deletePage( requestUtils, document );
		}
	} );

	test( 'copies the link to the open page', async ( {
		admin,
		context,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		let document;

		try {
			await context.grantPermissions( [
				'clipboard-read',
				'clipboard-write',
			] );
			document = await createPage( requestUtils, {
				title: `Palette link ${ suffix }`,
			} );
			await openDocument( admin, page, document );

			await runFromPalette( page, 'Copy link', /^Copy link/ );

			await expect(
				page.locator( '.components-snackbar', {
					hasText: 'Link copied.',
				} )
			).toBeVisible();
			const link = new URL(
				await page.evaluate( () => navigator.clipboard.readText() )
			);
			expect( link.searchParams.get( 'page' ) ).toBe( 'cortext' );
			expect( link.searchParams.get( 'p' ) ).toBe(
				`/${ document.slug }-${ document.id }`
			);
		} finally {
			await deletePage( requestUtils, document );
		}
	} );

	test( 'creates a collection and adds a document to it', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		let document;
		let collection;
		let row;

		try {
			document = await createPage( requestUtils, {
				title: `Palette start ${ suffix }`,
			} );
			await openDocument( admin, page, document );

			await runFromPalette( page, 'New collection', /^New collection…/ );
			const collectionTitle = page.getByPlaceholder(
				'Title of the new collection'
			);
			await expect( collectionTitle ).toBeFocused();
			await collectionTitle.fill( `Palette books ${ suffix }` );
			await expect(
				page.getByRole( 'option', {
					name: `Create “Palette books ${ suffix }”`,
				} )
			).toHaveAttribute( 'aria-selected', 'true' );
			await page.keyboard.press( 'Enter' );

			await expect.poll( () => openedId( page ) ).not.toBe( document.id );
			collection = await getPage( requestUtils, await openedId( page ) );
			expect( collection.title.raw ).toBe( `Palette books ${ suffix }` );
			expect( collection.cortext_defines_trait ).toBe( true );
			expect( collection.parent ).toBe( 0 );
			await expect(
				page
					.frameLocator( '[name="editor-canvas"]' )
					.locator( '.wp-block-post-title' )
			).toHaveText( `Palette books ${ suffix }`, { timeout: 15000 } );

			await runFromPalette(
				page,
				'Add a document to',
				/^Add a document to “Palette books/
			);
			await page
				.getByPlaceholder( 'Title of the new document' )
				.fill( `Palette novel ${ suffix }` );
			await expect(
				page.getByRole( 'option', {
					name: `Create “Palette novel ${ suffix }”`,
				} )
			).toHaveAttribute( 'aria-selected', 'true' );
			await page.keyboard.press( 'Enter' );

			await expect
				.poll( () => openedId( page ) )
				.not.toBe( collection.id );
			row = await getPage( requestUtils, await openedId( page ) );
			expect( row.title.raw ).toBe( `Palette novel ${ suffix }` );
			expect( row.cortext_in_tree ).toBe( false );
			const rows = await requestUtils.rest( {
				path: `/cortext/v1/rows?trait=${ collection.id }`,
			} );
			expect( rows.rows.map( ( entry ) => entry.id ) ).toContain(
				row.id
			);
		} finally {
			await deletePage( requestUtils, row );
			await deletePage( requestUtils, collection );
			await deletePage( requestUtils, document );
		}
	} );

	test( 'restores the open document from Trash', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		let document;

		try {
			document = await createPage( requestUtils, {
				title: `Palette restore ${ suffix }`,
			} );
			await requestUtils.rest( {
				method: 'DELETE',
				path: `/wp/v2/crtxt_documents/${ document.id }`,
			} );
			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/trash/${ document.id }`
			);
			await expect(
				page
					.frameLocator( '[name="editor-canvas"]' )
					.locator( '.wp-block-post-title' )
			).toHaveText( document.title.raw, { timeout: 15000 } );

			await runFromPalette( page, 'Restore', /^Restore/ );

			await expect(
				page.locator( '.components-snackbar', {
					hasText: 'Document restored as private.',
				} )
			).toBeVisible();
			await expect
				.poll(
					async () =>
						( await getPage( requestUtils, document.id ) ).status
				)
				.toBe( 'private' );
		} finally {
			await deletePage( requestUtils, document );
		}
	} );

	test( 'goes places and changes the color scheme and the sidebar', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		await admin.visitAdminPage( 'admin.php', 'page=cortext' );
		const root = page.locator( '#cortext-root' );
		await expect( root ).toBeVisible( { timeout: 15000 } );

		// Places only show up while searching.
		await openPalette( page );
		await expect( page.getByRole( 'option' ).first() ).toBeVisible();
		await expect(
			page.getByRole( 'option', { name: /^Go to Trash/ } )
		).toHaveCount( 0 );
		await page.keyboard.press( 'Escape' );
		await expect(
			page.getByPlaceholder( SEARCH_PLACEHOLDER )
		).toBeHidden();

		// The choice is saved to the account, so it's put back at the end.
		const html = page.locator( 'html' );
		try {
			await runFromPalette( page, 'dark mode', /^Color scheme: Dark/ );
			await expect( html ).toHaveAttribute(
				'data-cortext-scheme',
				'dark'
			);
			await runFromPalette( page, 'light mode', /^Color scheme: Light/ );
			await expect( html ).toHaveAttribute(
				'data-cortext-scheme',
				'light'
			);
			await runFromPalette(
				page,
				'system',
				/^Color scheme: Match system/
			);
			await openPalette( page );
			await page.getByPlaceholder( SEARCH_PLACEHOLDER ).fill( 'theme' );
			await expect(
				page.getByRole( 'option', { name: /^Color scheme/ } )
			).toHaveCount( 3 );
			await expect(
				page.getByRole( 'option', {
					name: 'Color scheme: Match system (current)',
				} )
			).toBeVisible();
			await page.keyboard.press( 'Escape' );
		} finally {
			await setColorScheme( requestUtils, 'auto' );
		}

		await runFromPalette( page, 'Collapse sidebar', /^Collapse sidebar/ );
		await expect( root ).toHaveAttribute(
			'data-sidebar-collapsed',
			'true'
		);

		// Trash lists its documents in the sidebar, so it opens the sidebar.
		await runFromPalette( page, 'Go to Trash', /^Go to Trash/ );
		await expect
			.poll( () =>
				page.evaluate( () =>
					new URL( window.location.href ).searchParams.get( 'p' )
				)
			)
			.toBe( '/trash' );
		await expect( root ).toHaveAttribute(
			'data-sidebar-collapsed',
			'false'
		);
		await expect(
			page.locator( '.cortext-sidebar__views[data-mode="trash"]' )
		).toBeVisible();

		await runFromPalette( page, 'Go to Settings', /^Go to Settings/ );
		await expect(
			page.locator( '.cortext-sidebar__views[data-mode="settings"]' )
		).toBeVisible();
	} );

	test( 'goes back to the open document from Trash opened in the palette', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		let document;

		try {
			document = await createPage( requestUtils, {
				title: `Palette back ${ suffix }`,
			} );
			await openDocument( admin, page, document );

			await runFromPalette( page, 'Go to Trash', /^Go to Trash/ );
			await expect(
				page.locator( '.cortext-sidebar__views[data-mode="trash"]' )
			).toBeVisible();

			await page
				.locator( '.cortext-sidebar__lifecycle' )
				.getByRole( 'button', { name: 'Back' } )
				.click();
			await expect
				.poll( () =>
					page.evaluate(
						() =>
							new URL( window.location.href ).searchParams.get(
								'p'
							) || ''
					)
				)
				.toContain( `-${ document.id }` );
		} finally {
			await deletePage( requestUtils, document );
		}
	} );
	test( 'publishes the open page with the collection it shows, copies its public link and unpublishes it', async ( {
		admin,
		context,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		let collection;
		let document;

		try {
			await context.grantPermissions( [
				'clipboard-read',
				'clipboard-write',
			] );
			collection = await createPage( requestUtils, {
				title: `Palette shown ${ suffix }`,
				cortext_collection: true,
			} );
			document = await createPage( requestUtils, {
				title: `Palette publish ${ suffix }`,
				content: `<!-- wp:cortext/data-view {"collectionId":${ collection.id }} /-->`,
			} );
			await openDocument( admin, page, document );

			await runFromPalette( page, 'Publish', /^Publish/ );
			await expect(
				page.locator( '.components-snackbar', {
					hasText:
						'Document published, along with 1 collection it shows.',
				} )
			).toBeVisible();
			await expect
				.poll(
					async () =>
						( await getPage( requestUtils, document.id ) ).status
				)
				.toBe( 'publish' );
			expect(
				( await getPage( requestUtils, collection.id ) ).status
			).toBe( 'publish' );

			await runFromPalette(
				page,
				'Copy public link',
				/^Copy public link/
			);
			await expect(
				page.locator( '.components-snackbar', {
					hasText: 'Public link copied.',
				} )
			).toBeVisible();
			expect(
				await page.evaluate( () => navigator.clipboard.readText() )
			).toBe( ( await getPage( requestUtils, document.id ) ).link );

			await runFromPalette( page, 'Unpublish', /^Unpublish/ );
			await expect(
				page.locator( '.components-snackbar', {
					hasText: 'Document unpublished.',
				} )
			).toBeVisible();
			await expect
				.poll(
					async () =>
						( await getPage( requestUtils, document.id ) ).status
				)
				.toBe( 'private' );
			expect(
				( await getPage( requestUtils, collection.id ) ).status
			).toBe( 'publish' );
		} finally {
			await deletePage( requestUtils, document );
			await deletePage( requestUtils, collection );
		}
	} );

	test( "doesn't publish a page that shows an archived collection", async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		let collection;
		let document;

		try {
			collection = await createPage( requestUtils, {
				title: `Palette archived shown ${ suffix }`,
				cortext_collection: true,
			} );
			await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/documents/${ collection.id }/archive`,
			} );
			document = await createPage( requestUtils, {
				title: `Palette refused ${ suffix }`,
				content: `<!-- wp:cortext/data-view {"collectionId":${ collection.id }} /-->`,
			} );
			await openDocument( admin, page, document );

			await runFromPalette( page, 'Publish', /^Publish/ );
			await expect(
				page.locator( '.components-snackbar', {
					hasText:
						"Couldn't publish this document because it references an archived collection.",
				} )
			).toBeVisible();
			expect(
				( await getPage( requestUtils, document.id ) ).status
			).toBe( 'private' );
		} finally {
			await deletePage( requestUtils, document );
			await deletePage( requestUtils, collection );
		}
	} );
	test( 'adds and removes an icon and a cover', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		const canvas = page.frameLocator( '[name="editor-canvas"]' );
		let document;
		let image;

		try {
			document = await createPage( requestUtils, {
				title: `Palette identity ${ suffix }`,
			} );
			image = await uploadImage(
				requestUtils,
				document,
				`palette-cover-${ suffix }.png`
			);
			await openDocument( admin, page, document );

			await openPalette( page );
			await page
				.getByPlaceholder( SEARCH_PLACEHOLDER )
				.fill( 'Add icon' );
			await page.getByRole( 'option', { name: /^Add icon…/ } ).click();
			const emojiSearch = page.getByPlaceholder( 'Search emoji' );
			await expect( emojiSearch ).toBeFocused();
			await emojiSearch.fill( 'rocket' );
			await expect(
				page.getByRole( 'option', { name: 'Rocket' } )
			).toHaveAttribute( 'aria-selected', 'true' );
			await page.keyboard.press( 'Enter' );

			await expect(
				page.locator( '.components-snackbar', {
					hasText: 'Icon changed.',
				} )
			).toBeVisible();
			await expect
				.poll(
					async () =>
						( await getPage( requestUtils, document.id ) ).meta
							.cortext_document_icon
				)
				.toBe( '{"type":"emoji","value":"🚀"}' );
			await expect(
				canvas.locator( '.cortext-document-icon-block' )
			).toContainText( '🚀' );

			await openPalette( page );
			await page
				.getByPlaceholder( SEARCH_PLACEHOLDER )
				.fill( 'Add cover' );
			await page.getByRole( 'option', { name: /^Add cover…/ } ).click();
			const imageSearch = page.getByPlaceholder( 'Search images' );
			await expect( imageSearch ).toBeFocused();
			await imageSearch.fill( `palette-cover-${ suffix }` );
			await expect(
				page.getByRole( 'option', {
					name: `palette-cover-${ suffix }`,
				} )
			).toHaveAttribute( 'aria-selected', 'true' );
			await page.keyboard.press( 'Enter' );

			await expect(
				page.locator( '.components-snackbar', {
					hasText: 'Cover changed.',
				} )
			).toBeVisible();
			await expect
				.poll(
					async () =>
						( await getPage( requestUtils, document.id ) )
							.featured_media
				)
				.toBe( image.id );
			await expect(
				canvas.locator( '.cortext-document-cover-block__image' )
			).toBeVisible();

			await runFromPalette( page, 'Remove icon', /^Remove icon/ );
			await expect
				.poll(
					async () =>
						( await getPage( requestUtils, document.id ) ).meta
							.cortext_document_icon
				)
				.toBe( '' );
			await expect(
				canvas.locator( '.cortext-document-icon-block' )
			).toHaveCount( 0 );

			await runFromPalette( page, 'Remove cover', /^Remove cover/ );
			await expect
				.poll(
					async () =>
						( await getPage( requestUtils, document.id ) )
							.featured_media
				)
				.toBe( 0 );
			await expect(
				canvas.locator( '.cortext-document-cover-block' )
			).toHaveCount( 0 );
		} finally {
			await deletePage( requestUtils, document );
			if ( image?.id ) {
				await requestUtils.deleteMedia( image.id );
			}
		}
	} );

	test( 'offers no icon or cover changes on a locked page', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		let document;

		try {
			document = await createPage( requestUtils, {
				title: `Palette locked identity ${ suffix }`,
			} );
			await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/documents/${ document.id }/freeze`,
			} );
			await openDocument( admin, page, document );

			// Unlock shows up once the document's actions are registered.
			await openPalette( page );
			const input = page.getByPlaceholder( SEARCH_PLACEHOLDER );
			await input.fill( 'Unlock' );
			await expect(
				page.getByRole( 'option', { name: /^Unlock/ } )
			).toBeVisible();
			await input.fill( 'Add icon' );
			await expect(
				page.getByRole( 'option', { name: /^Add icon…/ } )
			).toHaveCount( 0 );
			await input.fill( 'Add cover' );
			await expect(
				page.getByRole( 'option', { name: /^Add cover…/ } )
			).toHaveCount( 0 );
		} finally {
			await requestUtils
				.rest( {
					method: 'POST',
					path: `/cortext/v1/documents/${ document?.id }/unfreeze`,
				} )
				.catch( () => {} );
			await deletePage( requestUtils, document );
		}
	} );
	test( 'adds a property to the open collection', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		const canvas = page.frameLocator( '[name="editor-canvas"]' );
		let fixture;

		try {
			fixture = await createCollection(
				requestUtils,
				`Palette collection ${ suffix }`
			);
			await openCollection( admin, page, fixture );

			await runFromPalette( page, 'Add a property', /^Add a property…/ );
			const nameInput = page.getByPlaceholder(
				'Name of the new property'
			);
			await expect( nameInput ).toBeFocused();
			await nameInput.fill( 'Budget' );
			await page
				.getByRole( 'option', { name: 'Number', exact: true } )
				.click();

			await expect(
				page.locator( '.components-snackbar', {
					hasText: 'Added “Budget”.',
				} )
			).toBeVisible();
			await expect(
				canvas.getByRole( 'columnheader', { name: /Budget/ } )
			).toBeVisible();
			const fieldIds = (
				await getPage( requestUtils, fixture.collection.id )
			).meta.cortext_fields.map( Number );
			expect( fieldIds ).toHaveLength( 2 );
			const budget = await requestUtils.rest( {
				path: `/wp/v2/crtxt_fields/${ fieldIds[ 1 ] }`,
				params: { context: 'edit' },
			} );
			expect( budget.title.raw ).toBe( 'Budget' );
			expect( budget.meta.type ).toBe( 'number' );
		} finally {
			await deleteCollection( requestUtils, fixture );
		}
	} );

	test( 'leaves out collection actions on a locked collection', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		let fixture;

		try {
			fixture = await createCollection(
				requestUtils,
				`Palette locked ${ suffix }`
			);
			await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/documents/${ fixture.collection.id }/freeze`,
			} );
			await openCollection( admin, page, fixture );

			// Unlock shows once the record loads; adding a property doesn't.
			await openPalette( page );
			const input = page.getByPlaceholder( SEARCH_PLACEHOLDER );
			await input.fill( 'Unlock' );
			await expect(
				page.getByRole( 'option', { name: /^Unlock/ } )
			).toBeVisible();
			await input.fill( 'Add a property' );
			await expect(
				page.getByRole( 'option', { name: /^Add a property/ } )
			).toHaveCount( 0 );
		} finally {
			if ( fixture ) {
				await requestUtils.rest( {
					method: 'POST',
					path: `/cortext/v1/documents/${ fixture.collection.id }/unfreeze`,
				} );
			}
			await deleteCollection( requestUtils, fixture );
		}
	} );
} );
