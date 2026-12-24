const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const { waitForDragKeys } = require( '../utils' );

async function createFixture( requestUtils ) {
	const suffix = Date.now().toString( 36 ).slice( -4 );
	const collection = await requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: { title: `E2E Option order ${ suffix }`, status: 'private' },
	} );
	const field = await requestUtils.rest( {
		method: 'POST',
		path: `/cortext/v1/collections/${ collection.id }/fields`,
		data: {
			title: 'Stage',
			type: 'select',
			status_groups: true,
			options: [
				{ value: 'brief', label: 'Brief', group: 'todo' },
				{ value: 'build', label: 'Build', group: 'in_progress' },
				{ value: 'ship', label: 'Ship', group: 'done' },
			],
		},
	} );
	const row = await requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: {
			title: 'Option order row',
			status: 'private',
			cortext_trait: collection.id,
		},
	} );
	return { collection, field, row };
}

async function deleteFixture( requestUtils, fixture ) {
	if ( fixture.field ) {
		await requestUtils
			.rest( {
				method: 'DELETE',
				path: `/wp/v2/crtxt_fields/${ fixture.field.id }`,
				params: { force: true },
			} )
			.catch( () => null );
	}
	for ( const doc of [ fixture.row, fixture.collection ] ) {
		if ( doc ) {
			await requestUtils
				.rest( {
					method: 'DELETE',
					path: `/wp/v2/crtxt_documents/${ doc.id }`,
					params: { force: true },
				} )
				.catch( () => null );
		}
	}
}

// Opens the row as a page and its Stage property's "Edit options…".
async function openEditOptions( admin, page, row ) {
	await admin.visitAdminPage(
		'admin.php',
		`page=cortext&p=/${ row.slug }-${ row.id }`
	);
	const canvas = page.frameLocator( '[name="editor-canvas"]' );
	await canvas
		.getByRole( 'button', { name: 'Configure Stage property' } )
		.click();
	await page.getByRole( 'menuitem', { name: 'Edit options…' } ).click();
	const popover = page.locator( '.cortext-edit-options-popover' );
	await expect(
		popover.getByRole( 'button', { name: 'Reorder option' } )
	).toHaveCount( 3 );
	return popover;
}

// Group titles and options, as the popover lists them.
function listed( popover ) {
	return popover
		.locator(
			'.cortext-edit-options-popover__list > .cortext-edit-options-popover__group, .cortext-edit-options-popover__list .cortext-edit-options-popover__row-chip'
		)
		.evaluateAll( ( nodes ) =>
			nodes.map( ( node ) => node.textContent.trim() )
		);
}

test.describe( 'Edit options order', () => {
	let fixture = {};

	test.afterEach( async ( { requestUtils } ) => {
		await deleteFixture( requestUtils, fixture );
		fixture = {};
	} );

	test( 'moves an option into another group by dragging its handle', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		fixture = await createFixture( requestUtils );
		const popover = await openEditOptions( admin, page, fixture.row );
		const handles = popover.getByRole( 'button', {
			name: 'Reorder option',
		} );
		const from = await handles.nth( 2 ).boundingBox();
		const to = await handles.nth( 0 ).boundingBox();

		await page.mouse.move(
			from.x + from.width / 2,
			from.y + from.height / 2
		);
		await page.mouse.down();
		await page.mouse.move( from.x + 6, from.y + 6, { steps: 4 } );
		await page.mouse.move( to.x + to.width / 2, to.y, { steps: 12 } );
		// The option's place shows the drop outline, and its lifted copy is
		// drawn over the popover.
		await expect(
			popover.locator(
				'.cortext-edit-options-popover__row.cortext-drop-placeholder'
			)
		).toHaveCount( 1 );
		await expect(
			page.locator(
				'.cortext-edit-options-popover__drag-copy.cortext-drag-lift'
			)
		).toHaveText( 'Ship' );
		await page.mouse.up();

		// Ship joins To-do, above Brief, and the popover stays open.
		await expect
			.poll( () => listed( popover ) )
			.toEqual( [
				'To-do',
				'Ship',
				'Brief',
				'In progress',
				'Build',
				'Done',
			] );
		await expect(
			page.locator( '.cortext-edit-options-popover__drag-copy' )
		).toHaveCount( 0 );

		await page.reload();
		const reopened = await openEditOptions( admin, page, fixture.row );
		await expect
			.poll( () => listed( reopened ) )
			.toEqual( [
				'To-do',
				'Ship',
				'Brief',
				'In progress',
				'Build',
				'Done',
			] );
	} );

	test( 'moves an option with the keyboard', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		fixture = await createFixture( requestUtils );
		const popover = await openEditOptions( admin, page, fixture.row );
		const briefHandle = popover
			.getByRole( 'button', { name: 'Reorder option' } )
			.first();

		// Escape cancels a move and leaves the popover open. Each key waits
		// for what the screen reader hears.
		await briefHandle.focus();
		await page.keyboard.press( 'Space' );
		await expect(
			page.getByRole( 'status' ).filter( { hasText: 'Picked up' } )
		).toBeAttached();
		await waitForDragKeys( page );
		await page.keyboard.press( 'ArrowDown' );
		await expect(
			page.getByRole( 'status' ).filter( { hasText: ' is over ' } )
		).toBeAttached();
		await page.keyboard.press( 'Escape' );
		await expect( popover ).toBeVisible();
		await expect( briefHandle ).toBeFocused();
		expect( await listed( popover ) ).toEqual( [
			'To-do',
			'Brief',
			'In progress',
			'Build',
			'Done',
			'Ship',
		] );

		// Down onto the In progress title moves Brief to the top of that
		// group, leaving To-do empty.
		await page.keyboard.press( 'Space' );
		await expect(
			page.getByRole( 'status' ).filter( { hasText: 'Picked up' } )
		).toBeAttached();
		await waitForDragKeys( page );
		await page.keyboard.press( 'ArrowDown' );
		await expect(
			page.getByRole( 'status' ).filter( { hasText: ' is over ' } )
		).toBeAttached();
		await page.keyboard.press( 'Space' );

		await expect
			.poll( () => listed( popover ) )
			.toEqual( [
				'To-do',
				'In progress',
				'Brief',
				'Build',
				'Done',
				'Ship',
			] );
		await expect( popover ).toBeVisible();
	} );
} );
