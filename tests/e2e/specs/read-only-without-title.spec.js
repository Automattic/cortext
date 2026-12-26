/**
 * E2E coverage for read-only documents without a title block of their own.
 *
 * The editor adds a missing title block only when it can change the document,
 * so a read-only one has to show without it, and opening it can't save
 * anything.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const BODY = 'We meet on Tuesday at ten.';
const CONTENT = `<!-- wp:group --><div class="wp-block-group"><!-- wp:post-title {"level":1} /--><!-- wp:paragraph --><p>${ BODY }</p><!-- /wp:paragraph --></div><!-- /wp:group -->`;

const ABILITIES = '/wp-abilities/v1/abilities/cortext';

const STATES = [
	{
		state: 'locked',
		change: ( id ) => ( {
			method: 'POST',
			path: `${ ABILITIES }/document-lock/run`,
			data: { input: { id } },
		} ),
	},
	{
		state: 'archived',
		change: ( id ) => ( {
			method: 'POST',
			path: `${ ABILITIES }/document-archive/run`,
			data: { input: { id } },
		} ),
	},
	{
		state: 'trashed',
		change: ( id ) => ( {
			method: 'DELETE',
			path: `${ ABILITIES }/document-trash/run`,
			params: { 'input[id]': id },
		} ),
	},
];

test.describe( 'Read-only documents without a title block', () => {
	for ( const { state, change } of STATES ) {
		test( `opens one that is ${ state } without changing it`, async ( {
			admin,
			editor,
			page,
			requestUtils,
		} ) => {
			const { id } = await requestUtils.rest( {
				method: 'POST',
				path: `${ ABILITIES }/document-create/run`,
				data: { input: { title: 'Team meeting', content: CONTENT } },
			} );
			const read = async () => {
				const post = await requestUtils.rest( {
					path: `/wp/v2/crtxt_documents/${ id }`,
					params: { context: 'edit' },
				} );
				return [ post.content.raw, post.modified_gmt, post.status ];
			};

			try {
				await requestUtils.rest( change( id ) );
				const before = await read();

				await admin.visitAdminPage(
					'admin.php',
					`page=cortext&p=/${ id }`
				);
				await expect( editor.canvas.getByText( BODY ) ).toBeVisible();
				await expect(
					page.locator( '.cortext-canvas__loading--document' )
				).toBeHidden();
				await expect(
					editor.canvas.locator( '.wp-block-post-title' )
				).toHaveCount( 1 );

				// Longer than autosave waits.
				await page.waitForTimeout( 3000 );
				expect( await read() ).toEqual( before );
			} finally {
				// An archived document has to go through Trash first.
				if ( state !== 'trashed' ) {
					await requestUtils.rest( {
						method: 'DELETE',
						path: `/wp/v2/crtxt_documents/${ id }`,
					} );
				}
				await requestUtils.rest( {
					method: 'DELETE',
					path: `/wp/v2/crtxt_documents/${ id }`,
					params: { force: true },
				} );
			}
		} );
	}
} );
