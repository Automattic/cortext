/**
 * E2E coverage for moving documents between the page tree and their
 * collections: "Move to…" from the collection table or the document's
 * settings puts a row under a page, where it shows in the sidebar and keeps
 * its trait, and takes a page with traits back out of the tree.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

async function deleteIfCreated( requestUtils, document ) {
	if ( ! document?.id ) {
		return;
	}
	try {
		await requestUtils.rest( {
			method: 'DELETE',
			path: `/wp/v2/crtxt_documents/${ document.id }`,
			params: { force: true },
		} );
	} catch {
		// Cleanup is best effort.
	}
}

function dataViewMarkup( collectionId ) {
	const attributes = {
		collectionId,
		view: {
			type: 'table',
			fields: [],
			sort: null,
			filters: [],
			calculations: {},
			perPage: 25,
			page: 1,
			search: '',
			layout: {},
		},
	};

	return `<!-- wp:cortext/data-view ${ JSON.stringify( attributes ) } /-->`;
}

async function createFixture( requestUtils, suffix ) {
	const created = [];
	const rest = async ( data ) => {
		const document = await requestUtils.rest( {
			method: 'POST',
			path: '/wp/v2/crtxt_documents',
			data: { status: 'private', ...data },
		} );
		created.unshift( document );
		return document;
	};

	const collection = await rest( { title: `Row tree tasks ${ suffix }` } );
	await requestUtils.rest( {
		method: 'POST',
		path: `/cortext/v1/collections/${ collection.id }/fields`,
		data: { title: 'Status', type: 'text' },
	} );
	const parent = await rest( { title: `Row tree parent ${ suffix }` } );
	const row = await rest( {
		title: `Row tree row ${ suffix }`,
		cortext_trait: collection.id,
	} );

	return { created, collection, parent, row };
}

// The document's own node in the sidebar tree: not its entry in Recents,
// nor the parent node that contains it.
function treeNode( page, title ) {
	return page
		.locator( '.cortext-sidebar__node', {
			has: page.getByRole( 'button', { name: title, exact: true } ),
		} )
		.last();
}

async function getDocument( requestUtils, id ) {
	return requestUtils.rest( {
		path: `/wp/v2/crtxt_documents/${ id }`,
		params: { context: 'edit' },
	} );
}

async function expectPlacedUnder( requestUtils, row, parent ) {
	await expect
		.poll( async () => {
			const document = await getDocument( requestUtils, row.id );
			return [ document.cortext_in_tree, document.parent ];
		} )
		.toEqual( [ true, parent.id ] );
	const traits = await requestUtils.rest( {
		path: `/cortext/v1/documents/${ row.id }/traits`,
	} );
	return traits.collections.map( ( collection ) => collection.id );
}

// "Move to…" in the Actions panel of the open document's settings.
async function openMoveDialog( page ) {
	await page
		.locator( '.cortext-document-inspector' )
		.getByRole( 'button', { name: 'Move to…' } )
		.click( { timeout: 15_000 } );
}

async function pickDestination( page, title ) {
	const dialog = page.getByRole( 'dialog', { name: 'Move to' } );
	await dialog.getByPlaceholder( 'Search for a page' ).fill( title );
	await dialog.getByRole( 'menuitem', { name: title } ).click();
}

test.describe( 'Row to tree', () => {
	test( 'moves a row under a page from the table', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		let fixture;
		let host;

		try {
			fixture = await createFixture( requestUtils, suffix );
			host = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `Row tree host ${ suffix }`,
					status: 'private',
					content: dataViewMarkup( fixture.collection.id ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ host.id }`
			);
			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			const tableRow = canvas
				.locator( '.dataviews-view-table tbody tr' )
				.filter( { hasText: fixture.row.title.raw } );
			await expect( tableRow ).toBeVisible( { timeout: 15_000 } );
			await tableRow.hover();
			await tableRow
				.getByRole( 'button', { name: 'Actions' } )
				.click( { force: true } );
			await page.getByRole( 'menuitem', { name: 'Move to…' } ).click();

			await pickDestination( page, fixture.parent.title.raw );

			await expect(
				page.locator( '.components-snackbar', {
					hasText: 'It stays in its collections too.',
				} )
			).toBeVisible();
			expect(
				await expectPlacedUnder(
					requestUtils,
					fixture.row,
					fixture.parent
				)
			).toEqual( [ fixture.collection.id ] );
			// Still in the table.
			await expect( tableRow ).toBeVisible();
		} finally {
			await deleteIfCreated( requestUtils, host );
			for ( const document of fixture?.created ?? [] ) {
				await deleteIfCreated( requestUtils, document );
			}
		}
	} );

	test( 'moves the open row under a page from its settings', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		let fixture;

		try {
			fixture = await createFixture( requestUtils, suffix );
			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.row.id }`
			);
			await openMoveDialog( page );
			await pickDestination( page, fixture.parent.title.raw );

			expect(
				await expectPlacedUnder(
					requestUtils,
					fixture.row,
					fixture.parent
				)
			).toEqual( [ fixture.collection.id ] );
			// The parent opens in the sidebar to show it.
			await expect(
				treeNode( page, fixture.row.title.raw )
			).toBeVisible();
		} finally {
			for ( const document of fixture?.created ?? [] ) {
				await deleteIfCreated( requestUtils, document );
			}
		}
	} );

	test( 'takes a page with a trait out of the tree, and Undo puts it back', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		let fixture;

		try {
			fixture = await createFixture( requestUtils, suffix );
			const child = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `Row tree page ${ suffix }`,
					status: 'private',
					parent: fixture.parent.id,
				},
			} );
			fixture.created.unshift( child );
			// Goes along with the page both ways.
			const inside = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `Row tree inside ${ suffix }`,
					status: 'private',
					parent: child.id,
				},
			} );
			fixture.created.unshift( inside );
			await requestUtils.rest( {
				method: 'PUT',
				path: `/cortext/v1/documents/${ child.id }/traits`,
				data: { collection_ids: [ fixture.collection.id ] },
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ child.id }`
			);
			const sidebarEntry = treeNode( page, child.title.raw );
			await expect( sidebarEntry ).toBeVisible( { timeout: 15_000 } );

			await openMoveDialog( page );
			await page
				.getByRole( 'dialog', { name: 'Move to' } )
				.getByRole( 'menuitem', { name: 'Only in its collections' } )
				.click();

			const snackbar = page.locator( '.components-snackbar', {
				hasText: 'Document now lives only in its collections.',
			} );
			await expect( snackbar ).toBeVisible();
			await expect
				.poll( async () => {
					const document = await getDocument(
						requestUtils,
						child.id
					);
					return [ document.cortext_in_tree, document.parent ];
				} )
				.toEqual( [ false, 0 ] );
			await expect( sidebarEntry ).toBeHidden();
			expect(
				( await getDocument( requestUtils, inside.id ) ).parent
			).toBe( child.id );

			await snackbar.getByRole( 'button', { name: 'Undo' } ).click();
			expect(
				await expectPlacedUnder( requestUtils, child, fixture.parent )
			).toEqual( [ fixture.collection.id ] );
		} finally {
			for ( const document of fixture?.created ?? [] ) {
				await deleteIfCreated( requestUtils, document );
			}
		}
	} );
} );
