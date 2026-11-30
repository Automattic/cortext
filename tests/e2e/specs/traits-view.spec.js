/**
 * E2E coverage for the Traits view: open it from the sidebar, read what a
 * trait is called, what it is a kind of and what it relates to, and go to its
 * collection.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const SUFFIX = `${ Date.now().toString( 36 ).slice( -5 ) }${ Math.random()
	.toString( 36 )
	.slice( 2, 4 ) }`;
const AUTHORS_TITLE = `E2E Traits Authors ${ SUFFIX }`;
const AUTHOR_NAME = `E2E Traits Author ${ SUFFIX }`;
const PEOPLE_TITLE = `E2E Traits People ${ SUFFIX }`;
const PERSON_NAME = `E2E Traits Person ${ SUFFIX }`;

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
		// Best-effort cleanup; failures here should not mask the test result.
	}
}

async function createCollection( requestUtils, title, singularName ) {
	const collection = await requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: {
			title,
			status: 'private',
			meta: { cortext_singular_name: singularName },
		},
	} );
	await requestUtils.rest( {
		method: 'POST',
		path: `/cortext/v1/collections/${ collection.id }/fields`,
		data: { title: 'Status', type: 'text' },
	} );
	return collection;
}

async function createRow( requestUtils, collectionId ) {
	return requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: {
			title: `Row ${ SUFFIX }`,
			status: 'private',
			cortext_trait: collectionId,
		},
	} );
}

test.describe( 'Traits view', () => {
	const created = [];

	test.afterEach( async ( { requestUtils } ) => {
		for ( const id of created.splice( 0 ).reverse() ) {
			await deleteIfCreated( requestUtils, id );
		}
	} );

	test( 'shows what a trait is and connects to, and opens its collection', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const people = await createCollection(
			requestUtils,
			PEOPLE_TITLE,
			PERSON_NAME
		);
		const authors = await createCollection(
			requestUtils,
			AUTHORS_TITLE,
			AUTHOR_NAME
		);
		created.push( people.id, authors.id );
		await requestUtils.rest( {
			method: 'POST',
			path: `/cortext/v1/collections/${ authors.id }/fields`,
			data: {
				title: 'Mentor',
				type: 'relation',
				related_collection_id: people.id,
			},
		} );
		await requestUtils.rest( {
			method: 'PUT',
			path: `/cortext/v1/documents/${ authors.id }/kind-of`,
			data: { collection_ids: [ people.id ] },
		} );
		created.push(
			( await createRow( requestUtils, authors.id ) ).id,
			( await createRow( requestUtils, authors.id ) ).id
		);

		await page.addInitScript( () =>
			window.localStorage.setItem( 'cortext.betaNoticeSeen', 'true' )
		);
		await admin.visitAdminPage( 'admin.php', 'page=cortext' );

		await page
			.getByRole( 'button', { name: 'Traits', exact: true } )
			.click();

		const pane = page.locator( '.cortext-traits-pane' );
		const authorRow = pane.getByRole( 'row' ).filter( {
			has: page.getByRole( 'button', { name: AUTHOR_NAME, exact: true } ),
		} );
		// The collection title sits beside the singular name.
		await expect( authorRow ).toContainText( AUTHORS_TITLE );
		// Kind of names the other trait; Related to also says which property
		// links to it.
		await expect(
			authorRow.getByRole( 'button', { name: PERSON_NAME, exact: true } )
		).toBeVisible();
		await expect(
			authorRow.getByRole( 'button', {
				name: `${ PERSON_NAME }, linked by “Mentor”`,
				exact: true,
			} )
		).toBeVisible();
		await expect(
			authorRow.getByRole( 'button', {
				name: `2 documents in ${ AUTHORS_TITLE }`,
				exact: true,
			} )
		).toBeVisible();

		await authorRow
			.getByRole( 'button', { name: AUTHOR_NAME, exact: true } )
			.click();

		await expect( page ).toHaveURL(
			new RegExp( `p=%2F[^&]*-${ authors.id }` )
		);
		await expect( pane ).toBeHidden();
	} );
} );
