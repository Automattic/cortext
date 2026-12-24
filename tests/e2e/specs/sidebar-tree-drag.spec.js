/**
 * E2E coverage for moving documents in the sidebar tree by dragging them.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const SUFFIX = Date.now().toString( 36 ).slice( -5 );
const PARENT_TITLE = `E2E Drag Parent ${ SUFFIX }`;
const FIRST_CHILD_TITLE = `E2E Drag First ${ SUFFIX }`;
const SECOND_CHILD_TITLE = `E2E Drag Second ${ SUFFIX }`;
const LOOSE_TITLE = `E2E Drag Loose ${ SUFFIX }`;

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

// The outline where the document goes, and the one around its new parent.
const place = ( page ) =>
	page.locator(
		'.cortext-sidebar .cortext-row-drop-placeholder:not(.cortext-row-drop-placeholder--parent)'
	);
const parentOutline = ( page ) =>
	page.locator( '.cortext-sidebar .cortext-row-drop-placeholder--parent' );

// Picks a row up and moves the pointer to a point of another row, `at` a
// fraction of its height, and then `sideways` in pixels.
async function dragRowOver( page, from, to, at, sideways = 0 ) {
	const { x, y, height } = await from.boundingBox();
	await page.mouse.move( x + 60, y + height / 2 );
	await page.mouse.down();
	await page.mouse.move( x + 60, y + height / 2 + 6, { steps: 4 } );
	const toBox = await to.boundingBox();
	const toY = toBox.y + toBox.height * at;
	await page.mouse.move( x + 60, toY, { steps: 12 } );
	if ( sideways ) {
		await page.mouse.move( x + 60 + sideways, toY, { steps: 6 } );
	}
}

test.describe( 'Sidebar tree drag and drop', () => {
	let parent;
	let firstChild;
	let secondChild;
	let loose;

	test.beforeEach( async ( { admin, page, requestUtils } ) => {
		// At the top of the tree, ahead of whatever else the site holds.
		parent = await createDocument( requestUtils, PARENT_TITLE, {
			menu_order: -2000,
		} );
		loose = await createDocument( requestUtils, LOOSE_TITLE, {
			menu_order: -1999,
		} );
		firstChild = await createDocument( requestUtils, FIRST_CHILD_TITLE, {
			parent: parent.id,
			menu_order: 0,
		} );
		secondChild = await createDocument( requestUtils, SECOND_CHILD_TITLE, {
			parent: parent.id,
			menu_order: 1,
		} );

		await admin.visitAdminPage( 'admin.php', 'page=cortext' );
		await rowFor( page, parent.id )
			.locator( '.cortext-sidebar__chevron' )
			.click();
		await expect
			.poll( () => childTitles( page, parent.id ) )
			.toEqual( [ FIRST_CHILD_TITLE, SECOND_CHILD_TITLE ] );
	} );

	test.afterEach( async ( { requestUtils } ) => {
		for ( const doc of [ secondChild, firstChild, loose, parent ] ) {
			await deleteIfCreated( requestUtils, doc?.id );
		}
	} );

	test( 'drops a document among the children of an open one', async ( {
		page,
		requestUtils,
	} ) => {
		await dragRowOver(
			page,
			rowFor( page, loose.id ),
			rowFor( page, firstChild.id ),
			0.2
		);

		// A lifted copy of the row follows the pointer, and the gap for it is
		// open where it would go, not where it came from.
		await expect(
			page.locator(
				'.cortext-sidebar .cortext-drag-lift .cortext-sidebar__drag-copy'
			)
		).toContainText( LOOSE_TITLE );
		await expect(
			nodeFor( page, loose.id ).locator(
				':scope > .cortext-sidebar__row-wrapper'
			)
		).toHaveCSS( 'opacity', '0' );
		await expect
			.poll( async () => {
				const gap = await place( page ).boundingBox();
				const parentBox = await rowFor( page, parent.id ).boundingBox();
				const childBox = await rowFor(
					page,
					firstChild.id
				).boundingBox();
				return [
					Math.round( gap.y - parentBox.y - parentBox.height ),
					Math.round( childBox.y - gap.y - gap.height ),
				];
			} )
			.toEqual( [ 0, 0 ] );

		await page.mouse.up();

		await expect
			.poll( () => childTitles( page, parent.id ) )
			.toEqual( [ LOOSE_TITLE, FIRST_CHILD_TITLE, SECOND_CHILD_TITLE ] );
		await expect
			.poll( () => storedParent( requestUtils, loose.id ) )
			.toBe( parent.id );
		await expect(
			page.locator( '.cortext-sidebar .cortext-drag-lift' )
		).toHaveCount( 0 );
	} );

	test( 'goes inside the document above by moving right, and back out by moving left', async ( {
		page,
		requestUtils,
	} ) => {
		await dragRowOver(
			page,
			rowFor( page, secondChild.id ),
			rowFor( page, secondChild.id ),
			0.6,
			45
		);
		await expect( parentOutline( page ) ).toBeVisible();
		await expect
			.poll( async () => {
				const outline = await parentOutline( page ).boundingBox();
				const row = await rowFor( page, firstChild.id ).boundingBox();
				return Math.round( outline.y - row.y );
			} )
			.toBe( 0 );

		const { x, y, height } = await rowFor(
			page,
			firstChild.id
		).boundingBox();
		await page.mouse.move( x + 60, y + height * 1.5, { steps: 6 } );
		await expect( parentOutline( page ) ).toHaveCount( 0 );
		await page.mouse.move( x + 105, y + height * 1.5, { steps: 6 } );
		await expect( parentOutline( page ) ).toBeVisible();
		await page.mouse.up();

		await expect
			.poll( () => childTitles( page, firstChild.id ) )
			.toEqual( [ SECOND_CHILD_TITLE ] );
		await expect
			.poll( () => storedParent( requestUtils, secondChild.id ) )
			.toBe( firstChild.id );
	} );

	test( 'changes nothing when dropped where it was, or with Escape', async ( {
		page,
	} ) => {
		const saves = [];
		page.on( 'request', ( request ) => {
			if (
				request.method() !== 'GET' &&
				decodeURIComponent( request.url() ).includes(
					'/wp/v2/crtxt_documents/'
				)
			) {
				saves.push( request.url() );
			}
		} );
		const copy = page.locator( '.cortext-sidebar .cortext-drag-lift' );
		const looseRow = rowFor( page, loose.id );
		const start = await looseRow.boundingBox();

		await dragRowOver( page, looseRow, rowFor( page, firstChild.id ), 0.2 );
		await page.mouse.move( start.x + 60, start.y + start.height / 2, {
			steps: 8,
		} );
		await page.mouse.up();
		await expect( copy ).toHaveCount( 0 );

		await dragRowOver( page, looseRow, rowFor( page, firstChild.id ), 0.2 );
		await page.keyboard.press( 'Escape' );
		await page.mouse.up();
		await expect( copy ).toHaveCount( 0 );

		await expect( looseRow ).toBeVisible();
		expect( await childTitles( page, parent.id ) ).toEqual( [
			FIRST_CHILD_TITLE,
			SECOND_CHILD_TITLE,
		] );
		expect( saves ).toEqual( [] );
	} );

	test( 'moves a document with the keyboard', async ( { page } ) => {
		// The keyboard sensor listens from the next tick, so each key waits.
		await rowFor( page, secondChild.id ).focus();
		await page.keyboard.press( 'Space' );
		await page.waitForTimeout( 300 );
		await page.keyboard.press( 'ArrowUp' );
		await page.waitForTimeout( 300 );
		await expect
			.poll( async () => {
				const gap = await place( page ).boundingBox();
				const row = await rowFor( page, firstChild.id ).boundingBox();
				return Math.round( row.y - gap.y - gap.height );
			} )
			.toBe( 0 );
		await page.keyboard.press( 'Space' );

		await expect
			.poll( () => childTitles( page, parent.id ) )
			.toEqual( [ SECOND_CHILD_TITLE, FIRST_CHILD_TITLE ] );
		// The moved row keeps the focus.
		await expect( rowFor( page, secondChild.id ) ).toBeFocused();
	} );
} );
