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
			calendar.getByRole( 'button', { name: 'Draft the brief' } )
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
			calendar.getByRole( 'button', { name: 'Someday' } )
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
	} );
} );
