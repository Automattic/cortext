/**
 * E2E coverage for traits on a page in the tree: the page takes its first
 * trait from the actions next to its title, keeps its place in the sidebar,
 * and can drop its last trait again.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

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

async function waitForEditorPost( page, postId ) {
	await page.waitForFunction(
		( expectedPostId ) =>
			window.wp?.data?.select( 'core/editor' )?.getCurrentPostId?.() ===
			expectedPostId,
		postId,
		{ timeout: 15_000 }
	);
}

// Popovers render inside the editor iframe or in the admin page around it,
// depending on where WordPress mounts the popover slot.
async function inEditor( page, canvas, getLocator ) {
	let found;
	await expect( async () => {
		for ( const root of [ canvas, page ] ) {
			const candidate = getLocator( root );
			if ( await candidate.count() ) {
				found = candidate;
				return;
			}
		}
		throw new Error( 'Not rendered yet.' );
	} ).toPass( { timeout: 10_000 } );
	return found;
}

async function traitIds( requestUtils, id ) {
	const traits = await requestUtils.rest( {
		path: `/cortext/v1/documents/${ id }/traits`,
	} );
	return traits.collections.map( ( collection ) => collection.id );
}

test.describe( 'Traits on a page in the tree', () => {
	test( 'adds the first trait from the title and removes the last one', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		const booksTitle = `E2E Page Books ${ suffix }`;
		const parentTitle = `E2E Shelf ${ suffix }`;
		const pageTitle = `E2E Reading list ${ suffix }`;
		let books;
		let field;
		let parent;
		let child;

		try {
			books = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: { title: booksTitle, status: 'private' },
			} );
			field = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ books.id }/fields`,
				data: { title: 'Author', type: 'text' },
			} );
			parent = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: { title: parentTitle, status: 'private' },
			} );
			child = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: pageTitle,
					status: 'private',
					parent: parent.id,
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ child.id }`
			);
			await waitForEditorPost( page, child.id );

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			const sidebar = page.locator( '.cortext-sidebar' );
			const header = canvas.getByRole( 'button', {
				name: new RegExp( `^${ booksTitle }` ),
			} );
			const titleActions = canvas.getByRole( 'group', {
				name: 'Identity actions',
			} );

			const propertiesPanel = page.getByRole( 'button', {
				name: 'Properties',
				exact: true,
			} );
			// Without traits there are no properties to manage.
			await expect( propertiesPanel ).toHaveCount( 0 );

			// A page without traits offers "Add trait" next to its title.
			await canvas.locator( '[data-type="core/post-title"]' ).hover();
			await titleActions
				.getByRole( 'button', { name: 'Add trait' } )
				.click();
			const search = await inEditor( page, canvas, ( root ) =>
				root.getByPlaceholder( 'Search traits' )
			);
			await search.fill( booksTitle );
			const suggestion = await inEditor( page, canvas, ( root ) =>
				root.locator( '.cortext-add-trait__suggestion', {
					hasText: booksTitle,
				} )
			);
			await suggestion.click();

			// The trait heads a property group, the page stays under its
			// parent in the sidebar, and the title stops offering it.
			await expect( header ).toBeVisible( { timeout: 15_000 } );
			await expect(
				canvas.getByRole( 'textbox', { name: 'Author', exact: true } )
			).toBeVisible();
			await expect(
				titleActions.getByRole( 'button', { name: 'Add trait' } )
			).toHaveCount( 0 );
			await expect(
				sidebar.getByRole( 'button', { name: pageTitle, exact: true } )
			).toBeVisible();
			await expect(
				page.locator( '.cortext-breadcrumbs' )
			).toContainText( parentTitle );
			expect( await traitIds( requestUtils, child.id ) ).toEqual( [
				books.id,
			] );
			await expect( propertiesPanel ).toBeVisible();
			// The inspector lists it too.
			await expect(
				page.locator( '.cortext-document-inspector__trait', {
					hasText: booksTitle,
				} )
			).toBeVisible();

			// A page can drop its only trait, here from the inspector, and
			// stays a page.
			await page
				.getByRole( 'button', { name: `Remove ${ booksTitle }` } )
				.click();
			await expect( header ).toHaveCount( 0, { timeout: 15_000 } );
			expect( await traitIds( requestUtils, child.id ) ).toEqual( [] );
			await expect( propertiesPanel ).toHaveCount( 0 );
			await expect(
				sidebar.getByRole( 'button', { name: pageTitle, exact: true } )
			).toBeVisible();
			await canvas.locator( '[data-type="core/post-title"]' ).hover();
			await expect(
				titleActions.getByRole( 'button', { name: 'Add trait' } )
			).toBeVisible();
		} finally {
			for ( const document of [ child, parent ] ) {
				await deleteIfCreated(
					requestUtils,
					document && `/wp/v2/crtxt_documents/${ document.id }`
				);
			}
			await deleteIfCreated(
				requestUtils,
				field && `/wp/v2/crtxt_fields/${ field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				books && `/wp/v2/crtxt_documents/${ books.id }`
			);
		}
	} );
} );
