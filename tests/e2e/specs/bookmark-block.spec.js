/**
 * E2E coverage for the bookmark card: pasting a link that can't be embedded
 * turns it into a card with the page's details, and the published page shows
 * the stored card.
 *
 * The oEmbed proxy and url-details endpoint are routed to fixtures, so the
 * test never reaches the network.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const ARTICLE_URL = 'https://www.example.com/articles/bookmark-fixture';
const DETAILS = {
	title: 'Bookmark fixture article',
	description: 'A page about bookmark cards.',
	image: 'https://www.example.com/og.png',
	icon: 'https://www.example.com/favicon.png',
};
// 1×1 transparent PNG.
const PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
	'base64'
);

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

// `detailsError` makes url-details fail with that REST error, e.g.
// `{ status: 404, code: 'no_response' }` when the linked page refused
// WordPress.
async function routeLinkFixtures( page, { detailsError } = {} ) {
	await page.route( /oembed\/1\.0\/proxy/, ( route ) =>
		route.fulfill( {
			status: 404,
			contentType: 'application/json',
			body: JSON.stringify( {
				code: 'oembed_invalid_url',
				message: 'Not Found',
				data: { status: 404 },
			} ),
		} )
	);
	await page.route( /wp-block-editor\/v1\/url-details/, ( route ) =>
		route.fulfill( {
			status: detailsError?.status ?? 200,
			contentType: 'application/json',
			body: JSON.stringify(
				detailsError
					? {
							code: detailsError.code,
							message: 'Failed',
							data: { status: detailsError.status },
					  }
					: DETAILS
			),
		} )
	);
	await page.route( /^https:\/\/www\.example\.com\/.*\.png$/, ( route ) =>
		route.fulfill( { status: 200, contentType: 'image/png', body: PNG } )
	);
}

async function openDocument( { admin, page }, docId, fixtures ) {
	await routeLinkFixtures( page, fixtures );
	await admin.visitAdminPage( 'admin.php', `page=cortext&p=/${ docId }` );
	await page.waitForFunction(
		( id ) =>
			window.wp?.data?.select( 'core/editor' )?.getCurrentPostId?.() ===
			id,
		docId,
		{ timeout: 15_000 }
	);
}

async function openDocumentAndPasteLink(
	{ admin, editor, page, pageUtils },
	docId,
	fixtures
) {
	await openDocument( { admin, page }, docId, fixtures );
	await editor.canvas
		.locator( '[data-type="core/paragraph"]' )
		.last()
		.click();
	pageUtils.setClipboardData( { plainText: ARTICLE_URL } );
	await pageUtils.pressKeys( 'primary+v' );
}

// Body blocks only: the document header blocks around the title are skipped.
function readBodyBlockNames( page ) {
	return page.evaluate( () => {
		const blocks = window.wp.data.select( 'core/block-editor' ).getBlocks();
		const titleIndex = blocks.findIndex(
			( block ) => block.name === 'core/post-title'
		);
		return blocks
			.slice( titleIndex + 1 )
			.map( ( block ) => block.name )
			.filter( ( name ) => ! name.startsWith( 'cortext/document-' ) );
	} );
}

function readBookmarks( page ) {
	return page.evaluate( () =>
		window.wp.data
			.select( 'core/block-editor' )
			.getBlocks()
			.filter( ( block ) => block.name === 'cortext/bookmark' )
			.map( ( block ) => block.attributes )
	);
}

test.describe( 'bookmark block', () => {
	test( 'turns a pasted link that cannot be embedded into a card', async ( {
		admin,
		editor,
		page,
		pageUtils,
		requestUtils,
	} ) => {
		let doc;
		try {
			doc = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'E2E Bookmark Page',
					status: 'publish',
					content: '',
				},
			} );
			await openDocumentAndPasteLink(
				{ admin, editor, page, pageUtils },
				doc.id
			);

			await expect
				.poll( () => readBookmarks( page ) )
				.toEqual( [
					{
						url: ARTICLE_URL,
						...DETAILS,
						siteName: 'example.com',
					},
				] );

			const card = editor.canvas.locator( '.cortext-bookmark' );
			await expect(
				card.locator( '.cortext-bookmark__title' )
			).toHaveText( DETAILS.title );
			await expect(
				card.locator( '.cortext-bookmark__site-name' )
			).toHaveText( 'example.com' );
			await expect(
				card.locator( '.cortext-bookmark__image img' )
			).toHaveAttribute( 'src', DETAILS.image );

			await page.evaluate( () =>
				window.wp.data.dispatch( 'core/editor' ).savePost()
			);
			await expect
				.poll( async () => {
					const saved = await requestUtils.rest( {
						path: `/wp/v2/crtxt_documents/${ doc.id }`,
						params: { context: 'edit' },
					} );
					return saved.content.raw.includes( 'wp:cortext/bookmark' );
				} )
				.toBe( true );

			await page.goto( `/cortext/${ doc.slug }/` );
			const publicCard = page.locator( '.cortext-bookmark' );
			await expect( publicCard ).toHaveAttribute( 'href', ARTICLE_URL );
			await expect(
				publicCard.locator( '.cortext-bookmark__title' )
			).toHaveText( DETAILS.title );
			await expect(
				publicCard.locator( '.cortext-bookmark__description' )
			).toHaveText( DETAILS.description );
		} finally {
			await deleteIfCreated(
				requestUtils,
				doc && `/wp/v2/crtxt_documents/${ doc.id }`
			);
		}
	} );

	test( 'undoes the pasted link in one step', async ( {
		admin,
		editor,
		page,
		pageUtils,
		requestUtils,
	} ) => {
		let doc;
		try {
			doc = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'E2E Bookmark Undo Page',
					status: 'private',
					content: '',
				},
			} );
			await openDocumentAndPasteLink(
				{ admin, editor, page, pageUtils },
				doc.id
			);
			await expect
				.poll( () => readBodyBlockNames( page ) )
				.toEqual( [ 'cortext/bookmark' ] );
			await expect
				.poll( async () => ( await readBookmarks( page ) )[ 0 ]?.title )
				.toBe( DETAILS.title );

			// Cortext doesn't bind Cmd+Z for selected blocks yet, so run the
			// editor's undo directly.
			await page.evaluate( () =>
				window.wp.data.dispatch( 'core/editor' ).undo()
			);

			await expect
				.poll( () => readBodyBlockNames( page ) )
				.toEqual( [ 'core/paragraph' ] );
		} finally {
			await deleteIfCreated(
				requestUtils,
				doc && `/wp/v2/crtxt_documents/${ doc.id }`
			);
		}
	} );

	test( 'keeps the embed when WordPress cannot load the link details', async ( {
		admin,
		editor,
		page,
		pageUtils,
		requestUtils,
	} ) => {
		let doc;
		try {
			doc = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'E2E Bookmark Offline Page',
					status: 'private',
					content: '',
				},
			} );
			const detailsRequest = page.waitForResponse( /url-details/ );
			await openDocumentAndPasteLink(
				{ admin, editor, page, pageUtils },
				doc.id,
				{
					detailsError: {
						status: 500,
						code: 'internal_server_error',
					},
				}
			);
			await detailsRequest;

			await expect
				.poll( () => readBodyBlockNames( page ) )
				.toEqual( [ 'core/embed' ] );
			await expect(
				editor.canvas.getByRole( 'button', { name: 'Try again' } )
			).toBeVisible();
		} finally {
			await deleteIfCreated(
				requestUtils,
				doc && `/wp/v2/crtxt_documents/${ doc.id }`
			);
		}
	} );

	test( 'shows the link form again when undo clears the link', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		let doc;
		try {
			doc = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'E2E Bookmark Form Page',
					status: 'private',
					content: '',
				},
			} );
			await openDocument( { admin, page }, doc.id );
			await editor.canvas
				.locator( '[data-type="core/paragraph"]' )
				.last()
				.click();
			await page.keyboard.type( '/bookmark' );
			await expect(
				editor.canvas.getByRole( 'option', {
					name: 'Bookmark',
					exact: true,
				} )
			).toBeVisible();
			await page.keyboard.press( 'Enter' );

			const form = editor.canvas.locator(
				'.cortext-bookmark-placeholder__form'
			);
			await form.getByRole( 'textbox' ).fill( ARTICLE_URL );
			await form
				.getByRole( 'button', { name: 'Create bookmark' } )
				.click();
			await expect(
				editor.canvas.locator( '.cortext-bookmark__title' )
			).toHaveText( DETAILS.title );

			await page.evaluate( () =>
				window.wp.data.dispatch( 'core/editor' ).undo()
			);

			await expect( form ).toBeVisible();
			await expect(
				editor.canvas.locator( '.cortext-bookmark' )
			).toHaveCount( 0 );
		} finally {
			await deleteIfCreated(
				requestUtils,
				doc && `/wp/v2/crtxt_documents/${ doc.id }`
			);
		}
	} );

	test( 'loads the details again with Refresh after they failed', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		let doc;
		try {
			doc = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'E2E Bookmark Refresh Page',
					status: 'private',
					content: `<!-- wp:cortext/bookmark ${ JSON.stringify( {
						url: ARTICLE_URL,
						siteName: 'example.com',
					} ) } /-->`,
				},
			} );
			await openDocument( { admin, page }, doc.id );

			const card = editor.canvas.locator( '.cortext-bookmark' );
			await expect(
				card.locator( '.cortext-bookmark__title' )
			).toHaveText( ARTICLE_URL );

			await card.click();
			await page
				.getByRole( 'toolbar', { name: 'Block tools' } )
				.getByRole( 'button', { name: 'Refresh details' } )
				.click();

			await expect(
				card.locator( '.cortext-bookmark__title' )
			).toHaveText( DETAILS.title );
		} finally {
			await deleteIfCreated(
				requestUtils,
				doc && `/wp/v2/crtxt_documents/${ doc.id }`
			);
		}
	} );

	test( 'makes a card with the site name when the linked page refuses WordPress', async ( {
		admin,
		editor,
		page,
		pageUtils,
		requestUtils,
	} ) => {
		let doc;
		try {
			doc = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'E2E Bookmark Refused Page',
					status: 'private',
					content: '',
				},
			} );
			await openDocumentAndPasteLink(
				{ admin, editor, page, pageUtils },
				doc.id,
				{ detailsError: { status: 404, code: 'no_response' } }
			);

			await expect
				.poll( () => readBookmarks( page ) )
				.toEqual( [ { url: ARTICLE_URL, siteName: 'example.com' } ] );
		} finally {
			await deleteIfCreated(
				requestUtils,
				doc && `/wp/v2/crtxt_documents/${ doc.id }`
			);
		}
	} );

	test( 'drops a refresh that returns after the link changed', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		const otherURL = 'https://other.example.com/post';
		let doc;
		try {
			doc = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'E2E Bookmark Race Page',
					status: 'private',
					content: `<!-- wp:cortext/bookmark ${ JSON.stringify( {
						url: ARTICLE_URL,
						title: 'Saved title',
						siteName: 'example.com',
					} ) } /-->`,
				},
			} );
			await openDocument( { admin, page }, doc.id );
			// The refresh for the first link answers slowly; the new link
			// answers at once.
			await page.route(
				/wp-block-editor\/v1\/url-details/,
				async ( route ) => {
					const isOther = route
						.request()
						.url()
						.includes( encodeURIComponent( otherURL ) );
					if ( ! isOther ) {
						await new Promise( ( resolve ) =>
							setTimeout( resolve, 1500 )
						);
					}
					await route.fulfill( {
						status: 200,
						contentType: 'application/json',
						body: JSON.stringify(
							isOther ? { title: 'Other page' } : DETAILS
						),
					} );
				}
			);

			const card = editor.canvas.locator( '.cortext-bookmark' );
			await card.click();
			const toolbar = page.getByRole( 'toolbar', {
				name: 'Block tools',
			} );
			await toolbar
				.getByRole( 'button', { name: 'Refresh details' } )
				.click();
			await toolbar.getByRole( 'button', { name: 'Edit link' } ).click();
			const form = editor.canvas.locator(
				'.cortext-bookmark-placeholder__form'
			);
			await form.getByRole( 'textbox' ).fill( otherURL );
			await form
				.getByRole( 'button', { name: 'Create bookmark' } )
				.click();

			await expect(
				card.locator( '.cortext-bookmark__title' )
			).toHaveText( 'Other page' );
			await page.waitForTimeout( 2000 );
			await expect
				.poll( async () => ( await readBookmarks( page ) )[ 0 ] )
				.toEqual( {
					url: otherURL,
					title: 'Other page',
					siteName: 'other.example.com',
				} );
		} finally {
			await deleteIfCreated(
				requestUtils,
				doc && `/wp/v2/crtxt_documents/${ doc.id }`
			);
		}
	} );
} );
