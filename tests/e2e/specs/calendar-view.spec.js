/**
 * E2E coverage for the calendar layout of a collection view.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const { waitForDragKeys } = require( '../utils' );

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
					sort: null,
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

// Days in the month the calendar opens on. The test site keeps UTC.
const MONTH = new Date().toISOString().slice( 0, 7 );
const day = ( date ) => `${ MONTH }-${ String( date ).padStart( 2, '0' ) }`;

async function createCalendarFixture( requestUtils ) {
	const suffix = Date.now().toString( 36 ).slice( -5 );
	const fixture = { rows: [] };
	fixture.collection = await requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: { title: `E2E Calendar ${ suffix }`, status: 'private' },
	} );
	fixture.due = await requestUtils.rest( {
		method: 'POST',
		path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
		data: { title: 'Due', type: 'date' },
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
	const dueKey = `field-${ fixture.due.id }`;
	const priorityKey = `field-${ fixture.priority.id }`;
	for ( const [ title, due, priority ] of [
		[ 'Draft the brief', day( 10 ), 'High' ],
		[ 'Launch week', `${ day( 12 ) }/${ day( 16 ) }`, 'Low' ],
		[ 'Someday', '', 'Low' ],
	] ) {
		fixture.rows.push(
			await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title,
					status: 'private',
					cortext_trait: fixture.collection.id,
					meta: { [ dueKey ]: due, [ priorityKey ]: priority },
				},
			} )
		);
	}
	return { ...fixture, dueKey, priorityKey };
}

// The card titles of each week that shows any.
async function calendarWeeks( canvas ) {
	return canvas.locator( '.cortext-calendar__week' ).evaluateAll( ( weeks ) =>
		weeks
			.map( ( week ) => [
				week.getAttribute( 'aria-label' ),
				Array.from(
					week.querySelectorAll( '.cortext-board__card-title' ),
					( title ) => title.textContent.trim()
				),
			] )
			.filter( ( [ , titles ] ) => titles.length > 0 )
			.map( ( [ , titles ] ) => titles )
	);
}

async function rowMeta( requestUtils, rowId, key ) {
	const record = await requestUtils.rest( {
		path: `/wp/v2/crtxt_documents/${ rowId }`,
		params: { context: 'edit' },
	} );
	return record.meta?.[ key ];
}

function dayCell( canvas, date ) {
	return canvas.locator(
		`.cortext-calendar__day:not(.is-outside):has(.cortext-calendar__day-number:text-is("${ date }"))`
	);
}

// Drags a card by pointer, from `at` (0 to 1 across the card) to a day.
async function dragCard( page, card, target, { at = 0.5, beforeDrop } = {} ) {
	const from = await card.boundingBox();
	const to = await target.boundingBox();
	const startX = from.x + from.width * at;
	const startY = from.y + from.height / 2;
	await page.mouse.move( startX, startY );
	await page.mouse.down();
	await page.mouse.move( startX + 10, startY + 10, { steps: 4 } );
	await page.mouse.move( to.x + to.width / 2, to.y + to.height / 2, {
		steps: 12,
	} );
	await beforeDrop?.();
	await page.mouse.up();
}

test.describe( 'Calendar view', () => {
	let fixture;

	test.beforeEach( async ( { requestUtils } ) => {
		fixture = await createCalendarFixture( requestUtils );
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
		for ( const field of [ fixture.due, fixture.priority ] ) {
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

	async function visit(
		admin,
		page,
		requestUtils,
		view,
		{ above = 0 } = {}
	) {
		fixture.page = await requestUtils.rest( {
			method: 'POST',
			path: '/wp/v2/crtxt_documents',
			data: {
				title: 'Calendar page',
				status: 'private',
				content:
					'<!-- wp:paragraph --><p>Text above.</p><!-- /wp:paragraph -->'.repeat(
						above
					) + dataViewBlockMarkup( fixture.collection.id, view ),
			},
		} );
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ fixture.page.id }`
		);
		return page.frameLocator( '[name="editor-canvas"]' );
	}

	test( 'switches a table to a calendar and puts rows on their days', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const canvas = await visit( admin, page, requestUtils );
		await expect(
			canvas.locator( '.dataviews-view-table' ).getByText( 'Someday' )
		).toBeVisible();

		await canvas.getByRole( 'button', { name: 'Layout' } ).click();
		await page.getByRole( 'menuitemradio', { name: 'Calendar' } ).click();

		const calendar = canvas.locator( '.cortext-calendar' );
		await expect( calendar ).toBeVisible();
		await expect(
			calendar.getByRole( 'button', {
				name: 'Draft the brief',
				exact: true,
			} )
		).toBeVisible();
		await expect(
			calendar.locator( '.cortext-calendar__card', {
				hasText: 'Launch week',
			} )
		).not.toHaveCount( 0 );
		await expect( calendar.getByText( 'Someday' ) ).toHaveCount( 0 );

		await calendar
			.getByRole( 'button', { name: '1 without a date' } )
			.click();
		await expect(
			calendar
				.getByRole( 'region', { name: 'Without a date' } )
				.getByText( 'Someday' )
		).toBeVisible();

		await calendar
			.getByRole( 'button', { name: 'Week', exact: true } )
			.click();
		// By when they were created, every row is on today.
		await canvas.getByRole( 'button', { name: 'Calendar date' } ).click();
		await page.getByRole( 'menuitemradio', { name: 'Created' } ).click();
		await expect(
			calendar.getByRole( 'button', { name: 'Someday', exact: true } )
		).toBeVisible();
		const view = await page.evaluate( () => {
			const block = window.wp.data
				.select( 'core/block-editor' )
				.getBlocks()
				.find( ( entry ) => entry.name === 'cortext/data-view' );
			return JSON.parse(
				JSON.stringify( block.attributes.view_list[ 0 ].view )
			);
		} );
		expect( view.type ).toBe( 'calendar' );
		expect( view.layoutByType.calendar ).toMatchObject( {
			dateField: 'created_at',
			scale: 'week',
		} );
	} );

	test( 'keeps the view’s filters and search', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const canvas = await visit( admin, page, requestUtils, {
			type: 'calendar',
			layout: { dateField: fixture.dueKey },
			layoutByType: { calendar: { dateField: fixture.dueKey } },
			filters: [
				{
					field: fixture.priorityKey,
					operator: 'isAny',
					value: [ 'Low' ],
				},
			],
		} );

		await expect( canvas.locator( '.cortext-calendar' ) ).toBeVisible();
		await expect.poll( () => calendarWeeks( canvas ) ).not.toEqual( [] );
		const titles = ( await calendarWeeks( canvas ) ).flat();
		expect( titles ).toContain( 'Launch week' );
		expect( titles ).not.toContain( 'Draft the brief' );

		await canvas.getByRole( 'searchbox' ).fill( 'nothing like this' );
		await expect.poll( () => calendarWeeks( canvas ) ).toEqual( [] );
		await expect(
			canvas.getByText( 'No results', { exact: true } )
		).toBeVisible();

		// Two months on, a match says where it is and takes the calendar there.
		for ( let i = 0; i < 2; i++ ) {
			await canvas.getByRole( 'button', { name: 'Next month' } ).click();
		}
		await canvas.getByRole( 'searchbox' ).fill( 'launch' );
		await canvas.getByRole( 'button', { name: /^1 match in / } ).click();
		await expect
			.poll( async () => ( await calendarWeeks( canvas ) ).flat() )
			.toContain( 'Launch week' );
		await expect(
			canvas.locator( '.cortext-calendar__title' )
		).toBeFocused();
	} );

	async function visitCalendar( admin, page, requestUtils, options ) {
		const canvas = await visit(
			admin,
			page,
			requestUtils,
			{
				type: 'calendar',
				layout: { dateField: fixture.dueKey },
				layoutByType: { calendar: { dateField: fixture.dueKey } },
			},
			options
		);
		await expect( canvas.locator( '.cortext-calendar' ) ).toBeVisible();
		return canvas;
	}

	test( 'moves a card and a range to other days', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const canvas = await visitCalendar( admin, page, requestUtils );

		await dragCard(
			page,
			canvas.locator( '.cortext-calendar__card', {
				hasText: 'Draft the brief',
			} ),
			dayCell( canvas, 11 )
		);
		await expect
			.poll( () =>
				rowMeta( requestUtils, fixture.rows[ 0 ].id, fixture.dueKey )
			)
			.toBe( day( 11 ) );

		// Grabbed by its first day, the range keeps its length.
		await dragCard(
			page,
			canvas
				.locator( '.cortext-calendar__card', {
					hasText: 'Launch week',
				} )
				.first(),
			dayCell( canvas, 13 ),
			{
				at: 0.05,
				// One outline takes the days it will cover, as the board marks
				// where a card lands, and the card in hand is a day wide.
				beforeDrop: async () => {
					const outline = canvas.locator(
						'.cortext-board__drop-placeholder'
					);
					const pieces = await outline.count();
					let days = 0;
					for ( let index = 0; index < pieces; index++ ) {
						const box = await outline.nth( index ).boundingBox();
						const width = (
							await dayCell( canvas, 13 ).boundingBox()
						).width;
						days += Math.round( box.width / width );
					}
					expect( days ).toBe( 5 );
					const overlay = await canvas
						.locator( '.cortext-calendar__card.is-overlay' )
						.boundingBox();
					const cell = await dayCell( canvas, 13 ).boundingBox();
					expect(
						Math.abs( overlay.width - cell.width )
					).toBeLessThan( 4 );
				},
			}
		);
		await expect
			.poll( () =>
				rowMeta( requestUtils, fixture.rows[ 1 ].id, fixture.dueKey )
			)
			.toBe( `${ day( 13 ) }/${ day( 17 ) }` );
	} );

	test( 'moves a card by keyboard and gives a row without a date its day', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const canvas = await visitCalendar( admin, page, requestUtils );

		await canvas
			.getByRole( 'button', { name: 'Move: Draft the brief' } )
			.focus();
		// Keys sent before the drag listens for them are lost, so follow what
		// it reads out.
		const announced = canvas.locator( '[id^="DndLiveRegion"]' );
		await page.keyboard.press( 'Space' );
		await expect(
			announced.filter( { hasText: / is over .* 10\.$/ } )
		).toBeAttached();
		await waitForDragKeys( page );
		await page.keyboard.press( 'ArrowDown' );
		await expect(
			announced.filter( { hasText: / is over .* 17\.$/ } )
		).toBeAttached();
		await page.keyboard.press( 'Space' );
		await expect
			.poll( () =>
				rowMeta( requestUtils, fixture.rows[ 0 ].id, fixture.dueKey )
			)
			.toBe( day( 17 ) );

		await canvas
			.getByRole( 'button', { name: '1 without a date' } )
			.click();
		await dragCard(
			page,
			canvas
				.getByRole( 'region', { name: 'Without a date' } )
				.locator( '.cortext-calendar__card' ),
			dayCell( canvas, 20 ),
			{ at: 0.2 }
		);
		await expect
			.poll( () =>
				rowMeta( requestUtils, fixture.rows[ 2 ].id, fixture.dueKey )
			)
			.toBe( day( 20 ) );
	} );

	test( 'keeps the page still while a card moves by keyboard', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const canvas = await visitCalendar( admin, page, requestUtils, {
			above: 30,
		} );
		const handle = canvas.getByRole( 'button', {
			name: 'Move: Draft the brief',
		} );
		await handle.scrollIntoViewIfNeeded();
		await handle.focus();
		const calendarTop = () =>
			canvas
				.locator( '.cortext-calendar' )
				.evaluate( ( node ) =>
					Math.round( node.getBoundingClientRect().top )
				);
		const top = await calendarTop();

		// The keyboard sensor listens from the next tick, so each key waits.
		for ( const key of [ 'Space', 'ArrowDown', 'ArrowDown' ] ) {
			await page.keyboard.press( key );
			await page.waitForTimeout( 300 );
		}
		expect( await calendarTop() ).toBe( top );
		await page.keyboard.press( 'Space' );

		await expect
			.poll( () =>
				rowMeta( requestUtils, fixture.rows[ 0 ].id, fixture.dueKey )
			)
			.toBe( day( 24 ) );
		await expect( handle ).toBeFocused();
	} );

	test( 'opens a document from anywhere on its card in a narrow calendar', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		await page.setViewportSize( { width: 390, height: 844 } );
		const canvas = await visitCalendar( admin, page, requestUtils );
		const card = canvas.locator( '.cortext-calendar__card', {
			hasText: 'Draft the brief',
		} );

		// Where a wider calendar has the handle.
		await card.scrollIntoViewIfNeeded();
		const box = await card.boundingBox();
		await page.mouse.click( box.x + box.width - 8, box.y + 12 );

		await expect
			.poll( () => new URL( page.url() ).searchParams.get( 'peek' ) )
			.toMatch( new RegExp( `:${ fixture.rows[ 0 ].id }(-|$)` ) );
	} );

	test( 'adds the date property a collection lacks and shows by it', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		for ( const { id } of [ fixture.due, fixture.priority ] ) {
			await requestUtils.rest( {
				method: 'DELETE',
				path: `/wp/v2/crtxt_fields/${ id }`,
				params: { force: true },
			} );
		}
		const canvas = await visit( admin, page, requestUtils, {
			type: 'calendar',
			layout: { dateField: 'created_at' },
			layoutByType: { calendar: { dateField: 'created_at' } },
		} );
		await canvas
			.getByRole( 'button', { name: 'Add a date property' } )
			.click();

		await expect(
			canvas.getByRole( 'button', { name: '3 without a date' } )
		).toBeVisible();
		await expect(
			canvas.getByText( /This collection has no date property/ )
		).toBeHidden();
		await expect(
			canvas.locator( '.cortext-calendar__title' )
		).toBeFocused();
	} );

	test( 'creates a document on a day', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const canvas = await visitCalendar( admin, page, requestUtils );

		const target = dayCell( canvas, 22 );
		await target.hover();
		await target
			.getByRole( 'button', { name: /^New document on / } )
			.click();

		const pane = page.locator(
			'.cortext-row-detail__pane[data-interactive="true"]'
		);
		await expect( pane ).toBeVisible();
		const rowId = Number(
			new URL( page.url() ).searchParams
				.get( 'peek' )
				?.split( ':' )[ 1 ]
				?.split( '-' )[ 0 ]
		);
		fixture.rows.push( { id: rowId } );
		await expect
			.poll( () => rowMeta( requestUtils, rowId, fixture.dueKey ) )
			.toBe( day( 22 ) );
	} );
} );
