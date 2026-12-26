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

// Picks a row up and moves the pointer to a point of another row, `at` a
// fraction of its height: under 0.25 is before it, over 0.75 after it, and
// the middle inside it.
async function dragRowOver( page, from, to, at ) {
	const fromBox = await from.boundingBox();
	await page.mouse.move( fromBox.x + 40, fromBox.y + fromBox.height / 2 );
	await page.mouse.down();
	await page.mouse.move( fromBox.x + 46, fromBox.y + fromBox.height / 2, {
		steps: 4,
	} );
	const toBox = await to.boundingBox();
	await page.mouse.move( toBox.x + 60, toBox.y + toBox.height * at, {
		steps: 12,
	} );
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

	test( 'drops a document inside another', async ( {
		page,
		requestUtils,
	} ) => {
		await dragRowOver(
			page,
			rowFor( page, loose.id ),
			rowFor( page, parent.id ),
			0.5
		);

		// A lifted copy of the row follows the pointer, the row's place
		// shows the drop outline, and so does the row it would go inside.
		await expect(
			page.locator(
				'.cortext-sidebar .cortext-drag-lift .cortext-sidebar__drag-copy'
			)
		).toContainText( LOOSE_TITLE );
		await expect( rowFor( page, loose.id ) ).toHaveClass(
			/cortext-drop-placeholder/
		);
		await expect( rowFor( page, parent.id ) ).toHaveClass(
			/is-drop-inside/
		);
		const outline = await rowFor( page, parent.id ).evaluate(
			( row ) => window.getComputedStyle( row, '::before' ).borderStyle
		);
		expect( outline ).toBe( 'dashed' );
		// The copy stays off that row, so its title shows inside the outline.
		const parentBox = await rowFor( page, parent.id ).boundingBox();
		const copyBox = await page
			.locator( '.cortext-sidebar .cortext-drag-lift' )
			.boundingBox();
		expect( copyBox.y ).toBeGreaterThanOrEqual(
			parentBox.y + parentBox.height
		);

		await page.mouse.up();

		await expect
			.poll( () => childTitles( page, parent.id ) )
			.toEqual( [ FIRST_CHILD_TITLE, SECOND_CHILD_TITLE, LOOSE_TITLE ] );
		await expect
			.poll( () => storedParent( requestUtils, loose.id ) )
			.toBe( parent.id );
		await expect(
			page.locator( '.cortext-sidebar .cortext-drag-lift' )
		).toHaveCount( 0 );
	} );

	test( 'drops a document before another, with the line at its depth', async ( {
		page,
		requestUtils,
	} ) => {
		await dragRowOver(
			page,
			rowFor( page, secondChild.id ),
			rowFor( page, firstChild.id ),
			0.1
		);

		const target = rowFor( page, firstChild.id );
		await expect( target ).toHaveClass( /is-drop-before/ );
		// The line starts where a nested document's icon sits, not at the
		// row's edge.
		const lineStart = await target.evaluate( ( row ) => {
			const line = window.getComputedStyle( row, '::before' );
			return {
				height: line.height,
				left: parseFloat( line.left ),
			};
		} );
		expect( lineStart.height ).toBe( '2px' );
		expect( lineStart.left ).toBeGreaterThan( 30 );

		await page.mouse.up();

		await expect
			.poll( () => childTitles( page, parent.id ) )
			.toEqual( [ SECOND_CHILD_TITLE, FIRST_CHILD_TITLE ] );

		await page.reload();
		await expect
			.poll( () => childTitles( page, parent.id ) )
			.toEqual( [ SECOND_CHILD_TITLE, FIRST_CHILD_TITLE ] );
		await expect
			.poll( () => storedParent( requestUtils, secondChild.id ) )
			.toBe( parent.id );
	} );

	test( 'moves a document with the keyboard', async ( { page } ) => {
		// The keyboard sensor listens from the next tick, so each key waits.
		// Going up from the second child: below the first child (where it
		// already is), inside the first child, then above the first child.
		await rowFor( page, secondChild.id ).focus();
		await page.keyboard.press( 'Space' );
		await page.waitForTimeout( 300 );
		for ( let step = 0; step < 3; step++ ) {
			await page.keyboard.press( 'ArrowUp' );
			await page.waitForTimeout( 300 );
		}
		await expect( rowFor( page, firstChild.id ) ).toHaveClass(
			/is-drop-before/
		);
		await page.keyboard.press( 'Space' );

		await expect
			.poll( () => childTitles( page, parent.id ) )
			.toEqual( [ SECOND_CHILD_TITLE, FIRST_CHILD_TITLE ] );
		// The moved row keeps the focus.
		await expect( rowFor( page, secondChild.id ) ).toBeFocused();
	} );
} );
