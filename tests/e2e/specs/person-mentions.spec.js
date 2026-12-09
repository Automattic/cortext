/**
 * E2E coverage for mentioning people.
 *
 * Types `@` in a private document, checks that only people who can read it
 * are offered, picks one, and checks the mention keeps the person's current
 * name after they rename themselves.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const SUFFIX = Date.now().toString( 36 ).slice( -4 );
// Unique first names, so typing one finds exactly that person.
const EDITOR_FIRST = `Mjane${ SUFFIX }`;
const AUTHOR_FIRST = `Malex${ SUFFIX }`;

async function createPerson( requestUtils, first, role ) {
	const user = await requestUtils.createUser( {
		username: first.toLowerCase(),
		email: `${ first.toLowerCase() }@example.test`,
		password: 'password',
		roles: [ role ],
	} );
	await requestUtils.rest( {
		method: 'POST',
		path: `/wp/v2/users/${ user.id }`,
		data: { name: `${ first } Person` },
	} );
	// Only workspace members can be mentioned.
	await requestUtils.rest( {
		method: 'POST',
		path: '/cortext/v1/members',
		data: { user_id: user.id },
	} );
	return user;
}

async function typeMention( page, search ) {
	const response = page.waitForResponse( ( res ) => {
		const url = decodeURIComponent( res.url() );
		return (
			url.includes( 'cortext/v1/people' ) &&
			url.includes( `search=${ search }` )
		);
	} );
	await page.keyboard.type( `@${ search }` );
	await response;
}

test.describe( 'Person mentions', () => {
	test( 'offers people who can read the document and keeps their name current', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		let doc;
		let jane;
		let alex;

		try {
			jane = await createPerson( requestUtils, EDITOR_FIRST, 'editor' );
			// Authors can't read someone else's private document.
			alex = await createPerson( requestUtils, AUTHOR_FIRST, 'author' );
			doc = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `E2E Mentions ${ SUFFIX }`,
					status: 'private',
					content:
						'<!-- wp:paragraph --><p>Ask</p><!-- /wp:paragraph -->',
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ doc.id }`
			);
			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				doc.id,
				{ timeout: 15_000 }
			);

			const paragraph = editor.canvas.locator( 'p', {
				hasText: 'Ask',
			} );
			await paragraph.click();
			await page.keyboard.press( 'End' );
			await page.keyboard.type( ' ' );

			await typeMention( page, AUTHOR_FIRST );
			await expect(
				page.getByRole( 'option', { name: new RegExp( AUTHOR_FIRST ) } )
			).toHaveCount( 0 );
			for ( let i = 0; i <= AUTHOR_FIRST.length; i++ ) {
				await page.keyboard.press( 'Backspace' );
			}

			await typeMention( page, EDITOR_FIRST );
			const option = page.getByRole( 'option', {
				name: `${ EDITOR_FIRST } Person`,
			} );
			await expect( option ).toBeVisible();
			await page.keyboard.press( 'Enter' );

			const mention = editor.canvas.locator(
				`.cortext-person-mention[data-crtxt-user="${ jane.id }"]`
			);
			await expect( mention ).toHaveText( `${ EDITOR_FIRST } Person` );
			await expect
				.poll( () =>
					mention.evaluate(
						( node ) =>
							node.ownerDocument.defaultView.getComputedStyle(
								node,
								'::before'
							).backgroundImage
					)
				)
				.toContain( 'gravatar' );

			// The avatar stays out of the saved content.
			await expect
				.poll(
					async () =>
						(
							await requestUtils.rest( {
								path: `/wp/v2/crtxt_documents/${ doc.id }`,
								params: { context: 'edit' },
							} )
						).content.raw,
					{ timeout: 15_000 }
				)
				.toContain( `data-crtxt-user="${ jane.id }"` );
			const saved = (
				await requestUtils.rest( {
					path: `/wp/v2/crtxt_documents/${ doc.id }`,
					params: { context: 'edit' },
				} )
			).content.raw;
			expect( saved ).not.toContain( 'gravatar' );

			await requestUtils.rest( {
				method: 'POST',
				path: `/wp/v2/users/${ jane.id }`,
				data: { name: `${ EDITOR_FIRST } Renamed` },
			} );
			await page.reload();
			await expect(
				editor.canvas.locator(
					`.cortext-person-mention[data-crtxt-user="${ jane.id }"]`
				)
			).toHaveText( `${ EDITOR_FIRST } Renamed` );
		} finally {
			if ( doc?.id ) {
				await requestUtils
					.rest( {
						method: 'DELETE',
						path: `/wp/v2/crtxt_documents/${ doc.id }`,
						params: { force: true },
					} )
					.catch( () => {} );
			}
			for ( const user of [ jane, alex ] ) {
				if ( user?.id ) {
					await requestUtils
						.rest( {
							method: 'DELETE',
							path: `/wp/v2/users/${ user.id }`,
							params: { force: true, reassign: 1 },
						} )
						.catch( () => {} );
				}
			}
		}
	} );
} );
