/**
 * E2E coverage for the calendar layout of a collection view.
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
		for ( const field of [ fixture.due, fixture.priority, fixture.when ] ) {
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

	async function visit( admin, page, requestUtils, view ) {
		fixture.page = await requestUtils.rest( {
			method: 'POST',
			path: '/wp/v2/crtxt_documents',
			data: {
				title: 'Calendar page',
				status: 'private',
				content: dataViewBlockMarkup( fixture.collection.id, view ),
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
		// By when they were created, every row is on today's hours, and opens
		// like any card, though the hours may have it out of view.
		await canvas.getByRole( 'button', { name: 'Calendar date' } ).click();
		await page.getByRole( 'menuitemradio', { name: 'Created' } ).click();
		await expect(
			calendar
				.locator( '.cortext-calendar__event' )
				.getByRole( 'button', { name: 'Someday', exact: true } )
		).toBeAttached();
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
	} );

	async function visitCalendar( admin, page, requestUtils ) {
		const canvas = await visit( admin, page, requestUtils, {
			type: 'calendar',
			layout: { dateField: fixture.dueKey },
			layoutByType: { calendar: { dateField: fixture.dueKey } },
		} );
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
		await page.keyboard.press( 'Space' );
		await page.keyboard.press( 'ArrowDown' );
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

	test( 'stretches a card and creates one across the days it’s dragged over', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const canvas = await visitCalendar( admin, page, requestUtils );

		const card = canvas
			.locator( '.cortext-calendar__item', {
				hasText: 'Draft the brief',
			} )
			.first();
		await card.hover();
		const edge = await card
			.locator( '.cortext-calendar__card-edge.is-end' )
			.boundingBox();
		const target = await dayCell( canvas, 11 ).boundingBox();
		await page.mouse.move( edge.x + 3, edge.y + edge.height / 2 );
		await page.mouse.down();
		await page.mouse.move(
			target.x + target.width / 2,
			edge.y + edge.height / 2,
			{ steps: 10 }
		);
		await page.mouse.up();
		await expect
			.poll( () =>
				rowMeta( requestUtils, fixture.rows[ 0 ].id, fixture.dueKey )
			)
			.toBe( `${ day( 10 ) }/${ day( 11 ) }` );

		await dayCell( canvas, 24 ).scrollIntoViewIfNeeded();
		const from = await dayCell( canvas, 22 ).boundingBox();
		const to = await dayCell( canvas, 24 ).boundingBox();
		await page.mouse.move(
			from.x + from.width / 2,
			from.y + from.height - 12
		);
		await page.mouse.down();
		await page.mouse.move( to.x + to.width / 2, to.y + to.height - 12, {
			steps: 10,
		} );
		await page.mouse.up();
		await expect(
			page.locator( '.cortext-row-detail__pane[data-interactive="true"]' )
		).toBeVisible();
		const rowId = Number(
			new URL( page.url() ).searchParams
				.get( 'peek' )
				?.split( ':' )[ 1 ]
				?.split( '-' )[ 0 ]
		);
		fixture.rows.push( { id: rowId } );
		await expect
			.poll( () => rowMeta( requestUtils, rowId, fixture.dueKey ) )
			.toBe( `${ day( 22 ) }/${ day( 24 ) }` );
	} );

	test( 'colors cards after an option property', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const canvas = await visitCalendar( admin, page, requestUtils );

		await canvas.getByRole( 'button', { name: 'Calendar date' } ).click();
		await page.getByRole( 'menuitemradio', { name: 'Priority' } ).click();
		const card = canvas
			.locator( '.cortext-calendar__card', {
				hasText: 'Draft the brief',
			} )
			.first();
		await expect( card ).toHaveClass( /is-colored/ );
		await expect( card ).toHaveAttribute(
			'style',
			/--cortext-item-bg: var\(--cortext-option-red-bg\)/
		);
	} );

	test( 'moves a meeting on the hours and creates one across them', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		fixture.when = await requestUtils.rest( {
			method: 'POST',
			path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
			data: { title: 'When', type: 'datetime' },
		} );
		const whenKey = `field-${ fixture.when.id }`;
		// Monday of this week, so the week on screen holds it.
		const monday = new Date();
		monday.setUTCDate(
			monday.getUTCDate() - ( ( monday.getUTCDay() + 6 ) % 7 )
		);
		const mondayDay = monday.toISOString().slice( 0, 10 );
		fixture.rows.push(
			await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Standup',
					status: 'private',
					cortext_trait: fixture.collection.id,
					meta: {
						[ whenKey ]: `${ mondayDay }T09:00:00/${ mondayDay }T09:30:00`,
					},
				},
			} )
		);
		const canvas = await visit( admin, page, requestUtils, {
			type: 'calendar',
			layout: { dateField: whenKey, scale: 'week' },
			layoutByType: {
				calendar: { dateField: whenKey, scale: 'week' },
			},
		} );

		await canvas.getByRole( 'button', { name: 'Move: Standup' } ).focus();
		await page.keyboard.press( 'ArrowDown' );
		await page.keyboard.press( 'ArrowDown' );
		await expect
			.poll( () =>
				rowMeta( requestUtils, fixture.rows.at( -1 ).id, whenKey )
			)
			.toBe(
				`${ mondayDay }T09:30:00+00:00/${ mondayDay }T10:00:00+00:00`
			);

		const column = canvas
			.getByRole( 'group', { name: /^Hours of / } )
			.first();
		await column.scrollIntoViewIfNeeded();
		const box = await column.boundingBox();
		const y = ( minute ) => box.y + ( minute / 60 ) * 48 + 2;
		await page.mouse.move( box.x + box.width / 2, y( 10 * 60 + 30 ) );
		await page.mouse.down();
		await page.mouse.move( box.x + box.width / 2, y( 11 * 60 + 30 ), {
			steps: 8,
		} );
		await page.mouse.up();
		await expect(
			page.locator( '.cortext-row-detail__pane[data-interactive="true"]' )
		).toBeVisible();
		const rowId = Number(
			new URL( page.url() ).searchParams
				.get( 'peek' )
				?.split( ':' )[ 1 ]
				?.split( '-' )[ 0 ]
		);
		fixture.rows.push( { id: rowId } );
		await expect
			.poll( () => rowMeta( requestUtils, rowId, whenKey ) )
			.toBe(
				`${ mondayDay }T10:30:00+00:00/${ mondayDay }T11:30:00+00:00`
			);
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
	test( 'hides weekends and lists the month as an agenda', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const canvas = await visitCalendar( admin, page, requestUtils );

		await canvas.getByRole( 'button', { name: 'Calendar date' } ).click();
		await page
			.getByRole( 'menuitemcheckbox', { name: 'Show weekends' } )
			.click();
		await page.keyboard.press( 'Escape' );
		await expect(
			canvas.locator( '.cortext-calendar__weekdays span' )
		).toHaveCount( 5 );

		await canvas
			.getByRole( 'button', { name: 'Agenda', exact: true } )
			.click();
		const agenda = canvas.locator( '.cortext-calendar__agenda' );
		await expect(
			agenda.getByRole( 'button', {
				name: 'Draft the brief',
				exact: true,
			} )
		).toBeVisible();
	} );
} );
