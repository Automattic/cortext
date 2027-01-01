/**
 * E2E coverage for editing values from the keyboard, in a collection's
 * table and in a row's properties. Collections and properties live inside
 * the editor canvas, where an unclaimed Escape sends focus to the canvas
 * stop ("Press Enter to edit the document"). Closing an editor must leave
 * focus on the value that was being edited instead.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const ROW_TITLE = 'Write the plan';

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
		// Best-effort cleanup; failures here should not mask the test result.
	}
}

async function createField( requestUtils, collectionId, data ) {
	return requestUtils.rest( {
		method: 'POST',
		path: `/cortext/v1/collections/${ collectionId }/fields`,
		data,
	} );
}

// Fills `fixture` as it goes, so a setup that fails halfway still gets
// cleaned up.
async function createFixture( requestUtils, fixture ) {
	const suffix = Date.now().toString( 36 ).slice( -5 );
	fixture.projects = await requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: { title: `E2E Projects ${ suffix }`, status: 'private' },
	} );
	fixture.collection = await requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: { title: `E2E Keyboard ${ suffix }`, status: 'private' },
	} );
	// A document becomes a collection with its first property.
	fixture.fields.push(
		await createField( requestUtils, fixture.projects.id, {
			title: 'Owner',
			type: 'text',
		} )
	);
	fixture.apollo = await requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: {
			title: `Apollo ${ suffix }`,
			status: 'private',
			cortext_trait: fixture.projects.id,
		},
	} );
	const notes = await createField( requestUtils, fixture.collection.id, {
		title: 'Notes',
		type: 'text',
	} );
	const status = await createField( requestUtils, fixture.collection.id, {
		title: 'Status',
		type: 'select',
		status_groups: true,
		options: [
			{ value: 'Todo', label: 'Todo', group: 'todo' },
			{ value: 'Doing', label: 'Doing', group: 'in_progress' },
			{ value: 'Done', label: 'Done', group: 'done' },
		],
	} );
	const due = await createField( requestUtils, fixture.collection.id, {
		title: 'Due',
		type: 'date',
	} );
	const project = await createField( requestUtils, fixture.collection.id, {
		title: 'Project',
		type: 'relation',
		related_collection_id: fixture.projects.id,
		relation_multiple: true,
	} );
	fixture.fields.push( notes, status, due, project );
	fixture.keys = {
		notes: `field-${ notes.id }`,
		status: `field-${ status.id }`,
		due: `field-${ due.id }`,
		project: `field-${ project.id }`,
	};
	for ( const title of [ ROW_TITLE, 'Locked row', 'After the lock' ] ) {
		fixture.rows.push(
			await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title,
					status: 'private',
					cortext_trait: fixture.collection.id,
					meta: {
						[ fixture.keys.notes ]: 'Draft',
						[ fixture.keys.status ]: 'Todo',
						[ fixture.keys.due ]: '2026-06-20',
					},
				},
			} )
		);
	}
	fixture.row = fixture.rows[ 0 ];
}

async function savedMeta( requestUtils, rowId, key ) {
	const row = await requestUtils.rest( {
		path: `/wp/v2/crtxt_documents/${ rowId }`,
		params: { context: 'edit' },
	} );
	return row.meta[ key ];
}

async function expectCanvasStopUnfocused( page ) {
	await expect(
		page.locator( '.block-editor-writing-flow__canvas-stop' )
	).not.toBeFocused();
}

test.describe( 'Editing values from the keyboard', () => {
	let fixture;

	test.beforeEach( async ( { requestUtils } ) => {
		fixture = { rows: [], fields: [] };
		await createFixture( requestUtils, fixture );
	} );

	test.afterEach( async ( { requestUtils } ) => {
		for ( const row of fixture.rows ) {
			await deleteIfCreated(
				requestUtils,
				`/wp/v2/crtxt_documents/${ row.id }`
			);
		}
		for ( const field of fixture.fields ) {
			await deleteIfCreated(
				requestUtils,
				`/wp/v2/crtxt_fields/${ field.id }`
			);
		}
		for ( const doc of [
			fixture.apollo,
			fixture.projects,
			fixture.collection,
		] ) {
			await deleteIfCreated(
				requestUtils,
				doc && `/wp/v2/crtxt_documents/${ doc.id }`
			);
		}
	} );

	let canvas;

	function cell( name, rowTitle = ROW_TITLE ) {
		return canvas
			.locator( '.dataviews-view-table tbody tr', {
				hasText: rowTitle,
			} )
			.getByRole( 'button', { name, exact: true } );
	}

	async function openTable( { admin, page } ) {
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ fixture.collection.id }`
		);
		canvas = page.frameLocator( '[name="editor-canvas"]' );
		await expect( cell( 'Notes' ) ).toBeVisible();
	}

	test.describe( 'in the table', () => {
		test.beforeEach( async ( { admin, page } ) => {
			await openTable( { admin, page } );
		} );

		test( 'text: Escape cancels back on the cell, and Enter saves', async ( {
			page,
			requestUtils,
		} ) => {
			await cell( 'Notes' ).focus();
			await page.keyboard.press( 'Enter' );
			const input = canvas.getByRole( 'textbox', { name: 'Notes' } );
			await expect( input ).toBeFocused();
			await page.keyboard.type( 'Thrown away' );
			await page.keyboard.press( 'Escape' );

			await expect( cell( 'Notes' ) ).toBeFocused();
			await expect( cell( 'Notes' ) ).toHaveText( 'Draft' );
			await expectCanvasStopUnfocused( page );

			await page.keyboard.press( 'Enter' );
			await expect( input ).toBeFocused();
			await page.keyboard.type( 'Final' );
			await page.keyboard.press( 'Enter' );

			// Enter saves and moves to the row below, as in a spreadsheet.
			await expect( cell( 'Notes', 'Locked row' ) ).toBeFocused();
			await expect( cell( 'Notes' ) ).toHaveText( 'Final' );
			await expect
				.poll( () =>
					savedMeta(
						requestUtils,
						fixture.row.id,
						fixture.keys.notes
					)
				)
				.toBe( 'Final' );
		} );

		test( 'Tab saves and moves to the next value without opening it', async ( {
			page,
			requestUtils,
		} ) => {
			await cell( 'Title' ).focus();
			await page.keyboard.press( 'Enter' );
			const titleInput = canvas.getByRole( 'textbox', { name: 'Title' } );
			await expect( titleInput ).toBeFocused();
			// End doesn't move the caret on macOS, so place it directly.
			await titleInput.evaluate( ( field ) =>
				field.setSelectionRange(
					field.value.length,
					field.value.length
				)
			);
			await page.keyboard.type( ' now' );
			await page.keyboard.press( 'Tab' );

			await expect( cell( 'Notes' ) ).toBeFocused();
			await expect(
				canvas.locator( '.cortext-editable-cell--editing' )
			).toHaveCount( 0 );
			await expect
				.poll( async () => {
					const row = await requestUtils.rest( {
						path: `/wp/v2/crtxt_documents/${ fixture.row.id }`,
						params: { context: 'edit' },
					} );
					return row.title.raw;
				} )
				.toBe( `${ ROW_TITLE } now` );

			// Going back from an edited value skips Open, so the title can
			// be fixed right away.
			await page.keyboard.press( 'Enter' );
			await expect(
				canvas.getByRole( 'textbox', { name: 'Notes' } )
			).toBeFocused();
			await page.keyboard.press( 'Shift+Tab' );
			await expect( cell( 'Title' ) ).toBeFocused();

			// When nothing is being edited, Open is a stop of its own.
			await page.keyboard.press( 'Tab' );
			await expect( cell( 'Open' ) ).toBeFocused();
			await page.keyboard.press( 'Tab' );
			await expect( cell( 'Notes' ) ).toBeFocused();
			await page.keyboard.press( 'Shift+Tab' );
			await expect( cell( 'Open' ) ).toBeFocused();
			await expectCanvasStopUnfocused( page );
		} );

		test( 'Status: opens on the search, picks, and goes back to the cell', async ( {
			page,
			requestUtils,
		} ) => {
			await cell( 'Status' ).focus();
			await page.keyboard.press( 'Enter' );
			const search = page.getByRole( 'textbox', {
				name: 'Search or create option',
			} );
			// Not the remove button of the current value, which Enter
			// would clear.
			await expect( search ).toBeFocused();

			await page.keyboard.press( 'Escape' );
			await expect( cell( 'Status' ) ).toBeFocused();
			await expectCanvasStopUnfocused( page );

			await page.keyboard.press( 'Enter' );
			await expect( search ).toBeFocused();
			await page.keyboard.type( 'Doing' );
			await page
				.getByRole( 'button', { name: 'Doing', exact: true } )
				.focus();
			await page.keyboard.press( 'Enter' );

			await expect( cell( 'Status' ) ).toBeFocused();
			await expect( cell( 'Status' ) ).toHaveText( 'Doing' );
			await expect
				.poll( () =>
					savedMeta(
						requestUtils,
						fixture.row.id,
						fixture.keys.status
					)
				)
				.toBe( 'Doing' );
		} );

		test( 'date: opens on the chosen day, and Escape goes back to the cell', async ( {
			page,
		} ) => {
			await cell( 'Due' ).focus();
			await page.keyboard.press( 'Enter' );
			await expect(
				page.getByRole( 'button', { name: /June 20, 2026/ } )
			).toBeFocused();

			await page.keyboard.press( 'Escape' );
			await expect( cell( 'Due' ) ).toBeFocused();
			await expectCanvasStopUnfocused( page );
		} );

		test( 'relation: Enter links the first match, Escape goes back to the cell', async ( {
			page,
			requestUtils,
		} ) => {
			await cell( 'Project' ).focus();
			await page.keyboard.press( 'Enter' );
			const search = page.getByRole( 'searchbox', { name: 'Search' } );
			await expect( search ).toBeFocused();
			await page.keyboard.type( 'Apollo' );
			// Offered only once the search has caught up with the typing.
			await expect(
				page.getByRole( 'button', { name: 'Create “Apollo”' } )
			).toBeVisible();
			await page.keyboard.press( 'Enter' );

			await expect
				.poll( () =>
					savedMeta(
						requestUtils,
						fixture.row.id,
						fixture.keys.project
					)
				)
				.toEqual( [ fixture.apollo.id ] );
			await page.keyboard.press( 'Escape' );
			await expect( cell( 'Project' ) ).toBeFocused();
			await expectCanvasStopUnfocused( page );
		} );

		test( 'the toolbar stays away from a cell until the collection is selected', async ( {
			page,
		} ) => {
			const toolbar = page.getByRole( 'toolbar', {
				name: 'Block tools',
			} );
			const block = canvas.getByRole( 'document', {
				name: 'Block: Collection view',
			} );
			await cell( 'Notes' ).focus();
			await page.keyboard.press( 'ArrowDown' );
			await expect( cell( 'Notes', 'Locked row' ) ).toBeFocused();
			await expect( toolbar ).toHaveCount( 0 );

			await page.keyboard.press( 'Escape' );
			await expect( block ).toBeFocused();
			await expect( toolbar ).toBeVisible();

			// The edge of a cell can't take focus, so the block does.
			const edge = cell( 'Notes' ).locator( 'xpath=ancestor::td' );
			const { width, height } = await edge.boundingBox();
			await edge.click( {
				position: { x: width - 4, y: height - 3 },
			} );
			await expect( block ).toBeFocused();
			await expect( toolbar ).toHaveCount( 0 );

			await cell( 'Notes' ).focus();
			await page.keyboard.press( 'Alt+F10' );
			await expect( toolbar.getByRole( 'button' ).first() ).toBeFocused();
			await page.keyboard.press( 'Escape' );
			await expect( cell( 'Notes' ) ).toBeFocused();
			await expect( toolbar ).toHaveCount( 0 );
		} );

		test( 'arrow keys move between cells', async ( { page } ) => {
			await expect( canvas.getByRole( 'grid' ) ).toBeVisible();
			await cell( 'Notes' ).focus();

			await page.keyboard.press( 'ArrowRight' );
			await expect( cell( 'Status' ) ).toBeFocused();
			await page.keyboard.press( 'ArrowDown' );
			await expect( cell( 'Status', 'Locked row' ) ).toBeFocused();
			await page.keyboard.press( 'ArrowUp' );
			await expect( cell( 'Status' ) ).toBeFocused();
			await page.keyboard.press( 'ArrowLeft' );
			await expect( cell( 'Notes' ) ).toBeFocused();
			await expectCanvasStopUnfocused( page );
		} );

		test( 'typing starts an edit, and Enter saves and moves down', async ( {
			page,
			requestUtils,
		} ) => {
			await cell( 'Notes' ).focus();
			await page.keyboard.type( 'Typed over' );
			await expect(
				canvas.getByRole( 'textbox', { name: 'Notes' } )
			).toHaveValue( 'Typed over' );
			await page.keyboard.press( 'Enter' );

			await expect( cell( 'Notes', 'Locked row' ) ).toBeFocused();
			await expect( cell( 'Notes' ) ).toHaveText( 'Typed over' );
			await expect
				.poll( () =>
					savedMeta(
						requestUtils,
						fixture.row.id,
						fixture.keys.notes
					)
				)
				.toBe( 'Typed over' );
		} );
	} );

	test.describe( 'in a table with a locked row', () => {
		test.beforeEach( async ( { admin, page, requestUtils } ) => {
			await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/documents/${ fixture.rows[ 1 ].id }/freeze`,
			} );
			await openTable( { admin, page } );
		} );

		test( 'Tab skips a locked row', async ( { page } ) => {
			// The title is the row's first editable value.
			await cell( 'Title', 'After the lock' ).focus();
			await page.keyboard.press( 'Enter' );
			await page.keyboard.press( 'Shift+Tab' );

			// The row above is locked, so Shift+Tab lands on the last value of
			// the row before it.
			await expect( cell( 'Project' ) ).toBeFocused();
		} );

		test( 'a locked row has no cells to tab into', async () => {
			const lockedRow = canvas.locator(
				'.dataviews-view-table tbody tr',
				{ hasText: 'Locked row' }
			);
			await expect( lockedRow ).toContainText( 'Todo' );
			await expect(
				lockedRow.locator( '.cortext-editable-cell__shell[tabindex]' )
			).toHaveCount( 0 );
		} );
	} );

	test.describe( 'in the properties panel', () => {
		function property( name ) {
			return canvas
				.locator( '.cortext-row-detail__properties' )
				.getByRole( 'button', { name, exact: true } );
		}

		test.beforeEach( async ( { admin, page } ) => {
			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.row.id }`
			);
			canvas = page.frameLocator( '[name="editor-canvas"]' );
			await expect( property( 'Status' ) ).toBeVisible();
		} );

		test( 'Status: Escape after a pick stays on the property, not the canvas', async ( {
			page,
			requestUtils,
		} ) => {
			await property( 'Status' ).focus();
			await page.keyboard.press( 'Enter' );
			await expect(
				page.getByRole( 'textbox', { name: 'Search or create option' } )
			).toBeFocused();
			await page.keyboard.type( 'Done' );
			await page
				.getByRole( 'button', { name: 'Done', exact: true } )
				.focus();
			await page.keyboard.press( 'Enter' );
			await expect( property( 'Status' ) ).toBeFocused();
			await expect( property( 'Status' ) ).toHaveText( 'Done' );

			// Picking closed the menu already, so this Escape has nothing
			// to close. It used to send focus to the canvas.
			await page.keyboard.press( 'Escape' );
			await expect( property( 'Status' ) ).toBeFocused();
			await expectCanvasStopUnfocused( page );
			await expect
				.poll( () =>
					savedMeta(
						requestUtils,
						fixture.row.id,
						fixture.keys.status
					)
				)
				.toBe( 'Done' );
		} );

		test( 'text: Escape puts back what was there and keeps focus', async ( {
			page,
			requestUtils,
		} ) => {
			const notes = canvas.getByRole( 'textbox', { name: 'Notes' } );
			await notes.focus();
			await notes.evaluate( ( field ) =>
				field.setSelectionRange(
					field.value.length,
					field.value.length
				)
			);
			await page.keyboard.type( ' and more' );
			// The typed value saves on its own after a pause.
			await expect
				.poll( () =>
					savedMeta(
						requestUtils,
						fixture.row.id,
						fixture.keys.notes
					)
				)
				.toBe( 'Draft and more' );
			await page.keyboard.press( 'Escape' );

			await expect( notes ).toHaveValue( 'Draft' );
			await expect( notes ).toBeFocused();
			await expectCanvasStopUnfocused( page );
			await expect
				.poll( () =>
					savedMeta(
						requestUtils,
						fixture.row.id,
						fixture.keys.notes
					)
				)
				.toBe( 'Draft' );
		} );

		test( 'date: opens on the chosen day and Escape returns to the property', async ( {
			page,
		} ) => {
			await property( 'Due' ).focus();
			await page.keyboard.press( 'Enter' );
			await expect(
				page.getByRole( 'button', { name: /June 20, 2026/ } )
			).toBeFocused();
			await page.keyboard.press( 'Escape' );
			await expect( property( 'Due' ) ).toBeFocused();
			await page.keyboard.press( 'Escape' );
			await expect( property( 'Due' ) ).toBeFocused();
			await expectCanvasStopUnfocused( page );
		} );

		test( 'relation: Escape returns to the property, twice', async ( {
			page,
		} ) => {
			await property( 'Project' ).focus();
			await page.keyboard.press( 'Enter' );
			await expect(
				page.getByRole( 'searchbox', { name: 'Search' } )
			).toBeFocused();
			await page.keyboard.press( 'Escape' );
			await expect( property( 'Project' ) ).toBeFocused();
			await page.keyboard.press( 'Escape' );
			await expect( property( 'Project' ) ).toBeFocused();
			await expectCanvasStopUnfocused( page );
		} );
	} );
} );
