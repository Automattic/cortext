/**
 * E2E coverage for "Move to…" in a sidebar document's menu: moving a
 * document without dragging it.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const SUFFIX = Date.now().toString( 36 ).slice( -5 );
const PARENT_TITLE = `E2E Move Parent ${ SUFFIX }`;
const LOOSE_TITLE = `E2E Move Loose ${ SUFFIX }`;

async function createDocument( requestUtils, title, args = {} ) {
	return requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: { status: 'private', title, ...args },
	} );
}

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
		// Best-effort cleanup; the record may already be gone.
	}
}

function nodeFor( page, id ) {
	return page.locator(
		`.cortext-sidebar [data-cortext-document-id="${ id }"]`
	);
}

function rowFor( page, id ) {
	return nodeFor( page, id ).locator(
		':scope > .cortext-sidebar__row-wrapper > .cortext-sidebar__row'
	);
}

function childTitles( page, parentId ) {
	return nodeFor( page, parentId )
		.locator(
			':scope > .cortext-sidebar__children-wrapper > .cortext-sidebar__children > .cortext-sidebar__node > .cortext-sidebar__row-wrapper .cortext-sidebar__title'
		)
		.allTextContents();
}

async function storedParent( requestUtils, id ) {
	const record = await requestUtils.rest( {
		path: `/wp/v2/crtxt_documents/${ id }`,
		params: { context: 'edit', _fields: 'parent' },
	} );
	return record.parent;
}

// Opens the document's menu and "Move to…" from the keyboard, then picks the
// place found by `search`.
async function moveWithKeyboard( page, title, search ) {
	await page
		.getByRole( 'button', { name: `Actions for ${ title }`, exact: true } )
		.focus();
	await page.keyboard.press( 'Enter' );
	const menuItem = page.getByRole( 'menuitem', { name: 'Move to…' } );
	await expect( menuItem ).toBeVisible();
	await menuItem.focus();
	await page.keyboard.press( 'Enter' );

	const dialog = page.getByRole( 'dialog', {
		name: `Move “${ title }” to…`,
	} );
	await expect( dialog ).toBeVisible();
	const field = dialog.getByRole( 'combobox' );
	await expect( field ).toBeFocused();
	await page.keyboard.type( search );
	await expect( dialog.getByRole( 'option' ) ).toHaveCount( 1 );
	await expect( dialog.getByRole( 'option' ) ).toHaveAttribute(
		'aria-selected',
		'true'
	);
	await page.keyboard.press( 'Enter' );
	await expect( dialog ).toHaveCount( 0 );
}

test.describe( 'Sidebar Move to', () => {
	let parent;
	let loose;

	test.beforeEach( async ( { admin, page, requestUtils } ) => {
		// At the top of the tree, ahead of whatever else the site holds.
		parent = await createDocument( requestUtils, PARENT_TITLE, {
			menu_order: -2000,
		} );
		loose = await createDocument( requestUtils, LOOSE_TITLE, {
			menu_order: -1999,
		} );
		await admin.visitAdminPage( 'admin.php', 'page=cortext' );
		await expect( rowFor( page, loose.id ) ).toBeVisible();
	} );

	test.afterEach( async ( { requestUtils } ) => {
		for ( const doc of [ loose, parent ] ) {
			await deleteIfCreated( requestUtils, doc?.id );
		}
	} );

	test( 'moves a document inside another with the keyboard only', async ( {
		page,
		requestUtils,
	} ) => {
		await moveWithKeyboard( page, LOOSE_TITLE, PARENT_TITLE );

		// The new parent opens on the moved row, which takes the focus.
		await expect
			.poll( () => childTitles( page, parent.id ) )
			.toEqual( [ LOOSE_TITLE ] );
		await expect( rowFor( page, loose.id ) ).toBeFocused();
		await expect
			.poll( () => storedParent( requestUtils, loose.id ) )
			.toBe( parent.id );

		// And back out to the top level.
		await moveWithKeyboard( page, LOOSE_TITLE, 'Top level' );
		await expect
			.poll( () => storedParent( requestUtils, loose.id ) )
			.toBe( 0 );
		await expect.poll( () => childTitles( page, parent.id ) ).toEqual( [] );
		await expect( rowFor( page, loose.id ) ).toBeFocused();
	} );

	test( 'puts the document back and says so when the move fails', async ( {
		page,
		requestUtils,
	} ) => {
		await page.route(
			new RegExp( `crtxt_documents(?:/|%2F)${ loose.id }(?:[?&]|$)` ),
			( route ) =>
				route.request().method() === 'GET'
					? route.continue()
					: route.fulfill( {
							status: 500,
							contentType: 'application/json',
							body: JSON.stringify( {
								code: 'e2e_failure',
								message: 'Nope.',
							} ),
					  } )
		);

		await moveWithKeyboard( page, LOOSE_TITLE, PARENT_TITLE );

		await expect(
			page
				.locator( '.components-snackbar' )
				.filter( { hasText: "Couldn't move the document" } )
		).toBeVisible();
		await expect.poll( () => childTitles( page, parent.id ) ).toEqual( [] );
		await expect( rowFor( page, loose.id ) ).toBeVisible();
		await expect
			.poll( () => storedParent( requestUtils, loose.id ) )
			.toBe( 0 );
	} );
} );
