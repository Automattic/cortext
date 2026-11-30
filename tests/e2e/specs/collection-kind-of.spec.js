/**
 * E2E coverage for making a collection a kind of another one.
 *
 * Sets "Kind of" from the collection's settings sidebar, then checks that the
 * document it already had and one created afterwards both land in the other
 * collection.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const SUFFIX = Date.now().toString( 36 ).slice( -4 );
const PEOPLE_TITLE = `E2E People ${ SUFFIX }`;
const AUTHORS_TITLE = `E2E Authors ${ SUFFIX }`;

async function createDocument( requestUtils, data ) {
	return requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: { status: 'private', ...data },
	} );
}

async function collectionIdsOf( requestUtils, documentId ) {
	const { collections } = await requestUtils.rest( {
		path: `/cortext/v1/documents/${ documentId }/traits`,
	} );
	return collections.map( ( collection ) => collection.id );
}

test.describe( 'Collection kind of', () => {
	test( 'a collection brings its documents into the one it is a kind of', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const created = [];

		try {
			const people = await createDocument( requestUtils, {
				title: PEOPLE_TITLE,
				cortext_collection: true,
			} );
			created.push( people.id );
			const authors = await createDocument( requestUtils, {
				title: AUTHORS_TITLE,
				cortext_collection: true,
			} );
			created.push( authors.id );
			const existing = await createDocument( requestUtils, {
				title: `E2E Author ${ SUFFIX }`,
				cortext_trait: authors.id,
			} );
			created.push( existing.id );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ authors.id }`
			);
			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				authors.id,
				{ timeout: 15_000 }
			);

			const inspector = page.locator( '.cortext-document-inspector' );
			const settings = page.locator(
				'.cortext-document-actions__settings'
			);
			await expect( settings ).toBeVisible();
			if (
				( await settings.getAttribute( 'aria-pressed' ) ) !== 'true'
			) {
				await settings.click();
			}

			await inspector
				.getByRole( 'button', { name: 'Kind of', exact: true } )
				.click();
			await inspector
				.getByRole( 'button', { name: 'Choose a collection' } )
				.click();
			await page
				.getByPlaceholder( 'Search collections' )
				.fill( PEOPLE_TITLE );
			await page
				.locator( '.cortext-collection-chooser' )
				.getByRole( 'button', { name: PEOPLE_TITLE, exact: true } )
				.click();

			await expect(
				inspector.getByRole( 'button', {
					name: PEOPLE_TITLE,
					exact: true,
				} )
			).toBeVisible();
			await expect(
				inspector.getByRole( 'button', { name: 'Clear', exact: true } )
			).toBeEnabled();

			expect(
				await collectionIdsOf( requestUtils, existing.id )
			).toEqual( [ authors.id, people.id ] );

			const later = await createDocument( requestUtils, {
				title: `E2E Later author ${ SUFFIX }`,
				cortext_trait: authors.id,
			} );
			created.push( later.id );

			expect( await collectionIdsOf( requestUtils, later.id ) ).toEqual( [
				authors.id,
				people.id,
			] );
		} finally {
			for ( const id of created.reverse() ) {
				try {
					await requestUtils.rest( {
						method: 'DELETE',
						path: `/wp/v2/crtxt_documents/${ id }`,
						params: { force: true },
					} );
				} catch {
					// Best-effort cleanup; failures here should not mask the test result.
				}
			}
		}
	} );
} );
