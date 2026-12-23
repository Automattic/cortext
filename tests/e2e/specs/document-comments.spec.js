/**
 * E2E coverage for comments on a document.
 *
 * Starts a thread on a page, replies, edits the reply, resolves and reopens
 * the thread, then deletes it with its reply. Comments on a block from the
 * block toolbar, and checks that the block is marked and listed until its
 * thread is deleted. Also checks that archived and trashed pages keep their
 * comments but take no new ones, and that comments on a published page stay
 * out of public feeds and core's comments API.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const {
	clearWordPressAuthCookies,
	createUser,
	deleteUser,
	signIn,
} = require( '../utils' );

const SUFFIX = Date.now().toString( 36 ).slice( -4 );

async function createPage(
	requestUtils,
	title,
	status = 'private',
	content = ''
) {
	return requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: { title, status, content },
	} );
}

async function addComment( requestUtils, doc, content ) {
	return requestUtils.rest( {
		method: 'POST',
		path: `/cortext/v1/documents/${ doc.id }/comments`,
		data: { content },
	} );
}

async function openPage( admin, page, id ) {
	await admin.visitAdminPage( 'admin.php', `page=cortext&p=/${ id }` );
	await page.waitForFunction(
		( postId ) =>
			window.wp?.data?.select( 'core/editor' )?.getCurrentPostId?.() ===
			postId,
		id,
		{ timeout: 15_000 }
	);
}

async function deletePage( requestUtils, doc ) {
	if ( doc?.id ) {
		await requestUtils
			.rest( {
				method: 'DELETE',
				path: `/wp/v2/crtxt_documents/${ doc.id }`,
				params: { force: true },
			} )
			.catch( () => {} );
	}
}

test.describe( 'Document comments', () => {
	test( 'a thread can be started, answered, resolved and deleted', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		let doc;

		try {
			doc = await createPage( requestUtils, `E2E Comments ${ SUFFIX }` );
			await openPage( admin, page, doc.id );

			const button = page.locator(
				'.cortext-document-actions__comments'
			);
			await expect( button ).toHaveAccessibleName( 'Comments' );
			await button.click();

			const popover = page.locator( '.cortext-comments-popover' );
			await popover
				.getByRole( 'textbox', { name: 'New comment' } )
				.fill( 'Is this ready to share? x < 5 & C:\\temp' );
			await popover
				.getByRole( 'button', { name: 'Comment', exact: true } )
				.click();
			await expect( button ).toHaveAccessibleName( 'Comments (1 open)' );

			const thread = popover.locator( '.cortext-comment-thread' );
			// Typed text comes back as typed, after a reload too.
			await page.reload();
			await page.locator( '.cortext-document-actions__comments' ).click();
			await expect(
				thread.locator( '.cortext-comment__content' )
			).toHaveText( 'Is this ready to share? x < 5 & C:\\temp' );

			await thread.getByRole( 'button', { name: 'Reply' } ).click();
			const replyBox = thread.getByRole( 'textbox', { name: 'Reply' } );
			await replyBox.fill( 'Almost' );
			await replyBox.press( 'ControlOrMeta+Enter' );

			const reply = thread.locator(
				'.cortext-comment-thread__replies .cortext-comment'
			);
			await expect( reply ).toContainText( 'Almost' );

			await reply.hover();
			await reply.getByRole( 'button', { name: 'Edit' } ).click();
			await reply
				.getByRole( 'textbox', { name: 'Edit comment' } )
				.fill( 'Yes, go ahead' );
			await reply.getByRole( 'button', { name: 'Save' } ).click();
			await expect( reply ).toContainText( 'Yes, go ahead' );

			await thread.getByRole( 'button', { name: 'Resolve' } ).click();
			await expect( button ).toHaveAccessibleName( 'Comments' );
			await popover.getByRole( 'button', { name: '1 resolved' } ).click();
			await expect(
				popover.locator( '.cortext-comment-thread.is-resolved' )
			).toContainText( 'Resolved by' );

			await popover.getByRole( 'button', { name: 'Reopen' } ).click();
			await expect( button ).toHaveAccessibleName( 'Comments (1 open)' );

			const first = thread.locator( '.cortext-comment-thread__first' );
			await first.hover();
			await first.getByRole( 'button', { name: 'Delete' } ).click();
			await first
				.locator( '.cortext-comment__confirm' )
				.getByRole( 'button', { name: 'Delete' } )
				.click();
			await expect( button ).toHaveAccessibleName( 'Comments' );
			await expect(
				popover.getByText( /No comments yet/ )
			).toBeVisible();

			const left = await requestUtils.rest( {
				path: `/cortext/v1/documents/${ doc.id }/comments`,
			} );
			expect( left.threads ).toEqual( [] );
		} finally {
			await deletePage( requestUtils, doc );
		}
	} );

	test( 'a block can carry its own thread', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		let doc;

		try {
			doc = await createPage(
				requestUtils,
				`E2E Block comments ${ SUFFIX }`,
				'private',
				'<!-- wp:paragraph --><p>Comment on me</p><!-- /wp:paragraph -->'
			);
			await openPage( admin, page, doc.id );

			const paragraph = editor.canvas
				.locator( 'p' )
				.filter( { hasText: 'Comment on me' } );
			await paragraph.click();
			await page
				.locator( '.block-editor-block-toolbar' )
				.getByRole( 'button', { name: 'Comment', exact: true } )
				.click();

			const popover = page.locator( '.cortext-comments-popover' );
			await popover
				.getByRole( 'textbox', { name: 'Comment on this block' } )
				.fill( 'Say it shorter' );
			await popover
				.getByRole( 'button', { name: 'Comment', exact: true } )
				.click();

			await expect(
				editor.canvas.locator( '.has-cortext-comment' )
			).toHaveText( 'Comment on me' );
			await expect(
				page.locator( '.cortext-document-actions__comments' )
			).toHaveAccessibleName( 'Comments (1 open)' );

			await page.keyboard.press( 'Escape' );
			await page.locator( '.cortext-document-actions__comments' ).click();
			await expect( popover.getByText( 'On blocks' ) ).toBeVisible();
			await expect(
				popover.getByRole( 'button', { name: 'Show block' } )
			).toBeVisible();

			const first = popover.locator( '.cortext-comment-thread__first' );
			await first.hover();
			await first.getByRole( 'button', { name: 'Delete' } ).click();
			await first
				.locator( '.cortext-comment__confirm' )
				.getByRole( 'button', { name: 'Delete' } )
				.click();

			await expect(
				editor.canvas.locator( '.has-cortext-comment' )
			).toHaveCount( 0 );
			const metadata = await page.evaluate( () =>
				window.wp.data
					.select( 'core/block-editor' )
					.getBlocks()
					.map( ( block ) => block.attributes.metadata )
					.filter( Boolean )
			);
			expect( metadata ).toEqual( [] );
		} finally {
			await deletePage( requestUtils, doc );
		}
	} );

	test( 'an archived page keeps its comments but takes no new ones', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		let doc;

		try {
			doc = await createPage(
				requestUtils,
				`E2E Archived comments ${ SUFFIX }`
			);
			await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/documents/${ doc.id }/comments`,
				data: { content: 'Before the archive' },
			} );
			await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/documents/${ doc.id }/archive`,
			} );

			await openPage( admin, page, doc.id );
			await page.locator( '.cortext-document-actions__comments' ).click();

			const popover = page.locator( '.cortext-comments-popover' );
			await expect( popover ).toContainText( 'Before the archive' );
			await expect( popover.getByRole( 'textbox' ) ).toHaveCount( 0 );
			await expect(
				popover.getByRole( 'button', { name: 'Resolve' } )
			).toHaveCount( 0 );
		} finally {
			// An archived document can't be deleted until it's restored.
			if ( doc?.id ) {
				await requestUtils
					.rest( {
						method: 'POST',
						path: `/cortext/v1/documents/${ doc.id }/unarchive`,
					} )
					.catch( () => {} );
			}
			await deletePage( requestUtils, doc );
		}
	} );

	test( 'a trashed page keeps its comments but takes no new ones', async ( {
		requestUtils,
	} ) => {
		let doc;

		try {
			doc = await createPage(
				requestUtils,
				`E2E Trashed comments ${ SUFFIX }`
			);
			await addComment( requestUtils, doc, 'Before the trash' );
			await requestUtils.rest( {
				method: 'DELETE',
				path: `/wp/v2/crtxt_documents/${ doc.id }`,
			} );

			const comments = await requestUtils.rest( {
				path: `/cortext/v1/documents/${ doc.id }/comments`,
			} );
			expect(
				comments.threads.map( ( thread ) => thread.content )
			).toEqual( [ 'Before the trash' ] );
			expect( comments.can_comment ).toBe( false );
		} finally {
			await deletePage( requestUtils, doc );
		}
	} );

	test( 'comments on a published page stay out of feeds and core REST', async ( {
		page,
		requestUtils,
	} ) => {
		let doc;
		const secret = `Workspace only ${ SUFFIX }`;

		try {
			doc = await createPage(
				requestUtils,
				`E2E Public comments ${ SUFFIX }`,
				'publish'
			);
			const { threads } = await addComment( requestUtils, doc, secret );
			const id = threads[ 0 ].id;

			// Not even an admin reaches them through core.
			await expect(
				requestUtils.rest( { path: `/wp/v2/comments/${ id }` } )
			).rejects.toMatchObject( { code: 'rest_comment_invalid_id' } );

			await clearWordPressAuthCookies( page.context() );
			// The page doesn't link a comments feed of its own.
			const publicPage = await page.request.get( doc.link );
			expect( publicPage.status() ).toBe( 200 );
			expect( await publicPage.text() ).not.toContain(
				`${ doc.link }feed/`
			);

			const feed = await page.request.get( '/?feed=comments-rss2' );
			const feedText = await feed.text();
			expect( feedText ).toContain( '<rss' );
			expect( feedText ).not.toContain( secret );

			// Core matches routes whatever their case.
			for ( const route of [ 'comments', 'Comments' ] ) {
				const item = await page.request.get(
					`/?rest_route=/wp/v2/${ route }/${ id }`
				);
				expect( item.status() ).toBe( 404 );
			}

			const list = await page.request.get(
				`/?rest_route=/wp/v2/comments&post=${ doc.id }`
			);
			expect( await list.json() ).toEqual( [] );

			const cortext = await page.request.get(
				`/?rest_route=/cortext/v1/documents/${ doc.id }/comments`
			);
			expect( cortext.status() ).toBe( 401 );
		} finally {
			await deletePage( requestUtils, doc );
		}
	} );
} );

test.describe( 'Document comments between two people', () => {
	const secret = `Between us ${ SUFFIX }`;
	let doc;
	let user;
	let context;
	let page;

	test.beforeEach( async ( { requestUtils } ) => {
		doc = await createPage(
			requestUtils,
			`E2E Two people ${ SUFFIX }`,
			'publish'
		);
		await addComment( requestUtils, doc, secret );
	} );

	test.afterEach( async ( { requestUtils } ) => {
		await context?.close();
		await deletePage( requestUtils, doc );
		await deleteUser( requestUtils, user );
	} );

	test( 'an Editor answers a comment but only changes their own', async ( {
		browser,
		baseURL,
		requestUtils,
	} ) => {
		user = await createUser( requestUtils, 'editor' );
		( { context, page } = await signIn( browser, baseURL, user ) );
		await page.goto( `/wp-admin/admin.php?page=cortext&p=/${ doc.id }` );
		await page.locator( '.cortext-document-actions__comments' ).click();

		const thread = page.locator( '.cortext-comment-thread' );
		await expect( thread ).toContainText( secret );
		await thread.getByRole( 'button', { name: 'Reply' } ).click();
		await thread.getByRole( 'textbox', { name: 'Reply' } ).fill( 'Got it' );
		await thread
			.getByRole( 'textbox', { name: 'Reply' } )
			.press( 'ControlOrMeta+Enter' );
		await expect(
			thread.locator( '.cortext-comment-thread__replies' )
		).toContainText( 'Got it' );

		// One Edit button: the one on their reply.
		await expect(
			thread.getByRole( 'button', { name: 'Edit' } )
		).toHaveCount( 1 );
		await expect(
			thread
				.locator( '.cortext-comment-thread__first' )
				.getByRole( 'button', { name: 'Edit' } )
		).toHaveCount( 0 );
	} );

	test( "an Author finds no trace of comments on a document that isn't theirs", async ( {
		browser,
		baseURL,
		requestUtils,
	} ) => {
		user = await createUser( requestUtils, 'author' );
		( { context, page } = await signIn( browser, baseURL, user ) );
		const { threads } = await requestUtils.rest( {
			path: `/cortext/v1/documents/${ doc.id }/comments`,
		} );

		await page.goto( `/wp-admin/admin.php?page=cortext&p=/${ doc.id }` );
		await expect(
			page.getByText( "You don't have access to this document." )
		).toBeVisible();
		await expect(
			page.locator( '.cortext-document-actions__comments' )
		).toHaveCount( 0 );

		// WordPress's own comment screens.
		for ( const screen of [
			'index.php',
			'edit-comments.php',
			'edit-comments.php?comment_type=crtxt_comment',
			`edit-comments.php?p=${ doc.id }`,
			`comment.php?action=editcomment&c=${ threads[ 0 ].id }`,
		] ) {
			const response = await page.request.get( `/wp-admin/${ screen }` );
			expect( await response.text(), screen ).not.toContain( secret );
		}
	} );
} );

// Nothing of ours runs here: the stored comment has to be private on its
// own, or deactivating Cortext would publish every conversation.
test.describe( 'Document comments with Cortext deactivated', () => {
	// A hook rather than `finally`, which a test that times out never reaches.
	test.afterEach( async ( { requestUtils } ) => {
		await requestUtils.activatePlugin( 'cortext' );
	} );

	test( 'comments stay out of the public feed', async ( {
		page,
		requestUtils,
	} ) => {
		const secret = `Still private ${ SUFFIX }`;
		const doc = await createPage(
			requestUtils,
			`E2E Deactivated comments ${ SUFFIX }`,
			'publish'
		);

		try {
			await addComment( requestUtils, doc, secret );
			await clearWordPressAuthCookies( page.context() );
			await requestUtils.deactivatePlugin( 'cortext' );

			const cortext = await page.request.get(
				`/?rest_route=/cortext/v1/documents/${ doc.id }/comments`
			);
			expect( cortext.status() ).toBe( 404 );

			const feed = await page.request.get( '/?feed=comments-rss2' );
			const feedText = await feed.text();
			expect( feedText ).toContain( '<rss' );
			expect( feedText ).not.toContain( secret );
		} finally {
			await requestUtils.activatePlugin( 'cortext' );
			await deletePage( requestUtils, doc );
		}
	} );
} );
