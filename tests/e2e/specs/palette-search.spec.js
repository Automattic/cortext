/**
 * E2E coverage for searching pages and collection rows from the
 * command palette.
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
		// Cleanup is best effort.
	}
}

async function appPath( page ) {
	return page.evaluate(
		() => new URL( window.location.href ).searchParams.get( 'p' ) || '/'
	);
}

async function openPalette( page ) {
	// Wait for the shell to mount before dispatching the bridge event.
	await expect( page.locator( '.cortext-root' ) ).toBeVisible( {
		timeout: 15000,
	} );
	// The keyboard shortcut uses this same bridge but is flaky in headless
	// Chromium, so dispatch the event directly.
	await page.evaluate( () => {
		window.dispatchEvent( new Event( 'cortext:open-command-palette' ) );
	} );
	await expect(
		page.getByPlaceholder( 'Search or run a command' )
	).toBeVisible( { timeout: 5000 } );
}

test.describe( 'Command palette search', () => {
	test( 'finds a page by unique body text and navigates to it', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		const token = `palettetoken${ suffix }`;
		const pageTitle = `Palette search page ${ suffix }`;
		let seededPage;

		try {
			seededPage = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: pageTitle,
					status: 'private',
					content: `<!-- wp:paragraph --><p>${ token } body text.</p><!-- /wp:paragraph -->`,
				},
			} );

			await admin.visitAdminPage( 'admin.php', 'page=cortext' );

			await openPalette( page );
			await page
				.getByPlaceholder( 'Search or run a command' )
				.fill( token );

			const result = page.getByRole( 'option', { name: pageTitle } );
			await expect( result ).toBeVisible( { timeout: 5000 } );

			await result.click();

			await expect
				.poll( () => appPath( page ) )
				.toContain( `${ seededPage.id }` );
		} finally {
			await deleteIfCreated(
				requestUtils,
				seededPage && `/wp/v2/crtxt_documents/${ seededPage.id }`
			);
		}
	} );

	test( 'previews the first recent document on open', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		const seeded = [];

		try {
			// Recent leaves out the open document, so it takes two.
			for ( const title of [
				`Palette open ${ suffix }`,
				`Palette recent ${ suffix }`,
			] ) {
				seeded.push(
					await requestUtils.rest( {
						method: 'POST',
						path: '/wp/v2/crtxt_documents',
						data: { title, status: 'private' },
					} )
				);
			}
			const [ openPage, recentPage ] = seeded;
			await requestUtils.rest( {
				method: 'POST',
				path: '/cortext/v1/recents',
				data: { id: recentPage.id },
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ openPage.slug }-${ openPage.id }`
			);
			await expect(
				page
					.frameLocator( '[name="editor-canvas"]' )
					.getByText( openPage.title.raw )
			).toBeVisible( { timeout: 15000 } );

			await openPalette( page );

			await expect(
				page
					.getByRole( 'option' )
					.first()
					.locator( '.commands-command-menu__item-label' )
			).toHaveText( recentPage.title.raw );
			await expect(
				page.locator(
					'.cortext-command-palette__preview .cortext-command-palette__preview-title'
				)
			).toHaveText( recentPage.title.raw );
		} finally {
			for ( const document of seeded ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_documents/${ document.id }`
				);
			}
		}
	} );

	test( 'updates the preview when the highlighted result changes', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		const token = `palprev${ suffix }`;
		const bodyText = `Preview body for ${ token }.`;
		const seeded = [];
		const idsByTitle = {};
		let parent;

		try {
			// On an empty site the canvas opens the first top-level document
			// as home and loads it in full. Nest the seeded documents so the
			// preview has to load both itself. The parent's title leaves out
			// the token to stay out of the results.
			parent = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `Palette preview parent ${ suffix }`,
					status: 'private',
				},
			} );
			for ( const name of [ 'alpha', 'beta' ] ) {
				const title = `${ token } ${ name }`;
				const document = await requestUtils.rest( {
					method: 'POST',
					path: '/wp/v2/crtxt_documents',
					data: {
						title,
						status: 'private',
						parent: parent.id,
						content: `<!-- wp:paragraph --><p>${ bodyText }</p><!-- /wp:paragraph -->`,
					},
				} );
				seeded.push( document );
				idsByTitle[ title ] = document.id;
			}

			await admin.visitAdminPage( 'admin.php', 'page=cortext' );

			// The preview prefetches the listed documents in one request, so
			// moving the highlight needs no request of its own. Count only the
			// preview's single-document requests. Decode the URL because
			// plain permalinks send the route in `rest_route`.
			const recordRequests = [];
			const seededIds = seeded.map( ( document ) => document.id );
			page.on( 'request', ( request ) => {
				if ( request.method() !== 'GET' ) {
					return;
				}
				const url = decodeURIComponent( request.url() );
				const match = url.match( /crtxt_documents\/(\d+)/ );
				if (
					match &&
					url.includes( 'content.raw' ) &&
					seededIds.includes( Number( match[ 1 ] ) )
				) {
					recordRequests.push( Number( match[ 1 ] ) );
				}
			} );
			await openPalette( page );
			await page
				.getByPlaceholder( 'Search or run a command' )
				.fill( token );

			const options = page.getByRole( 'option' );
			await expect( options.first() ).toBeVisible( { timeout: 5000 } );

			const preview = page.locator( '.cortext-command-palette__preview' );
			const previewTitle = preview.locator(
				'.cortext-command-palette__preview-title'
			);
			await expect( preview ).toBeVisible();

			// The preview starts with the first highlighted result.
			const firstLabel = await options
				.first()
				.locator( '.commands-command-menu__item-label' )
				.innerText();
			await expect( previewTitle ).toHaveText( firstLabel );

			// BlockPreview renders the body inside an iframe.
			await expect(
				preview.frameLocator( 'iframe' ).getByText( bodyText )
			).toBeVisible( { timeout: 15000 } );

			const secondLabel = await options
				.nth( 1 )
				.locator( '.commands-command-menu__item-label' )
				.innerText();
			const secondId = idsByTitle[ secondLabel ];
			expect( secondId ).toBeDefined();
			// The first result can land before the prefetch, which then asks
			// only for the rest. Wait until the second one is stored, reading
			// the store rather than matching request URLs. `hasEntityRecord`
			// has no resolver, so the check itself fetches nothing.
			await page.waitForFunction(
				( id ) =>
					window.wp.data
						.select( 'core' )
						.hasEntityRecord( 'postType', 'crtxt_document', id, {
							_fields: 'id,content.raw,featured_media,modified',
						} ),
				secondId
			);
			const requestsBeforeMoving = recordRequests.length;
			await page.keyboard.press( 'ArrowDown' );

			await expect( previewTitle ).toHaveText( secondLabel );
			await expect(
				preview.frameLocator( 'iframe' ).getByText( bodyText )
			).toBeVisible( { timeout: 15000 } );

			// Going back to a document already previewed reuses the record.
			await page.keyboard.press( 'ArrowUp' );

			await expect( previewTitle ).toHaveText( firstLabel );
			await expect(
				preview.frameLocator( 'iframe' ).getByText( bodyText )
			).toBeVisible( { timeout: 15000 } );

			// Moving the highlight reused stored records, and no document was
			// fetched on its own twice.
			expect( recordRequests.slice( requestsBeforeMoving ) ).toEqual(
				[]
			);
			expect( new Set( recordRequests ).size ).toBe(
				recordRequests.length
			);

			// The preview stores a partial record. Opening the document must
			// still load the full one into the editor.
			await page.keyboard.press( 'Enter' );
			await expect(
				page
					.frameLocator( 'iframe[name="editor-canvas"]' )
					.getByText( bodyText )
			).toBeVisible( { timeout: 15000 } );
		} finally {
			for ( const document of seeded ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_documents/${ document.id }`
				);
			}
			await deleteIfCreated(
				requestUtils,
				parent && `/wp/v2/crtxt_documents/${ parent.id }`
			);
		}
	} );

	test( 'finds a row by title and navigates to the row itself', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		const rowToken = `palrow${ suffix }`;
		const collectionTitle = `Palette rows ${ suffix }`;
		const fixture = {};

		try {
			fixture.collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: collectionTitle,
					status: 'private',
					cortext_collection: true,
				},
			} );

			fixture.entry = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: rowToken,
					status: 'private',
					cortext_trait: fixture.collection.id,
				},
			} );

			await admin.visitAdminPage( 'admin.php', 'page=cortext' );

			await openPalette( page );
			await page
				.getByPlaceholder( 'Search or run a command' )
				.fill( rowToken );

			const result = page.getByRole( 'option', { name: rowToken } );
			await expect( result ).toBeVisible( { timeout: 5000 } );

			await result.click();

			await expect
				.poll( () => appPath( page ) )
				.toMatch( new RegExp( `[/-]${ fixture.entry.id }$` ) );
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( "shows a row's current property values in the preview", async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		const token = `palprop${ suffix }`;
		let collection;
		let field;
		let row;

		try {
			collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: { title: `Palette books ${ suffix }`, status: 'private' },
			} );
			field = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ collection.id }/fields`,
				data: { title: 'Author', type: 'text' },
			} );
			// The saved text says "Old author"; the property, changed outside
			// the editor, says "New author".
			row = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `${ token } row`,
					status: 'private',
					cortext_trait: collection.id,
					content: `<!-- wp:paragraph --><p>By <span class="cortext-property" data-crtxt-property="${ field.id }">Old author</span></p><!-- /wp:paragraph -->`,
					meta: { [ `field-${ field.id }` ]: 'New author' },
				},
			} );

			await admin.visitAdminPage( 'admin.php', 'page=cortext' );
			await openPalette( page );
			await page
				.getByPlaceholder( 'Search or run a command' )
				.fill( token );

			const body = page
				.locator( '.cortext-command-palette__preview' )
				.frameLocator( 'iframe' );
			await expect( body.locator( '.cortext-property' ) ).toHaveText(
				'New author',
				{ timeout: 15000 }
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

	test( "previews a collection's rows and a row's properties", async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		const token = `paltable${ suffix }`;
		const collectionTitle = `Palette shelf ${ suffix }`;
		const fixture = {};

		try {
			fixture.collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: collectionTitle,
					status: 'private',
					cortext_collection: true,
				},
			} );
			fixture.field = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
				data: { title: 'Author', type: 'text' },
			} );
			fixture.row = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `${ token } row`,
					status: 'private',
					cortext_trait: fixture.collection.id,
					meta: { [ `field-${ fixture.field.id }` ]: 'Ursula' },
				},
			} );
			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `${ token } page`,
					status: 'private',
					content: `<!-- wp:paragraph --><p>Reading list</p><!-- /wp:paragraph --><!-- wp:cortext/data-view {"collectionId":${ fixture.collection.id }} /-->`,
				},
			} );

			await admin.visitAdminPage( 'admin.php', 'page=cortext' );
			await openPalette( page );
			const search = page.getByPlaceholder( 'Search or run a command' );
			const preview = page.locator( '.cortext-command-palette__preview' );

			// A page shows the table it holds, named, with its rows.
			await search.fill( `${ token } page` );
			const table = preview.locator(
				'.cortext-command-palette__preview-table'
			);
			await expect(
				table.locator( '.cortext-command-palette__preview-table-title' )
			).toHaveText( collectionTitle, { timeout: 15000 } );
			await expect( table.getByText( `${ token } row` ) ).toBeVisible();
			await expect( table.getByText( 'Ursula' ) ).toBeVisible();

			// A row lists its properties under its title.
			await search.fill( `${ token } row` );
			const properties = preview.locator(
				'.cortext-command-palette__preview-properties'
			);
			await expect( properties ).toContainText( 'Author', {
				timeout: 15000,
			} );
			await expect( properties ).toContainText( 'Ursula' );
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.row && `/wp/v2/crtxt_documents/${ fixture.row.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );
} );
