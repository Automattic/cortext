/**
 * E2E coverage for the timeline layout of a collection view.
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

// Days around today; the test site keeps UTC.
function daysFromToday( count ) {
	const date = new Date();
	date.setUTCDate( date.getUTCDate() + count );
	return date.toISOString().slice( 0, 10 );
}

async function createTimelineFixture( requestUtils ) {
	const suffix = Date.now().toString( 36 ).slice( -5 );
	const fixture = { rows: [] };
	fixture.collection = await requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: { title: `E2E Timeline ${ suffix }`, status: 'private' },
	} );
	fixture.dates = await requestUtils.rest( {
		method: 'POST',
		path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
		data: { title: 'Dates', type: 'date' },
	} );
	fixture.stage = await requestUtils.rest( {
		method: 'POST',
		path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
		data: {
			title: 'Stage',
			type: 'select',
			options: [
				{ value: 'Planned', label: 'Planned', color: 'blue' },
				{ value: 'Shipped', label: 'Shipped', color: 'green' },
			],
		},
	} );
	const datesKey = `field-${ fixture.dates.id }`;
	const stageKey = `field-${ fixture.stage.id }`;
	for ( const [ title, dates, stage ] of [
		[
			'Design review',
			`${ daysFromToday( -2 ) }/${ daysFromToday( 3 ) }`,
			'Planned',
		],
		[ 'Launch', daysFromToday( 6 ), 'Planned' ],
		[ 'Old release', daysFromToday( -10 ), 'Shipped' ],
		[ 'Someday', '', 'Planned' ],
	] ) {
		fixture.rows.push(
			await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title,
					status: 'private',
					cortext_trait: fixture.collection.id,
					meta: { [ datesKey ]: dates, [ stageKey ]: stage },
				},
			} )
		);
	}
	return { ...fixture, datesKey, stageKey };
}

async function savedView( page ) {
	return page.evaluate( () => {
		const block = window.wp.data
			.select( 'core/block-editor' )
			.getBlocks()
			.find( ( entry ) => entry.name === 'cortext/data-view' );
		return JSON.parse(
			JSON.stringify( block.attributes.view_list[ 0 ].view )
		);
	} );
}

async function rowMeta( requestUtils, rowId, key ) {
	const record = await requestUtils.rest( {
		path: `/wp/v2/crtxt_documents/${ rowId }`,
		params: { context: 'edit' },
	} );
	return record.meta?.[ key ];
}

// Presses on `target` at `at` (0 to 1 across it) and moves `dx` pixels.
async function dragBy( page, target, dx, { at = 0.5 } = {} ) {
	const box = await target.boundingBox();
	const x = box.x + box.width * at;
	const y = box.y + box.height / 2;
	await page.mouse.move( x, y );
	await page.mouse.down();
	await page.mouse.move( x + Math.sign( dx ) * 2, y, { steps: 2 } );
	await page.mouse.move( x + dx, y, { steps: 8 } );
	await page.mouse.up();
}

test.describe( 'Timeline view', () => {
	let fixture;

	test.beforeEach( async ( { requestUtils } ) => {
		fixture = await createTimelineFixture( requestUtils );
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
		for ( const field of [ fixture.dates, fixture.stage ] ) {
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
				title: 'Timeline page',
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

	test( 'switches a table to a timeline with a bar for each dated row', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const canvas = await visit( admin, page, requestUtils );
		await expect(
			canvas.locator( '.dataviews-view-table' ).getByText( 'Someday' )
		).toBeVisible();

		await canvas.getByRole( 'button', { name: 'Layout' } ).click();
		await page.getByRole( 'menuitemradio', { name: 'Timeline' } ).click();

		const timeline = canvas.locator( '.cortext-timeline' );
		await expect( timeline ).toBeVisible();
		const rows = timeline.getByRole( 'listitem' );
		await expect( rows ).toHaveCount( 4 );
		const review = rows.filter( { hasText: 'Design review' } );
		await expect(
			review.locator( '.cortext-timeline__bar' )
		).toBeVisible();
		await expect(
			rows
				.filter( { hasText: 'Someday' } )
				.locator( '.cortext-timeline__bar' )
		).toHaveCount( 0 );

		// A six-day range is six days wide.
		const bar = await review
			.locator( '.cortext-timeline__bar' )
			.boundingBox();
		expect( Math.round( bar.width ) ).toBe( 6 * 16 );

		// Today is in view.
		const today = await timeline
			.locator( '.cortext-timeline__today' )
			.boundingBox();
		const scroller = await timeline
			.locator( '.cortext-timeline__scroller' )
			.boundingBox();
		expect( today.x ).toBeGreaterThan( scroller.x );
		expect( today.x ).toBeLessThan( scroller.x + scroller.width );

		await timeline
			.getByRole( 'button', { name: 'Week', exact: true } )
			.click();
		await expect
			.poll(
				async () => ( await savedView( page ) ).layoutByType?.timeline
			)
			.toMatchObject( { scale: 'week' } );
	} );

	test( 'groups rows by the view’s group by', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const canvas = await visit( admin, page, requestUtils, {
			type: 'timeline',
			layout: { dateField: fixture.datesKey },
			layoutByType: { timeline: { dateField: fixture.datesKey } },
			groupBy: { field: fixture.stageKey, direction: 'asc' },
		} );

		const planned = canvas.getByRole( 'region', { name: 'Planned' } );
		await expect( planned.getByRole( 'listitem' ) ).toHaveCount( 3 );
		await expect(
			canvas
				.getByRole( 'region', { name: 'Shipped' } )
				.getByRole( 'button', { name: 'Old release', exact: true } )
		).toBeVisible();
	} );

	async function visitTimeline( admin, page, requestUtils ) {
		const canvas = await visit( admin, page, requestUtils, {
			type: 'timeline',
			layout: { dateField: fixture.datesKey },
			layoutByType: { timeline: { dateField: fixture.datesKey } },
		} );
		await expect( canvas.locator( '.cortext-timeline' ) ).toBeVisible();
		return canvas;
	}

	test( 'moves and resizes a bar with the mouse and the keyboard', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const canvas = await visitTimeline( admin, page, requestUtils );
		const review = fixture.rows[ 0 ];
		const range = ( from, to ) =>
			`${ daysFromToday( from ) }/${ daysFromToday( to ) }`;

		// The month scale is 16 pixels a day.
		await dragBy(
			page,
			canvas.getByRole( 'button', { name: 'Move Design review' } ),
			48
		);
		await expect
			.poll( () => rowMeta( requestUtils, review.id, fixture.datesKey ) )
			.toBe( range( 1, 6 ) );

		await dragBy(
			page,
			canvas.getByRole( 'button', { name: 'End of Design review' } ),
			32
		);
		await expect
			.poll( () => rowMeta( requestUtils, review.id, fixture.datesKey ) )
			.toBe( range( 1, 8 ) );

		await canvas
			.getByRole( 'button', { name: 'Start of Design review' } )
			.focus();
		await page.keyboard.press( 'ArrowLeft' );
		await expect
			.poll( () => rowMeta( requestUtils, review.id, fixture.datesKey ) )
			.toBe( range( 0, 8 ) );
		await expect(
			canvas.getByRole( 'button', { name: 'Start of Design review' } )
		).toBeFocused();

		await canvas
			.getByRole( 'button', { name: 'Move Design review' } )
			.focus();
		await page.keyboard.press( 'Shift+ArrowLeft' );
		await expect
			.poll( () => rowMeta( requestUtils, review.id, fixture.datesKey ) )
			.toBe( range( -7, 1 ) );
	} );

	test( 'gives a row without dates the ones drawn on its track', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const canvas = await visitTimeline( admin, page, requestUtils );
		const today = await canvas
			.locator( '.cortext-timeline__today' )
			.boundingBox();
		const someday = await canvas
			.getByRole( 'listitem' )
			.filter( { hasText: 'Someday' } )
			.boundingBox();
		const y = someday.y + someday.height / 2;

		// From two days after today to four days after.
		await page.mouse.move( today.x + 2 * 16 + 4, y );
		await page.mouse.down();
		await page.mouse.move( today.x + 3 * 16, y, { steps: 3 } );
		await page.mouse.move( today.x + 4 * 16 + 4, y, { steps: 6 } );
		await page.mouse.up();

		await expect
			.poll( () =>
				rowMeta( requestUtils, fixture.rows[ 3 ].id, fixture.datesKey )
			)
			.toBe( `${ daysFromToday( 2 ) }/${ daysFromToday( 4 ) }` );
	} );
	test( 'shows a date without an end as a milestone and leads to bars out of view', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const canvas = await visitTimeline( admin, page, requestUtils );
		const launch = canvas
			.getByRole( 'listitem' )
			.filter( { hasText: 'Launch' } );
		await expect( launch.locator( '.cortext-timeline__bar' ) ).toHaveClass(
			/is-milestone/
		);

		const scroller = canvas.locator( '.cortext-timeline__scroller' );
		await scroller.evaluate( ( el ) => {
			el.scrollLeft = el.scrollWidth;
		} );
		const arrow = launch.locator( '.cortext-timeline__offscreen' );
		await expect( arrow ).toBeVisible();
		await arrow.click();
		await expect(
			launch.locator( '.cortext-timeline__bar' )
		).toBeInViewport();
	} );
} );
