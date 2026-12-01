/**
 * E2E coverage for traits on a page in the tree: the page takes its first
 * trait from the actions next to its title, keeps its place in the sidebar,
 * and can drop its last trait again. A page whose only trait is archived shows
 * none and offers "Add trait" again.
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

	test( 'offers a new trait on a page whose only trait is archived', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		const booksTitle = `E2E Archived Books ${ suffix }`;
		const filmsTitle = `E2E Films ${ suffix }`;
		const pageTitle = `E2E Watch list ${ suffix }`;
		let books;
		let films;
		let field;
		let director;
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
			films = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: { title: filmsTitle, status: 'private' },
			} );
			director = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ films.id }/fields`,
				data: { title: 'Director', type: 'text' },
			} );
			child = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: { title: pageTitle, status: 'private' },
			} );
			await requestUtils.rest( {
				method: 'PUT',
				path: `/cortext/v1/documents/${ child.id }/traits`,
				data: { collection_ids: [ books.id ] },
			} );
			await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/documents/${ books.id }/archive`,
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ child.id }`
			);
			await waitForEditorPost( page, child.id );

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			const titleActions = canvas.getByRole( 'group', {
				name: 'Identity actions',
			} );

			// The archived trait stays on the page but doesn't show, and the
			// title offers a new one.
			await canvas.locator( '[data-type="core/post-title"]' ).hover();
			await expect(
				titleActions.getByRole( 'button', { name: 'Add trait' } )
			).toBeVisible( { timeout: 15_000 } );
			await expect(
				canvas.getByRole( 'button', {
					name: new RegExp( `^${ booksTitle }` ),
				} )
			).toHaveCount( 0 );
			await expect(
				canvas.getByRole( 'textbox', { name: 'Author', exact: true } )
			).toHaveCount( 0 );

			await titleActions
				.getByRole( 'button', { name: 'Add trait' } )
				.click();
			const search = await inEditor( page, canvas, ( root ) =>
				root.getByPlaceholder( 'Search traits' )
			);
			await search.fill( filmsTitle );
			const suggestion = await inEditor( page, canvas, ( root ) =>
				root.locator( '.cortext-add-trait__suggestion', {
					hasText: filmsTitle,
				} )
			);
			await suggestion.click();

			await expect(
				canvas.getByRole( 'button', {
					name: new RegExp( `^${ filmsTitle }` ),
				} )
			).toBeVisible( { timeout: 15_000 } );
			await expect(
				canvas.getByRole( 'textbox', { name: 'Director', exact: true } )
			).toBeVisible();
			await expect(
				titleActions.getByRole( 'button', { name: 'Add trait' } )
			).toHaveCount( 0 );
			expect(
				( await traitIds( requestUtils, child.id ) ).sort()
			).toEqual( [ books.id, films.id ].sort() );
		} finally {
			await deleteIfCreated(
				requestUtils,
				child && `/wp/v2/crtxt_documents/${ child.id }`
			);
			// An archived document can't be deleted for good until it comes back.
			if ( books ) {
				await requestUtils
					.rest( {
						method: 'POST',
						path: `/cortext/v1/documents/${ books.id }/unarchive`,
					} )
					.catch( () => {} );
			}
			for ( const created of [ field, director ] ) {
				await deleteIfCreated(
					requestUtils,
					created && `/wp/v2/crtxt_fields/${ created.id }`
				);
			}
			for ( const collection of [ films, books ] ) {
				await deleteIfCreated(
					requestUtils,
					collection && `/wp/v2/crtxt_documents/${ collection.id }`
				);
			}
		}
	} );
} );
