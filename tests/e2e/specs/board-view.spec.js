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
		view: {
			type: 'table',
			fields: [],
			sort: { field: 'title', direction: 'asc' },
			filters: [],
			calculations: {},
			perPage: 25,
			page: 1,
			search: '',
			layout: {},
			...view,
		},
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
	const statusKey = `field-${ fixture.status.id }`;
	const priorityKey = `field-${ fixture.priority.id }`;
	for ( const [ title, status, priority ] of [
		[ 'Draft the brief', 'Todo', 'High' ],
		[ 'Build the board', 'Doing', 'High' ],
		[ 'Review the copy', 'Review', 'Low' ],
		[ 'Ship it', 'Done', 'Low' ],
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
					},
				},
			} )
		);
	}
	return { ...fixture, statusKey, priorityKey };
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

async function dataViewAttributes( page ) {
	return page.evaluate( () => {
		const block = window.wp.data
			.select( 'core/block-editor' )
			.getBlocks()
			.find( ( entry ) => entry.name === 'cortext/data-view' );
		return JSON.parse( JSON.stringify( block.attributes ) );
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
		for ( const field of [ fixture.status, fixture.priority ] ) {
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

		await todo.getByRole( 'button', { name: 'Draft the brief' } ).click();
		await expect(
			page.locator( '.cortext-row-detail__pane[data-interactive="true"]' )
		).toBeVisible();
	} );
} );
