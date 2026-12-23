/**
 * E2E coverage for the bookmark card: pasting a link on an empty line opens
 * a "Paste as" menu, Bookmark turns the link into a card with the page's
 * details, and the published page shows the stored card.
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
// WordPress. `oembed` is what the oEmbed proxy answers; without it the page
// can't be embedded.
const EMBEDDABLE = {
	type: 'rich',
	provider_name: 'Example',
	html: '<iframe src="https://www.example.com/embed" title="Fixture"></iframe>',
};

async function routeLinkFixtures( page, { detailsError, oembed } = {} ) {
	await page.route( /oembed\/1\.0\/proxy/, ( route ) =>
		route.fulfill(
			oembed
				? {
						status: 200,
						contentType: 'application/json',
						body: JSON.stringify( oembed ),
				  }
				: {
						status: 404,
						contentType: 'application/json',
						body: JSON.stringify( {
							code: 'oembed_invalid_url',
							message: 'Not Found',
							data: { status: 404 },
						} ),
				  }
		)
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

function pasteAsMenu( editor ) {
	return editor.canvas.getByRole( 'listbox', { name: 'Paste as' } );
}

async function pasteAs( editor, option ) {
	const menu = pasteAsMenu( editor );
	await expect( menu ).toBeVisible();
	await menu.getByRole( 'option', { name: option } ).click();
}

function readBodyParagraphs( page ) {
	return page.evaluate( () =>
		window.wp.data
			.select( 'core/block-editor' )
			.getBlocks()
			.filter( ( block ) => block.name === 'core/paragraph' )
			.map( ( block ) => String( block.attributes.content ) )
	);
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
	test( 'turns a pasted link into a card from the Paste as menu', async ( {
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

			// The link stays as a link until something is picked, and the
			// menu starts on Mention.
			const menu = pasteAsMenu( editor );
			await expect(
				menu.getByRole( 'option', { selected: true } )
			).toHaveText( 'Mention' );
			expect( await readBodyParagraphs( page ) ).toEqual( [
				`<a href="${ ARTICLE_URL }">${ ARTICLE_URL }</a>`,
			] );
			await page.keyboard.press( 'ArrowDown' );
			await page.keyboard.press( 'ArrowDown' );
			await expect(
				menu.getByRole( 'option', { selected: true } )
			).toHaveText( 'Bookmark' );
			await page.keyboard.press( 'Enter' );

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
			await expect( card.locator( '.cortext-bookmark__url' ) ).toHaveText(
				ARTICLE_URL
			);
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

	test( 'leaves no gap on the published page for images that fail to load', async ( {
		page,
		requestUtils,
	} ) => {
		let doc;
		try {
			doc = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'E2E Bookmark Broken Images Page',
					status: 'publish',
					content: `<!-- wp:cortext/bookmark ${ JSON.stringify( {
						url: ARTICLE_URL,
						...DETAILS,
					} ) } /-->`,
				},
			} );
			await page.route(
				/^https:\/\/www\.example\.com\/.*\.png$/,
				( route ) => route.fulfill( { status: 404 } )
			);

			await page.goto( `/cortext/${ doc.slug }/` );

			const card = page.locator( '.cortext-bookmark' );
			await expect(
				card.locator( '.cortext-bookmark__title' )
			).toHaveText( DETAILS.title );
			await expect( card.locator( 'img' ) ).toHaveCount( 0 );
			await expect(
				card.locator( '.cortext-bookmark__image' )
			).toHaveCount( 0 );
		} finally {
			await deleteIfCreated(
				requestUtils,
				doc && `/wp/v2/crtxt_documents/${ doc.id }`
			);
		}
	} );

	test( 'brings the link back when undoing the card', async ( {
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
			await pasteAs( editor, 'Bookmark' );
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
				.poll( () => readBodyParagraphs( page ) )
				.toEqual( [
					`<a href="${ ARTICLE_URL }">${ ARTICLE_URL }</a>`,
				] );
		} finally {
			await deleteIfCreated(
				requestUtils,
				doc && `/wp/v2/crtxt_documents/${ doc.id }`
			);
		}
	} );

	test( 'keeps the link with Escape', async ( {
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
					title: 'E2E Bookmark Escape Page',
					status: 'private',
					content: '',
				},
			} );
			await openDocumentAndPasteLink(
				{ admin, editor, page, pageUtils },
				doc.id
			);
			await expect( pasteAsMenu( editor ) ).toBeVisible();

			await page.keyboard.press( 'Escape' );

			await expect( pasteAsMenu( editor ) ).toBeHidden();
			expect( await readBodyBlockNames( page ) ).toEqual( [
				'core/paragraph',
			] );
			expect( await readBodyParagraphs( page ) ).toEqual( [
				`<a href="${ ARTICLE_URL }">${ ARTICLE_URL }</a>`,
			] );
		} finally {
			await deleteIfCreated(
				requestUtils,
				doc && `/wp/v2/crtxt_documents/${ doc.id }`
			);
		}
	} );

	test( 'makes an embed when picked from the menu', async ( {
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
					title: 'E2E Bookmark Embed Page',
					status: 'private',
					content: '',
				},
			} );
			await openDocumentAndPasteLink(
				{ admin, editor, page, pageUtils },
				doc.id,
				{ oembed: EMBEDDABLE }
			);
			// The page answers oEmbed, so Embed joins the end of the menu.
			await expect(
				pasteAsMenu( editor ).getByRole( 'option' )
			).toHaveText( [ 'Mention', 'Link', 'Bookmark', 'Embed' ] );

			// Up from the first option wraps to the last, Embed.
			await page.keyboard.press( 'ArrowUp' );
			await page.keyboard.press( 'Enter' );

			await expect
				.poll( () => readBodyBlockNames( page ) )
				.toEqual( [ 'core/embed' ] );
		} finally {
			await deleteIfCreated(
				requestUtils,
				doc && `/wp/v2/crtxt_documents/${ doc.id }`
			);
		}
	} );

	test( 'offers no embed when the page answers without markup', async ( {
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
					title: 'E2E Bookmark No Markup Page',
					status: 'private',
					content: '',
				},
			} );
			// WordPress drops embed markup it doesn't accept, and answers
			// with `html: false`.
			const answered = page.waitForResponse( /oembed\/1\.0\/proxy/ );
			await openDocumentAndPasteLink(
				{ admin, editor, page, pageUtils },
				doc.id,
				{ oembed: { ...EMBEDDABLE, html: false } }
			);
			await answered;
			// Let the editor finish reading the answer before checking
			// Embed stayed out.
			await page.waitForFunction(
				( url ) =>
					window.wp.data
						.select( 'core' )
						.hasFinishedResolution( 'getEmbedPreview', [ url ] ),
				ARTICLE_URL
			);

			await expect(
				pasteAsMenu( editor ).getByRole( 'option' )
			).toHaveText( [ 'Mention', 'Link', 'Bookmark' ] );
		} finally {
			await deleteIfCreated(
				requestUtils,
				doc && `/wp/v2/crtxt_documents/${ doc.id }`
			);
		}
	} );

	test( 'offers embed right away for a known provider', async ( {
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
					title: 'E2E Bookmark Provider Page',
					status: 'private',
					content: '',
				},
			} );
			await openDocument( { admin, page }, doc.id );
			await editor.canvas
				.locator( '[data-type="core/paragraph"]' )
				.last()
				.click();
			pageUtils.setClipboardData( {
				plainText: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
			} );
			await pageUtils.pressKeys( 'primary+v' );

			await expect(
				pasteAsMenu( editor ).getByRole( 'option' )
			).toHaveText( [ 'Mention', 'Link', 'Bookmark', 'Embed' ] );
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
			await pasteAs( editor, 'Bookmark' );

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

test.describe( 'paste a document link as a mention', () => {
	async function createDocument( requestUtils, data ) {
		return requestUtils.rest( {
			method: 'POST',
			path: '/wp/v2/crtxt_documents',
			data: { status: 'private', content: '', ...data },
		} );
	}

	// The address the workspace shows for a document, as people copy it.
	function workspaceAddress( page, doc ) {
		return page.evaluate(
			( { slug, id } ) =>
				`${ window.cortextSettings.adminUrl }admin.php?page=cortext&p=/${ slug }-${ id }`,
			{ slug: doc.slug, id: doc.id }
		);
	}

	async function pasteLink( pageUtils, url ) {
		pageUtils.setClipboardData( { plainText: url } );
		await pageUtils.pressKeys( 'primary+v' );
	}

	async function saveAndReadBacklinks( page, requestUtils, source, target ) {
		await page.evaluate( () =>
			window.wp.data.dispatch( 'core/editor' ).savePost()
		);
		await expect
			.poll( async () => {
				const backlinks = await requestUtils.rest( {
					path: `/cortext/v1/documents/${ target.id }/backlinks`,
				} );
				return backlinks.sources.map( ( { id } ) => id );
			} )
			.toEqual( [ source.id ] );
	}

	test( 'mentions a document pasted on an empty line', async ( {
		admin,
		editor,
		page,
		pageUtils,
		requestUtils,
	} ) => {
		let source;
		let target;
		try {
			target = await createDocument( requestUtils, {
				title: 'E2E Paste Mention Target',
			} );
			source = await createDocument( requestUtils, {
				title: 'E2E Paste Mention Source',
			} );
			await openDocument( { admin, page }, source.id );
			await editor.canvas
				.locator( '[data-type="core/paragraph"]' )
				.last()
				.click();
			await pasteLink(
				pageUtils,
				await workspaceAddress( page, target )
			);

			const menu = pasteAsMenu( editor );
			await expect( menu.getByRole( 'option' ) ).toHaveText( [
				'Mention',
				'Link',
				'Bookmark',
			] );
			await expect(
				menu.getByRole( 'option', { selected: true } )
			).toHaveText( 'Mention' );
			await page.keyboard.press( 'Enter' );

			const mention = editor.canvas.locator(
				`a.cortext-mention[data-crtxt-mention="${ target.id }"]`
			);
			await expect( mention ).toHaveText( 'E2E Paste Mention Target' );
			expect( await readBodyBlockNames( page ) ).toEqual( [
				'core/paragraph',
			] );

			await saveAndReadBacklinks( page, requestUtils, source, target );
		} finally {
			for ( const doc of [ source, target ] ) {
				await deleteIfCreated(
					requestUtils,
					doc && `/wp/v2/crtxt_documents/${ doc.id }`
				);
			}
		}
	} );

	test( 'mentions a document pasted inside text', async ( {
		admin,
		editor,
		page,
		pageUtils,
		requestUtils,
	} ) => {
		let source;
		let target;
		try {
			target = await createDocument( requestUtils, {
				title: 'E2E Paste Mention Inline Target',
			} );
			source = await createDocument( requestUtils, {
				title: 'E2E Paste Mention Inline Source',
				content:
					'<!-- wp:paragraph --><p>Before after</p><!-- /wp:paragraph -->',
			} );
			await openDocument( { admin, page }, source.id );
			await editor.canvas
				.locator( '[data-type="core/paragraph"]', {
					hasText: 'Before after',
				} )
				.click();
			await page.keyboard.press( 'Home' );
			for ( let i = 0; i < 'Before '.length; i++ ) {
				await page.keyboard.press( 'ArrowRight' );
			}
			await pasteLink(
				pageUtils,
				await workspaceAddress( page, target )
			);

			// Bookmark and Embed are blocks, so inside text they're left out.
			await expect(
				pasteAsMenu( editor ).getByRole( 'option' )
			).toHaveText( [ 'Mention', 'Link' ] );
			await pasteAs( editor, 'Mention' );

			const paragraph = editor.canvas.locator(
				'[data-type="core/paragraph"]',
				{ has: page.locator( 'a.cortext-mention' ) }
			);
			// The caret lands after the mention's trailing space.
			await page.keyboard.type( 'and ' );
			await expect( paragraph ).toHaveText(
				'Before E2E Paste Mention Inline Target and after'
			);
			await expect(
				paragraph.locator(
					`a.cortext-mention[data-crtxt-mention="${ target.id }"]`
				)
			).toBeVisible();

			await saveAndReadBacklinks( page, requestUtils, source, target );
		} finally {
			for ( const doc of [ source, target ] ) {
				await deleteIfCreated(
					requestUtils,
					doc && `/wp/v2/crtxt_documents/${ doc.id }`
				);
			}
		}
	} );

	test( 'offers no mention for a document in the trash', async ( {
		admin,
		editor,
		page,
		pageUtils,
		requestUtils,
	} ) => {
		let source;
		let target;
		try {
			target = await createDocument( requestUtils, {
				title: 'E2E Paste Mention Trashed',
			} );
			await requestUtils.rest( {
				method: 'DELETE',
				path: `/wp/v2/crtxt_documents/${ target.id }`,
			} );
			source = await createDocument( requestUtils, {
				title: 'E2E Paste Mention Trash Source',
			} );
			await openDocument( { admin, page }, source.id );
			await editor.canvas
				.locator( '[data-type="core/paragraph"]' )
				.last()
				.click();
			await pasteLink(
				pageUtils,
				await workspaceAddress( page, target )
			);

			const menu = pasteAsMenu( editor );
			await expect( menu.getByRole( 'option' ) ).toHaveText( [
				'Link',
				'Bookmark',
			] );
		} finally {
			for ( const doc of [ source, target ] ) {
				await deleteIfCreated(
					requestUtils,
					doc && `/wp/v2/crtxt_documents/${ doc.id }`
				);
			}
		}
	} );

	test( 'keeps the link when a document pasted inside text is in the trash', async ( {
		admin,
		editor,
		page,
		pageUtils,
		requestUtils,
	} ) => {
		let source;
		let target;
		try {
			target = await createDocument( requestUtils, {
				title: 'E2E Paste Mention Trashed Inline',
			} );
			await requestUtils.rest( {
				method: 'DELETE',
				path: `/wp/v2/crtxt_documents/${ target.id }`,
			} );
			source = await createDocument( requestUtils, {
				title: 'E2E Paste Mention Trash Inline Source',
				content:
					'<!-- wp:paragraph --><p>Before after</p><!-- /wp:paragraph -->',
			} );
			await openDocument( { admin, page }, source.id );
			await editor.canvas
				.locator( '[data-type="core/paragraph"]', {
					hasText: 'Before after',
				} )
				.click();
			await page.keyboard.press( 'Home' );
			for ( let i = 0; i < 'Before '.length; i++ ) {
				await page.keyboard.press( 'ArrowRight' );
			}
			const address = await workspaceAddress( page, target );
			await pasteLink( pageUtils, address );

			const paragraph = editor.canvas.locator(
				'[data-type="core/paragraph"]',
				{ has: page.locator( 'a' ) }
			);
			await expect(
				paragraph.locator( `a[href="${ address }"]` )
			).toHaveText( address );
			await expect( pasteAsMenu( editor ) ).toBeHidden();
			await expect( paragraph ).toHaveText( `Before ${ address }after` );
		} finally {
			for ( const doc of [ source, target ] ) {
				await deleteIfCreated(
					requestUtils,
					doc && `/wp/v2/crtxt_documents/${ doc.id }`
				);
			}
		}
	} );
} );

test.describe( 'paste a link as a mention', () => {
	test( 'shows a pasted link as a chip with its title and icon', async ( {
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
					title: 'E2E Link Mention Page',
					status: 'publish',
					content: '',
				},
			} );
			await openDocumentAndPasteLink(
				{ admin, editor, page, pageUtils },
				doc.id
			);

			const menu = pasteAsMenu( editor );
			await expect( menu.getByRole( 'option' ) ).toHaveText( [
				'Mention',
				'Link',
				'Bookmark',
			] );
			await expect(
				menu.getByRole( 'option', { selected: true } )
			).toHaveText( 'Mention' );
			await page.keyboard.press( 'Enter' );

			const chip = editor.canvas.locator(
				`a.cortext-link-mention[href="${ ARTICLE_URL }"]`
			);
			await expect( chip ).toHaveText( DETAILS.title );
			await expect( chip ).toHaveAttribute(
				'data-crtxt-link-icon',
				DETAILS.icon
			);
			expect( await readBodyBlockNames( page ) ).toEqual( [
				'core/paragraph',
			] );

			// A click opens the page in a new tab and leaves the editor be.
			await page.context().route( ARTICLE_URL, ( route ) =>
				route.fulfill( {
					contentType: 'text/html',
					body: '<title>Fixture</title>',
				} )
			);
			const popupOpened = page.waitForEvent( 'popup' );
			await chip.click();
			const popup = await popupOpened;
			await expect( popup ).toHaveURL( ARTICLE_URL );
			await popup.close();
			await expect( chip ).toBeVisible();

			await page.evaluate( () =>
				window.wp.data.dispatch( 'core/editor' ).savePost()
			);
			await expect
				.poll( async () => {
					const saved = await requestUtils.rest( {
						path: `/wp/v2/crtxt_documents/${ doc.id }`,
						params: { context: 'edit' },
					} );
					return saved.content.raw;
				} )
				.toContain( 'cortext-link-mention' );
			const saved = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ doc.id }`,
				params: { context: 'edit' },
			} );
			// A plain link for readers and feeds, never a backlink.
			expect( saved.content.raw ).not.toContain( 'data-crtxt-mention' );
			expect( saved.content.raw ).not.toContain( 'style=' );

			await page.goto( `/cortext/${ doc.slug }/` );
			const publicChip = page.locator( 'a.cortext-link-mention' );
			await expect( publicChip ).toHaveAttribute( 'href', ARTICLE_URL );
			await expect( publicChip ).toHaveText( DETAILS.title );
			await expect( publicChip ).toHaveAttribute(
				'style',
				`--cortext-link-mention-icon: url("${ DETAILS.icon }");`
			);
		} finally {
			await deleteIfCreated(
				requestUtils,
				doc && `/wp/v2/crtxt_documents/${ doc.id }`
			);
		}
	} );

	test( 'puts in the finished chip when the details arrived while the menu was open', async ( {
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
					title: 'E2E Link Mention Ready Page',
					status: 'private',
					content: '',
				},
			} );
			await openDocument( { admin, page }, doc.id );
			await editor.canvas
				.locator( '[data-type="core/paragraph"]' )
				.last()
				.click();
			// Records, right before each paint, the text of every chip. A
			// ResizeObserver callback runs after layout and every animation
			// frame callback, so it sees the painted state; a dummy element
			// resized each frame keeps it firing.
			await page.frame( { name: 'editor-canvas' } ).evaluate( () => {
				const frames = ( window.__chipFrames = [] );
				const dummy = document.createElement( 'div' );
				dummy.style.cssText =
					'position:fixed;left:-10px;top:0;width:1px;height:1px';
				document.body.appendChild( dummy );
				new window.ResizeObserver( () => {
					document
						.querySelectorAll( 'a.cortext-link-mention' )
						.forEach( ( chip ) => frames.push( chip.textContent ) );
				} ).observe( dummy );
				let frame = 0;
				const tick = () => {
					frame++;
					dummy.style.width = `${ ( frame % 2 ) + 1 }px`;
					window.requestAnimationFrame( tick );
				};
				tick();
			} );
			// The details are read while the menu is open. Without that,
			// nothing asks for them before the pick, so the wait gives up.
			const detailsRead = page
				.waitForResponse( /url-details/, { timeout: 5_000 } )
				.catch( () => null );
			pageUtils.setClipboardData( { plainText: ARTICLE_URL } );
			await pageUtils.pressKeys( 'primary+v' );
			await expect( pasteAsMenu( editor ) ).toBeVisible();
			await detailsRead;
			await pasteAs( editor, 'Mention' );

			const chip = editor.canvas.locator( 'a.cortext-link-mention' );
			await expect( chip ).toHaveText( DETAILS.title );
			await expect( chip ).toHaveAttribute(
				'data-crtxt-link-icon',
				DETAILS.icon
			);
			const frames = await page
				.frame( { name: 'editor-canvas' } )
				.evaluate( () => window.__chipFrames );
			expect( frames.length ).toBeGreaterThan( 0 );
			expect( new Set( frames ) ).toEqual( new Set( [ DETAILS.title ] ) );
		} finally {
			await deleteIfCreated(
				requestUtils,
				doc && `/wp/v2/crtxt_documents/${ doc.id }`
			);
		}
	} );

	test( 'shows the link inside text until the title arrives', async ( {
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
					title: 'E2E Link Mention Inline Page',
					status: 'private',
					content:
						'<!-- wp:paragraph --><p>Before after</p><!-- /wp:paragraph -->',
				},
			} );
			await openDocument( { admin, page }, doc.id );
			// Hold url-details until the chip has been seen with its link.
			let releaseDetails;
			const detailsHeld = new Promise( ( resolve ) => {
				releaseDetails = resolve;
			} );
			await page.route(
				/wp-block-editor\/v1\/url-details/,
				async ( route ) => {
					await detailsHeld;
					await route.fulfill( {
						status: 200,
						contentType: 'application/json',
						body: JSON.stringify( DETAILS ),
					} );
				}
			);
			await editor.canvas
				.locator( '[data-type="core/paragraph"]', {
					hasText: 'Before after',
				} )
				.click();
			await page.keyboard.press( 'Home' );
			for ( let i = 0; i < 'Before '.length; i++ ) {
				await page.keyboard.press( 'ArrowRight' );
			}
			let oembedRequests = 0;
			page.on( 'request', ( request ) => {
				if ( /oembed\/1\.0\/proxy/.test( request.url() ) ) {
					oembedRequests++;
				}
			} );
			pageUtils.setClipboardData( { plainText: ARTICLE_URL } );
			await pageUtils.pressKeys( 'primary+v' );

			await expect(
				pasteAsMenu( editor ).getByRole( 'option' )
			).toHaveText( [ 'Mention', 'Link' ] );
			await pasteAs( editor, 'Mention' );

			const chip = editor.canvas.locator( 'a.cortext-link-mention' );
			await expect( chip ).toHaveText( ARTICLE_URL );
			// The caret sits after the chip's trailing space.
			await page.keyboard.type( 'and ' );
			releaseDetails();

			await expect( chip ).toHaveText( DETAILS.title );
			const paragraph = editor.canvas.locator(
				'[data-type="core/paragraph"]',
				{ has: chip }
			);
			await expect( paragraph ).toHaveText(
				`Before ${ DETAILS.title } and after`
			);
			// Embed isn't offered inside text, so the page isn't asked.
			expect( oembedRequests ).toBe( 0 );
		} finally {
			await deleteIfCreated(
				requestUtils,
				doc && `/wp/v2/crtxt_documents/${ doc.id }`
			);
		}
	} );

	test( 'offers no mention for a workspace address that is not a document', async ( {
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
					title: 'E2E Link Mention Workspace Page',
					status: 'private',
					content: '',
				},
			} );
			await openDocument( { admin, page }, doc.id );
			await editor.canvas
				.locator( '[data-type="core/paragraph"]' )
				.last()
				.click();
			const address = await page.evaluate(
				() =>
					`${ window.cortextSettings.adminUrl }admin.php?page=cortext&p=/traits`
			);
			let oembedRequests = 0;
			page.on( 'request', ( request ) => {
				if ( /oembed\/1\.0\/proxy/.test( request.url() ) ) {
					oembedRequests++;
				}
			} );
			pageUtils.setClipboardData( { plainText: address } );
			await pageUtils.pressKeys( 'primary+v' );

			await expect(
				pasteAsMenu( editor ).getByRole( 'option' )
			).toHaveText( [ 'Link', 'Bookmark' ] );
			// The workspace can't be embedded, so it isn't asked.
			expect( oembedRequests ).toBe( 0 );
		} finally {
			await deleteIfCreated(
				requestUtils,
				doc && `/wp/v2/crtxt_documents/${ doc.id }`
			);
		}
	} );
} );
