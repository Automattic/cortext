/**
 * E2E coverage for opening a document without a title block while the edit
 * lock can't be had.
 *
 * The editor adds a missing title block only once it holds the lock, so the
 * document has to show without it.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const BODY = 'Bring the tickets and a warm coat.';

test( 'shows a document without a title block when the edit lock fails', async ( {
	admin,
	editor,
	page,
	requestUtils,
} ) => {
	const create = ( title ) =>
		requestUtils.rest( {
			method: 'POST',
			path: '/wp-abilities/v1/abilities/cortext/document-create/run',
			data: { input: { title, content: '' } },
		} );
	const documents = [];

	try {
		documents.push( await create( 'Packing list' ) );
		documents.push( await create( 'Trip to Lisbon' ) );
		const [ first, second ] = documents;
		// Creating a document adds its title block. Replacing its content
		// doesn't.
		await requestUtils.rest( {
			method: 'POST',
			path: `/wp/v2/crtxt_documents/${ second.id }`,
			data: {
				content: `<!-- wp:paragraph --><p>${ BODY }</p><!-- /wp:paragraph -->`,
			},
		} );

		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ first.id }`
		);
		await expect(
			editor.canvas.locator( '.wp-block-post-title' )
		).toHaveText( 'Packing list' );

		await page.route(
			( url ) =>
				decodeURIComponent( url.href ).includes(
					`/documents/${ second.id }/lock`
				),
			( route ) => route.abort()
		);
		await page
			.locator( '.cortext-sidebar__title', { hasText: 'Trip to Lisbon' } )
			.first()
			.click();

		// The previous document stays on screen, under a progress line, until
		// the new one is ready.
		const progress = page.locator( '.cortext-workspace__progress' );
		await expect( progress ).toBeVisible();
		await expect( progress ).toBeHidden();
		await expect( editor.canvas.getByText( BODY ) ).toBeVisible();
	} finally {
		for ( const { id } of documents ) {
			await requestUtils.rest( {
				method: 'DELETE',
				path: `/wp/v2/crtxt_documents/${ id }`,
				params: { force: true },
			} );
		}
	}
} );
