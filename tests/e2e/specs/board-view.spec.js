/**
 * E2E coverage for the board layout of a collection view.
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
		// Best-effort cleanup; failures here should not mask the test result.
	}
}

function dataViewBlockMarkup( collectionId, view ) {
	return `<!-- wp:cortext/data-view ${ JSON.stringify( {
		collectionId,
		view_list: [
			{
				slug: 'default',
				title: 'Table',
				view: {
					type: 'table',
					fields: [],
					sort: { field: 'title', direction: 'asc' },
					filters: [],
					calculations: {},
					perPage: 25,
					search: '',
					layout: {},
					...view,
				},
			},
		],
	} ) } /-->`;
}

async function createBoardFixture( requestUtils ) {
	const suffix = Date.now().toString( 36 ).slice( -5 );
	const fixture = { rows: [] };
	fixture.collection = await requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: { title: `E2E Board ${ suffix }`, status: 'private' },
	} );
	fixture.status = await requestUtils.rest( {
		method: 'POST',
		path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
		data: {
			title: 'Status',
			type: 'select',
			status_groups: true,
			options: [
				{ value: 'Todo', label: 'Todo', group: 'todo' },
				{ value: 'Doing', label: 'Doing', group: 'in_progress' },
				{ value: 'Review', label: 'Review', group: 'in_progress' },
				{ value: 'Done', label: 'Done', group: 'done' },
			],
		},
	} );
	fixture.priority = await requestUtils.rest( {
		method: 'POST',
		path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
		data: {
			title: 'Priority',
			type: 'select',
			options: [
				{ value: 'High', label: 'High', color: 'red' },
				{ value: 'Low', label: 'Low', color: 'gray' },
			],
		},
	} );
	fixture.tags = await requestUtils.rest( {
		method: 'POST',
		path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
		data: {
			title: 'Tags',
			type: 'multiselect',
			options: [
				{ value: 'ui', label: 'UI' },
				{ value: 'api', label: 'API' },
				{ value: 'docs', label: 'Docs' },
			],
		},
	} );
	const statusKey = `field-${ fixture.status.id }`;
	const priorityKey = `field-${ fixture.priority.id }`;
	const tagsKey = `field-${ fixture.tags.id }`;
	for ( const [ title, status, priority, tags ] of [
		[ 'Draft the brief', 'Todo', 'High', [ 'docs' ] ],
		[ 'Build the board', 'Doing', 'High', [ 'ui', 'api' ] ],
		[ 'Review the copy', 'Review', 'Low', [ 'docs' ] ],
		[ 'Ship it', 'Done', 'Low', [ 'api' ] ],
	] ) {
		fixture.rows.push(
			await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title,
					status: 'private',
					cortext_trait: fixture.collection.id,
					meta: {
						[ statusKey ]: status,
						[ priorityKey ]: priority,
						[ tagsKey ]: tags,
					},
				},
			} )
		);
	}
	return { ...fixture, statusKey, priorityKey, tagsKey };
}

async function boardColumns( canvas ) {
	return canvas
		.locator( '.cortext-board__column' )
		.evaluateAll( ( columns ) =>
			columns.map( ( column ) => [
				column.getAttribute( 'aria-label' ),
				Array.from(
					column.querySelectorAll( '.cortext-board__card-title' ),
					( title ) => title.textContent.trim()
				),
			] )
		);
}

// Drags a card by pointer onto a target: a column, or a card it should land
// above (`edge: 'top'`) or below (`edge: 'bottom'`).
async function dragCard( page, card, target, { edge } = {} ) {
	const from = await card.boundingBox();
	const to = await target.boundingBox();
	let toY = to.y + 60;
	if ( edge === 'top' ) {
		toY = to.y + 4;
	} else if ( edge === 'bottom' ) {
		toY = to.y + to.height - 4;
	}
	await page.mouse.move( from.x + from.width / 2, from.y + 12 );
	await page.mouse.down();
	await page.mouse.move( from.x + from.width / 2 + 10, from.y + 20, {
		steps: 4,
	} );
	await page.mouse.move( to.x + to.width / 2, toY, { steps: 12 } );
	await page.mouse.up();
}

async function rowMeta( requestUtils, rowId, key ) {
	const record = await requestUtils.rest( {
		path: `/wp/v2/crtxt_documents/${ rowId }`,
		params: { context: 'edit' },
	} );
	return record.meta?.[ key ];
}

async function dataViewAttributes( page ) {
	return page.evaluate( () => {
		const block = window.wp.data
			.select( 'core/block-editor' )
			.getBlocks()
			.find( ( entry ) => entry.name === 'cortext/data-view' );
		const attributes = JSON.parse( JSON.stringify( block.attributes ) );
		return { ...attributes, view: attributes.view_list?.[ 0 ]?.view };
	} );
}

test.describe( 'Board view', () => {
	let fixture;

	test.beforeEach( async ( { requestUtils } ) => {
		fixture = await createBoardFixture( requestUtils );
	} );

	test.afterEach( async ( { requestUtils } ) => {
		await deleteIfCreated(
			requestUtils,
			fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
		);
		for ( const row of fixture.rows ) {
			await deleteIfCreated(
				requestUtils,
				`/wp/v2/crtxt_documents/${ row.id }`
			);
		}
		for ( const field of [
			fixture.status,
			fixture.priority,
			fixture.tags,
		] ) {
			await deleteIfCreated(
				requestUtils,
				field && `/wp/v2/crtxt_fields/${ field.id }`
			);
		}
		await deleteIfCreated(
			requestUtils,
			fixture.collection &&
				`/wp/v2/crtxt_documents/${ fixture.collection.id }`
		);
	} );

	test( 'switches a table to a board and regroups its columns', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		fixture.page = await requestUtils.rest( {
			method: 'POST',
			path: '/wp/v2/crtxt_documents',
			data: {
				title: 'Board switch',
				status: 'private',
				content: dataViewBlockMarkup( fixture.collection.id ),
			},
		} );
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ fixture.page.id }`
		);
		const canvas = page.frameLocator( '[name="editor-canvas"]' );
		await expect(
			canvas.locator( '.dataviews-view-table' ).getByText( 'Ship it' )
		).toBeVisible();

		await canvas.getByRole( 'button', { name: 'Layout' } ).click();
		await page.getByRole( 'menuitemradio', { name: 'Board' } ).click();

		await expect
			.poll( () => boardColumns( canvas ) )
			.toEqual( [
				[ 'Todo', [ 'Draft the brief' ] ],
				[ 'Doing', [ 'Build the board' ] ],
				[ 'Review', [ 'Review the copy' ] ],
				[ 'Done', [ 'Ship it' ] ],
			] );

		await canvas.getByRole( 'button', { name: 'Board columns' } ).click();
		await page
			.getByRole( 'menuitemradio', { name: 'One per group' } )
			.click();
		await expect
			.poll( () => boardColumns( canvas ) )
			.toEqual( [
				[ 'To-do', [ 'Draft the brief' ] ],
				[ 'In progress', [ 'Build the board', 'Review the copy' ] ],
				[ 'Done', [ 'Ship it' ] ],
			] );

		await canvas.getByRole( 'button', { name: 'Board columns' } ).click();
		await page.getByRole( 'menuitemradio', { name: 'Priority' } ).click();
		await expect
			.poll( () => boardColumns( canvas ) )
			.toEqual( [
				[ 'High', [ 'Build the board', 'Draft the brief' ] ],
				[ 'Low', [ 'Review the copy', 'Ship it' ] ],
			] );

		const { view } = await dataViewAttributes( page );
		expect( view.type ).toBe( 'board' );
		expect( view.layoutByType.board ).toMatchObject( {
			groupField: fixture.priorityKey,
			statusColumns: 'groups',
		} );

		await canvas.getByRole( 'button', { name: 'Layout' } ).click();
		await page.getByRole( 'menuitemradio', { name: 'Table' } ).click();
		await expect(
			canvas.locator( '.dataviews-view-table' ).getByText( 'Ship it' )
		).toBeVisible();
		await expect( canvas.locator( '.cortext-board' ) ).toHaveCount( 0 );
	} );

	test( 'renders a saved board and opens a row from a card', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		fixture.page = await requestUtils.rest( {
			method: 'POST',
			path: '/wp/v2/crtxt_documents',
			data: {
				title: 'Saved board',
				status: 'private',
				content: dataViewBlockMarkup( fixture.collection.id, {
					type: 'board',
					layout: { groupField: fixture.statusKey },
					layoutByType: {
						board: { groupField: fixture.statusKey },
					},
					fieldsByType: { board: [ fixture.priorityKey ] },
				} ),
			},
		} );
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ fixture.page.id }`
		);
		const canvas = page.frameLocator( '[name="editor-canvas"]' );
		await expect( canvas.locator( '.cortext-board' ) ).toBeVisible();

		await expect
			.poll( () => boardColumns( canvas ) )
			.toEqual( [
				[ 'Todo', [ 'Draft the brief' ] ],
				[ 'Doing', [ 'Build the board' ] ],
				[ 'Review', [ 'Review the copy' ] ],
				[ 'Done', [ 'Ship it' ] ],
			] );
		const todo = canvas.getByRole( 'region', { name: 'Todo' } );
		await expect( todo.getByText( 'High' ) ).toBeVisible();

		await todo
			.getByRole( 'button', { name: 'Draft the brief', exact: true } )
			.click();
		await expect(
			page.locator( '.cortext-row-detail__pane[data-interactive="true"]' )
		).toBeVisible();
	} );

	async function visitBoard(
		admin,
		page,
		requestUtils,
		layout,
		view = {},
		{ above = 0 } = {}
	) {
		fixture.page = await requestUtils.rest( {
			method: 'POST',
			path: '/wp/v2/crtxt_documents',
			data: {
				title: 'Board moves',
				status: 'private',
				content:
					'<!-- wp:paragraph --><p>Text above.</p><!-- /wp:paragraph -->'.repeat(
						above
					) +
					dataViewBlockMarkup( fixture.collection.id, {
						type: 'board',
						layout,
						layoutByType: { board: layout },
						...view,
					} ),
			},
		} );
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ fixture.page.id }`
		);
		const canvas = page.frameLocator( '[name="editor-canvas"]' );
		await expect( canvas.locator( '.cortext-board' ) ).toBeVisible();
		return canvas;
	}

	test( 'moves a card to another column and saves its new status', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const canvas = await visitBoard( admin, page, requestUtils, {
			groupField: fixture.statusKey,
		} );

		await dragCard(
			page,
			canvas
				.getByRole( 'region', { name: 'Todo' } )
				.locator( '.cortext-board__card' ),
			canvas.getByRole( 'region', { name: 'Done' } )
		);

		await expect
			.poll( () => boardColumns( canvas ) )
			.toEqual( [
				[ 'Todo', [] ],
				[ 'Doing', [ 'Build the board' ] ],
				[ 'Review', [ 'Review the copy' ] ],
				[ 'Done', [ 'Draft the brief', 'Ship it' ] ],
			] );
		await expect
			.poll( () =>
				rowMeta( requestUtils, fixture.rows[ 0 ].id, fixture.statusKey )
			)
			.toBe( 'Done' );
	} );

	test( 'outlines where a card will land and puts it back on Escape', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const canvas = await visitBoard( admin, page, requestUtils, {
			groupField: fixture.statusKey,
		} );
		const todo = canvas.getByRole( 'region', { name: 'Todo' } );
		// A column in full view: near its edge the board scrolls on its own,
		// which would move the column from under the pointer.
		const doing = canvas.getByRole( 'region', { name: 'Doing' } );
		const from = await todo.locator( '.cortext-board__card' ).boundingBox();
		const to = await doing.boundingBox();

		await page.mouse.move( from.x + from.width / 2, from.y + 12 );
		await page.mouse.down();
		await page.mouse.move( from.x + from.width / 2 + 10, from.y + 20, {
			steps: 4,
		} );
		await page.mouse.move( to.x + to.width / 2, to.y + 60, { steps: 12 } );

		// The card leaves its column, and the outline marks its place in the
		// column it would land in.
		await expect(
			doing.locator( '.cortext-board__drop-placeholder' )
		).toHaveCount( 1 );
		await expect(
			todo.locator( '.cortext-board__drop-placeholder' )
		).toHaveCount( 0 );
		await expect( todo.locator( '.cortext-board__card' ) ).toBeHidden();

		await page.keyboard.press( 'Escape' );
		await page.mouse.up();

		await expect
			.poll( () => boardColumns( canvas ) )
			.toEqual( [
				[ 'Todo', [ 'Draft the brief' ] ],
				[ 'Doing', [ 'Build the board' ] ],
				[ 'Review', [ 'Review the copy' ] ],
				[ 'Done', [ 'Ship it' ] ],
			] );
		await expect( todo.locator( '.cortext-board__card' ) ).toBeVisible();
		expect(
			await rowMeta(
				requestUtils,
				fixture.rows[ 0 ].id,
				fixture.statusKey
			)
		).toBe( 'Todo' );
	} );

	test( 'keeps the outline still while a card is held between two columns', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const canvas = await visitBoard( admin, page, requestUtils, {
			groupField: fixture.statusKey,
		} );
		const from = await canvas
			.getByRole( 'region', { name: 'Todo' } )
			.locator( '.cortext-board__card' )
			.boundingBox();
		const doing = await canvas
			.getByRole( 'region', { name: 'Doing' } )
			.boundingBox();
		const review = await canvas
			.getByRole( 'region', { name: 'Review' } )
			.boundingBox();

		// Held near its handle, the card overlaps both columns about equally.
		const grabX = from.x + from.width * 0.15;
		await page.mouse.move( grabX, from.y + 12 );
		await page.mouse.down();
		await page.mouse.move( grabX + 10, from.y + 20, { steps: 4 } );
		await page.mouse.move(
			( doing.x + doing.width + review.x ) / 2,
			doing.y + 45,
			{ steps: 12 }
		);
		await expect(
			canvas.locator( '.cortext-board__drop-placeholder' )
		).toHaveCount( 1 );

		// Once the last move is handled, the outline stays in one column.
		const moves = await canvas
			.locator( '.cortext-board' )
			.evaluate( async ( board ) => {
				const nextFrame = () =>
					new Promise( ( resolve ) =>
						window.requestAnimationFrame( resolve )
					);
				const place = () =>
					board
						.querySelector( '.cortext-board__drop-placeholder' )
						?.closest( '.cortext-board__column' )?.dataset.columnId;
				for ( let frame = 0; frame < 10; frame++ ) {
					await nextFrame();
				}
				let last = place();
				let changes = 0;
				for ( let frame = 0; frame < 30; frame++ ) {
					await nextFrame();
					const current = place();
					if ( current !== last ) {
						changes += 1;
						last = current;
					}
				}
				return changes;
			} );
		expect( moves ).toBe( 0 );
		await page.keyboard.press( 'Escape' );
		await page.mouse.up();
	} );

	test( 'keeps the page still and the focus on the handle in a keyboard move', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const canvas = await visitBoard(
			admin,
			page,
			requestUtils,
			{
				groupField: fixture.statusKey,
			},
			{},
			{ above: 30 }
		);
		const handle = canvas
			.getByRole( 'region', { name: 'Todo' } )
			.locator( '.cortext-board__card-handle' );

		await handle.scrollIntoViewIfNeeded();
		await handle.focus();
		const boardTop = () =>
			canvas
				.locator( '.cortext-board' )
				.evaluate( ( node ) =>
					Math.round( node.getBoundingClientRect().top )
				);
		const top = await boardTop();

		// The keyboard sensor listens from the next tick, so each key waits.
		await page.keyboard.press( 'Space' );
		await page.waitForTimeout( 300 );
		await page.keyboard.press( 'ArrowRight' );
		await page.waitForTimeout( 300 );
		expect( await boardTop() ).toBe( top );
		await page.keyboard.press( 'Space' );

		await expect(
			canvas
				.getByRole( 'region', { name: 'Doing' } )
				.locator( '.cortext-board__card', {
					hasText: 'Draft the brief',
				} )
		).toBeVisible();
		await expect(
			canvas
				.getByRole( 'region', { name: 'Doing' } )
				.locator( '.cortext-board__card', {
					hasText: 'Draft the brief',
				} )
				.locator( '.cortext-board__card-handle' )
		).toBeFocused();
	} );

	test( 'puts a card back when its new value fails to save', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const canvas = await visitBoard( admin, page, requestUtils, {
			groupField: fixture.statusKey,
		} );
		await page.route(
			new RegExp( `crtxt_documents/${ fixture.rows[ 0 ].id }(\\?|$)` ),
			( route ) =>
				[ 'POST', 'PUT' ].includes( route.request().method() )
					? route.fulfill( {
							status: 500,
							contentType: 'application/json',
							body: JSON.stringify( {
								code: 'e2e_failure',
								message: 'Save failed.',
							} ),
					  } )
					: route.continue()
		);

		await dragCard(
			page,
			canvas
				.getByRole( 'region', { name: 'Todo' } )
				.locator( '.cortext-board__card' ),
			canvas.getByRole( 'region', { name: 'Done' } )
		);

		await expect(
			page.locator( '.components-snackbar', {
				hasText: "Couldn't move the card.",
			} )
		).toBeVisible();
		await expect
			.poll( () => boardColumns( canvas ) )
			.toEqual( [
				[ 'Todo', [ 'Draft the brief' ] ],
				[ 'Doing', [ 'Build the board' ] ],
				[ 'Review', [ 'Review the copy' ] ],
				[ 'Done', [ 'Ship it' ] ],
			] );
		expect(
			await rowMeta(
				requestUtils,
				fixture.rows[ 0 ].id,
				fixture.statusKey
			)
		).toBe( 'Todo' );
	} );

	test( 'moves a Status card between groups to the first option of the group', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const canvas = await visitBoard( admin, page, requestUtils, {
			groupField: fixture.statusKey,
			statusColumns: 'groups',
		} );

		await dragCard(
			page,
			canvas.locator( '.cortext-board__card', { hasText: 'Ship it' } ),
			canvas.getByRole( 'region', { name: 'In progress' } )
		);

		await expect
			.poll( () =>
				rowMeta( requestUtils, fixture.rows[ 3 ].id, fixture.statusKey )
			)
			.toBe( 'Doing' );
	} );

	test( 'moves one value of a multi-select card and keeps the others', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const canvas = await visitBoard( admin, page, requestUtils, {
			groupField: fixture.tagsKey,
		} );

		await dragCard(
			page,
			canvas
				.getByRole( 'region', { name: 'UI' } )
				.locator( '.cortext-board__card', {
					hasText: 'Build the board',
				} ),
			canvas.getByRole( 'region', { name: 'Docs' } )
		);

		await expect
			.poll( () => boardColumns( canvas ) )
			.toEqual( [
				[ 'UI', [] ],
				[ 'API', [ 'Build the board', 'Ship it' ] ],
				[
					'Docs',
					[ 'Build the board', 'Draft the brief', 'Review the copy' ],
				],
			] );
		await expect
			.poll( () =>
				rowMeta( requestUtils, fixture.rows[ 1 ].id, fixture.tagsKey )
			)
			.toEqual( [ 'api', 'docs' ] );
	} );

	test( 'reorders cards within a column and keeps the order', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const canvas = await visitBoard(
			admin,
			page,
			requestUtils,
			{ groupField: fixture.priorityKey },
			{ sort: null }
		);
		const low = () => canvas.getByRole( 'region', { name: 'Low' } );
		const lowTitles = async () =>
			Object.fromEntries( await boardColumns( canvas ) ).Low;
		const [ first, second ] = await lowTitles();

		await dragCard(
			page,
			low().locator( '.cortext-board__card', { hasText: second } ),
			low().locator( '.cortext-board__card', { hasText: first } ),
			{ edge: 'top' }
		);
		await expect.poll( lowTitles ).toEqual( [ second, first ] );

		await page.reload();
		await expect( canvas.locator( '.cortext-board' ) ).toBeVisible();
		await expect.poll( lowTitles ).toEqual( [ second, first ] );
	} );

	test( 'drops a card at a place in another column', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const canvas = await visitBoard(
			admin,
			page,
			requestUtils,
			{ groupField: fixture.priorityKey },
			{ sort: null }
		);
		const highTitles = async () =>
			Object.fromEntries( await boardColumns( canvas ) ).High;
		const [ first, second ] = await highTitles();

		await dragCard(
			page,
			canvas.locator( '.cortext-board__card', { hasText: 'Ship it' } ),
			canvas
				.getByRole( 'region', { name: 'High' } )
				.locator( '.cortext-board__card', { hasText: first } ),
			{ edge: 'bottom' }
		);

		await expect.poll( highTitles ).toEqual( [ first, 'Ship it', second ] );
		await expect
			.poll( () =>
				rowMeta(
					requestUtils,
					fixture.rows[ 3 ].id,
					fixture.priorityKey
				)
			)
			.toBe( 'High' );
		await page.reload();
		await expect( canvas.locator( '.cortext-board' ) ).toBeVisible();
		await expect.poll( highTitles ).toEqual( [ first, 'Ship it', second ] );
	} );

	test( 'keeps a card in its new column when only its place fails to save', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const canvas = await visitBoard(
			admin,
			page,
			requestUtils,
			{ groupField: fixture.priorityKey },
			{ sort: null }
		);
		await page.route( /\/reorder(\?|$)/, ( route ) =>
			route.fulfill( {
				status: 500,
				contentType: 'application/json',
				body: JSON.stringify( {
					code: 'e2e_failure',
					message: 'Reorder failed.',
				} ),
			} )
		);
		const [ first ] = Object.fromEntries(
			await boardColumns( canvas )
		).High;

		await dragCard(
			page,
			canvas.locator( '.cortext-board__card', { hasText: 'Ship it' } ),
			canvas
				.getByRole( 'region', { name: 'High' } )
				.locator( '.cortext-board__card', { hasText: first } ),
			{ edge: 'top' }
		);

		await expect(
			page.locator( '.components-snackbar', {
				hasText: "Couldn't keep the card's place.",
			} )
		).toBeVisible();
		await expect
			.poll( () =>
				rowMeta(
					requestUtils,
					fixture.rows[ 3 ].id,
					fixture.priorityKey
				)
			)
			.toBe( 'High' );
		await expect
			.poll( async () =>
				Object.fromEntries(
					await boardColumns( canvas )
				).High.includes( 'Ship it' )
			)
			.toBe( true );
	} );

	test( 'saves quick drops one at a time and keeps their cards in place', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const canvas = await visitBoard( admin, page, requestUtils, {
			groupField: fixture.statusKey,
		} );
		const [ first, second ] = fixture.rows;
		const saves = [];
		const savePath = ( row ) =>
			new RegExp( `crtxt_documents/${ row.id }(\\?|$)` );
		page.on( 'request', ( request ) => {
			for ( const row of [ first, second ] ) {
				if (
					[ 'POST', 'PUT' ].includes( request.method() ) &&
					savePath( row ).test( request.url() )
				) {
					saves.push( `start ${ row.id }` );
				}
			}
		} );
		page.on( 'requestfinished', ( request ) => {
			if (
				[ 'POST', 'PUT' ].includes( request.method() ) &&
				savePath( first ).test( request.url() )
			) {
				saves.push( `end ${ first.id }` );
			}
		} );
		// The first save waits until the test has seen the second one wait.
		let releaseFirstSave;
		const firstSaveReleased = new Promise( ( resolve ) => {
			releaseFirstSave = resolve;
		} );
		await page.route( savePath( first ), async ( route ) => {
			if ( [ 'POST', 'PUT' ].includes( route.request().method() ) ) {
				await firstSaveReleased;
			}
			await route.continue();
		} );
		const done = () => canvas.getByRole( 'region', { name: 'Done' } );

		await dragCard(
			page,
			canvas.locator( '.cortext-board__card', {
				hasText: 'Draft the brief',
			} ),
			done()
		);
		await dragCard(
			page,
			canvas.locator( '.cortext-board__card', {
				hasText: 'Build the board',
			} ),
			done()
		);

		await expect( done().locator( '.cortext-board__card' ) ).toHaveCount(
			3
		);
		expect( saves ).toEqual( [ `start ${ first.id }` ] );
		releaseFirstSave();
		await expect
			.poll( () => rowMeta( requestUtils, second.id, fixture.statusKey ) )
			.toBe( 'Done' );
		expect( saves ).toEqual( [
			`start ${ first.id }`,
			`end ${ first.id }`,
			`start ${ second.id }`,
		] );
		await expect( done().locator( '.cortext-board__card' ) ).toHaveCount(
			3
		);
	} );

	test( 'asks before leaving while a move waits to be saved', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const canvas = await visitBoard( admin, page, requestUtils, {
			groupField: fixture.statusKey,
		} );
		const [ first, second ] = fixture.rows;
		let releaseFirstSave;
		const firstSaveReleased = new Promise( ( resolve ) => {
			releaseFirstSave = resolve;
		} );
		await page.route(
			new RegExp( `crtxt_documents/${ first.id }(\\?|$)` ),
			async ( route ) => {
				if ( [ 'POST', 'PUT' ].includes( route.request().method() ) ) {
					await firstSaveReleased;
				}
				await route.continue();
			}
		);
		const review = canvas.getByRole( 'region', { name: 'Review' } );
		for ( const title of [ 'Draft the brief', 'Build the board' ] ) {
			await dragCard(
				page,
				canvas.locator( '.cortext-board__card', { hasText: title } ),
				review
			);
		}
		await expect( review.locator( '.cortext-board__card' ) ).toHaveCount(
			3
		);

		// The second move waits for the first, so closing the page asks.
		const warning = page.waitForEvent( 'dialog' );
		await page.close( { runBeforeUnload: true } );
		const dialog = await warning;
		expect( dialog.type() ).toBe( 'beforeunload' );
		await dialog.dismiss();

		releaseFirstSave();
		await expect
			.poll( () => rowMeta( requestUtils, second.id, fixture.statusKey ) )
			.toBe( 'Review' );

		// With both saved, it closes without asking.
		await expect
			.poll( () =>
				page.evaluate( () => {
					const event = new window.Event( 'beforeunload', {
						cancelable: true,
					} );
					window.dispatchEvent( event );
					return event.defaultPrevented;
				} )
			)
			.toBe( false );
	} );

	test( 'drops a card in the gap between two cards', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const canvas = await visitBoard(
			admin,
			page,
			requestUtils,
			{ groupField: fixture.priorityKey },
			{ sort: null }
		);
		const high = canvas.getByRole( 'region', { name: 'High' } );
		const highTitles = async () =>
			Object.fromEntries( await boardColumns( canvas ) ).High;
		const [ first, second ] = await highTitles();
		const firstCard = await high
			.locator( '.cortext-board__card', { hasText: first } )
			.boundingBox();
		const secondCard = await high
			.locator( '.cortext-board__card', { hasText: second } )
			.boundingBox();
		const card = await canvas
			.locator( '.cortext-board__card', { hasText: 'Ship it' } )
			.boundingBox();

		await page.mouse.move( card.x + card.width / 2, card.y + 12 );
		await page.mouse.down();
		await page.mouse.move( card.x + card.width / 2 + 10, card.y + 20, {
			steps: 4,
		} );
		await page.mouse.move(
			firstCard.x + firstCard.width / 2,
			( firstCard.y + firstCard.height + secondCard.y ) / 2,
			{ steps: 12 }
		);
		await page.mouse.up();

		await expect.poll( highTitles ).toEqual( [ first, 'Ship it', second ] );
	} );

	test( 'keeps a sorted column in its sort order', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const canvas = await visitBoard( admin, page, requestUtils, {
			groupField: fixture.priorityKey,
		} );
		const low = canvas.getByRole( 'region', { name: 'Low' } );

		await dragCard(
			page,
			low.locator( '.cortext-board__card', { hasText: 'Ship it' } ),
			low.locator( '.cortext-board__card', {
				hasText: 'Review the copy',
			} ),
			{ edge: 'top' }
		);

		await expect
			.poll(
				async () =>
					Object.fromEntries( await boardColumns( canvas ) ).Low
			)
			.toEqual( [ 'Review the copy', 'Ship it' ] );
	} );

	test( 'loads the rest of a long column as it scrolls', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const titles = Array.from(
			{ length: 40 },
			( _, index ) => `Task ${ String( index + 1 ).padStart( 2, '0' ) }`
		);
		fixture.rows.push(
			...( await Promise.all(
				titles.map( ( title ) =>
					requestUtils.rest( {
						method: 'POST',
						path: '/wp/v2/crtxt_documents',
						data: {
							title,
							status: 'private',
							cortext_trait: fixture.collection.id,
							meta: { [ fixture.statusKey ]: 'Todo' },
						},
					} )
				)
			) )
		);
		fixture.page = await requestUtils.rest( {
			method: 'POST',
			path: '/wp/v2/crtxt_documents',
			data: {
				title: 'Long board',
				status: 'private',
				content: dataViewBlockMarkup( fixture.collection.id, {
					type: 'board',
					layout: { groupField: fixture.statusKey },
				} ),
			},
		} );
		const firstRead = page.waitForResponse( ( response ) =>
			decodeURIComponent( response.url() ).includes( 'columns[size]=25' )
		);
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ fixture.page.id }`
		);
		const { rows } = await ( await firstRead ).json();
		expect( rows ).toHaveLength( 28 );

		const todo = page
			.frameLocator( '[name="editor-canvas"]' )
			.getByRole( 'region', { name: 'Todo' } );
		await expect( todo.getByLabel( '41 documents' ) ).toBeVisible();
		await todo.locator( '.cortext-board__card' ).last().hover();
		await expect( todo.locator( '.cortext-board__card-title' ) ).toHaveText(
			[ 'Draft the brief', ...titles ]
		);
		await expect(
			todo.getByRole( 'button', { name: /^Load more/ } )
		).toHaveCount( 0 );
	} );

	test( 'creates a row from a column with the column’s value and opens it', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		// A page size smaller than the collection: the board has no pages, so
		// the new row still shows up.
		const canvas = await visitBoard(
			admin,
			page,
			requestUtils,
			{ groupField: fixture.statusKey },
			{ perPage: 2 }
		);
		await expect(
			canvas.locator( '.cortext-data-view__footer' )
		).toHaveCount( 0 );

		await canvas
			.getByRole( 'region', { name: 'Doing' } )
			.getByRole( 'button', { name: 'New' } )
			.click();

		const createdRows = async () => {
			const response = await requestUtils.rest( {
				path: `/cortext/v1/rows`,
				params: { trait: fixture.collection.id, per_page: 100 },
			} );
			return response.rows.filter(
				( row ) =>
					! fixture.rows.some( ( seeded ) => seeded.id === row.id )
			);
		};
		await expect
			.poll( async () =>
				( await createdRows() ).map(
					( row ) => row.meta?.[ fixture.statusKey ]
				)
			)
			.toEqual( [ 'Doing' ] );
		fixture.rows.push( ...( await createdRows() ) );
		// The opened row brings a second editor canvas; the board sits in the
		// page's, the first one.
		await expect(
			page
				.locator( 'iframe[name="editor-canvas"]' )
				.first()
				.contentFrame()
				.getByRole( 'region', { name: 'Doing' } )
				.locator( '.cortext-board__card' )
		).toHaveCount( 2 );
		await expect(
			page.locator( '.cortext-row-detail__pane[data-interactive="true"]' )
		).toBeVisible();
	} );
} );
