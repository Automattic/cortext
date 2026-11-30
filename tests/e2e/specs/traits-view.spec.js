/**
 * E2E coverage for the Traits view: open it from the sidebar, read a trait's
 * counts, and go to its collection.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const SUFFIX = `${ Date.now().toString( 36 ).slice( -5 ) }${ Math.random()
	.toString( 36 )
	.slice( 2, 4 ) }`;
const TASKS_TITLE = `E2E Traits Tasks ${ SUFFIX }`;
const PROJECTS_TITLE = `E2E Traits Projects ${ SUFFIX }`;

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

async function createCollection( requestUtils, title ) {
	const collection = await requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: { title, status: 'private' },
	} );
	await requestUtils.rest( {
		method: 'POST',
		path: `/cortext/v1/collections/${ collection.id }/fields`,
		data: { title: 'Status', type: 'text' },
	} );
	return collection;
}

async function createRow( requestUtils, collectionIds ) {
	const row = await requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: {
			title: `Row ${ SUFFIX }`,
			status: 'private',
			cortext_trait: collectionIds[ 0 ],
		},
	} );
	if ( collectionIds.length > 1 ) {
		await requestUtils.rest( {
			method: 'PUT',
			path: `/cortext/v1/documents/${ row.id }/traits`,
			data: { collection_ids: collectionIds },
		} );
	}
	return row;
}

test.describe( 'Traits view', () => {
	const created = [];

	test.afterEach( async ( { requestUtils } ) => {
		for ( const id of created.splice( 0 ).reverse() ) {
			await deleteIfCreated( requestUtils, id );
		}
	} );

	test( 'lists traits with their counts and opens a collection', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const tasks = await createCollection( requestUtils, TASKS_TITLE );
		const projects = await createCollection( requestUtils, PROJECTS_TITLE );
		created.push( tasks.id, projects.id );
		created.push(
			( await createRow( requestUtils, [ tasks.id ] ) ).id,
			( await createRow( requestUtils, [ tasks.id, projects.id ] ) ).id
		);

		await page.addInitScript( () =>
			window.localStorage.setItem( 'cortext.betaNoticeSeen', 'true' )
		);
		await admin.visitAdminPage( 'admin.php', 'page=cortext' );

		await page
			.getByRole( 'button', { name: 'Traits', exact: true } )
			.click();

		const pane = page.locator( '.cortext-traits-pane' );
		const tasksRow = pane.getByRole( 'row' ).filter( {
			has: page.getByRole( 'button', { name: TASKS_TITLE, exact: true } ),
		} );
		await expect(
			tasksRow.getByRole( 'button', {
				name: `2 documents in ${ TASKS_TITLE }`,
				exact: true,
			} )
		).toBeVisible();
		await expect( tasksRow ).toContainText( PROJECTS_TITLE );

		await tasksRow
			.getByRole( 'button', { name: TASKS_TITLE, exact: true } )
			.click();

		await expect( page ).toHaveURL(
			new RegExp( `p=%2F[^&]*-${ tasks.id }` )
		);
		await expect( pane ).toBeHidden();
	} );
} );
