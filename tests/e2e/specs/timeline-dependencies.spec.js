/**
 * E2E coverage for dependencies between documents on the timeline.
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

function timelineBlockMarkup( collectionId, datesKey ) {
	return `<!-- wp:cortext/data-view ${ JSON.stringify( {
		collectionId,
		view_list: [
			{
				slug: 'default',
				title: 'Timeline',
				view: {
					type: 'timeline',
					fields: [],
					sort: null,
					filters: [],
					calculations: {},
					perPage: 25,
					search: '',
					layout: { dateField: datesKey },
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

async function createFixture(
	requestUtils,
	{ dependencies, status = 'private' }
) {
	const suffix = Date.now().toString( 36 ).slice( -5 );
	const fixture = { rows: [], fields: [] };
	fixture.collection = await requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: { title: `E2E Dependencies ${ suffix }`, status },
	} );
	const dates = await requestUtils.rest( {
		method: 'POST',
		path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
		data: { title: 'Dates', type: 'date' },
	} );
	fixture.fields.push( dates );
	fixture.datesKey = `field-${ dates.id }`;
	for ( const [ title, range ] of [
		[ 'Design', `${ daysFromToday( -3 ) }/${ daysFromToday( 1 ) }` ],
		[ 'Build', `${ daysFromToday( 2 ) }/${ daysFromToday( 6 ) }` ],
		[ 'Launch', `${ daysFromToday( 5 ) }/${ daysFromToday( 7 ) }` ],
	] ) {
		fixture.rows.push(
			await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title,
					status,
					cortext_trait: fixture.collection.id,
					meta: { [ fixture.datesKey ]: range },
				},
			} )
		);
	}
	if ( dependencies ) {
		const blockedBy = await requestUtils.rest( {
			method: 'POST',
			path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
			data: {
				title: 'Blocked by',
				type: 'relation',
				related_collection_id: fixture.collection.id,
				reverse_title: 'Blocking',
				dependencies: true,
			},
		} );
		fixture.fields.push( blockedBy );
		const [ design, build, launch ] = fixture.rows;
		// Build starts after Design ends; Launch starts before Build ends.
		for ( const [ row, blocker ] of [
			[ build, design ],
			[ launch, build ],
		] ) {
			await requestUtils.rest( {
				method: 'POST',
				path: `/wp/v2/crtxt_documents/${ row.id }`,
				data: {
					meta: { [ `field-${ blockedBy.id }` ]: [ blocker.id ] },
				},
			} );
		}
	}
	fixture.page = await requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: {
			title: 'Dependencies page',
			status,
			content: timelineBlockMarkup(
				fixture.collection.id,
				fixture.datesKey
			),
		},
	} );
	return fixture;
}

test.describe( 'Timeline dependencies', () => {
	let fixture;

	test.afterEach( async ( { requestUtils } ) => {
		for ( const doc of [ fixture.page, ...fixture.rows ] ) {
			await deleteIfCreated(
				requestUtils,
				doc && `/wp/v2/crtxt_documents/${ doc.id }`
			);
		}
		const record = await requestUtils
			.rest( {
				path: `/wp/v2/crtxt_documents/${ fixture.collection.id }`,
				params: { context: 'edit' },
			} )
			.catch( () => null );
		for ( const id of record?.meta?.cortext_fields ?? [] ) {
			await deleteIfCreated(
				requestUtils,
				`/wp/v2/crtxt_fields/${ id }`
			);
		}
		await deleteIfCreated(
			requestUtils,
			`/wp/v2/crtxt_documents/${ fixture.collection.id }`
		);
	} );

	test( 'draws an arrow to each document that waits on another', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		fixture = await createFixture( requestUtils, { dependencies: true } );
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ fixture.page.id }`
		);
		const canvas = page.frameLocator( '[name="editor-canvas"]' );
		const timeline = canvas.locator( '.cortext-timeline' );

		await expect(
			timeline.locator( '.cortext-timeline__arrow' )
		).toHaveCount( 2 );
		await expect(
			timeline.locator( '.cortext-timeline__arrow.is-late' )
		).toHaveCount( 1 );
		const launch = timeline
			.getByRole( 'listitem' )
			.filter( { hasText: 'Launch' } );
		await expect( launch ).toContainText( 'Blocked by: Build.' );
		await expect( launch ).toContainText( 'Starts before Build ends.' );

		// The arrow ends at the start of Build's bar, in the middle of its row.
		const gap = await timeline
			.locator( '.cortext-timeline__arrow:not(.is-late)' )
			.evaluate( ( path, rowId ) => {
				const point = path.getPointAtLength( path.getTotalLength() );
				const svg = path.ownerSVGElement.getBoundingClientRect();
				const bar = path.ownerDocument
					.querySelector(
						`[data-row-id="${ rowId }"] .cortext-timeline__bar`
					)
					.getBoundingClientRect();
				return {
					x: Math.abs( svg.x + point.x - bar.x ),
					y: Math.abs( svg.y + point.y - ( bar.y + bar.height / 2 ) ),
				};
			}, fixture.rows[ 1 ].id );
		expect( gap.x ).toBeLessThan( 2 );
		expect( gap.y ).toBeLessThan( 2 );

		// The view can hide them.
		await canvas.getByRole( 'button', { name: 'Dependencies' } ).click();
		await page
			.getByRole( 'menuitemcheckbox', { name: 'Show arrows' } )
			.click();
		await expect(
			timeline.locator( '.cortext-timeline__arrow' )
		).toHaveCount( 0 );
	} );

	test( 'refuses documents that would wait on each other', async ( {
		requestUtils,
	} ) => {
		fixture = await createFixture( requestUtils, { dependencies: true } );
		const [ design, build, launch ] = fixture.rows;
		const blockedBy = `field-${ fixture.fields[ 1 ].id }`;
		const record = await requestUtils.rest( {
			path: `/wp/v2/crtxt_fields/${ fixture.fields[ 1 ].id }`,
			params: { context: 'edit' },
		} );
		const blocking = `field-${ record.meta.relation_reverse_field_id }`;

		// Design would wait on Launch, which waits on Build, which waits on
		// Design; from either side of the relation, and both in one request.
		for ( const [ row, meta ] of [
			[ design, { [ blockedBy ]: [ launch.id ] } ],
			[ launch, { [ blocking ]: [ design.id ] } ],
			[
				design,
				{ [ blocking ]: [ build.id ], [ blockedBy ]: [ build.id ] },
			],
		] ) {
			await expect(
				requestUtils.rest( {
					method: 'POST',
					path: `/wp/v2/crtxt_documents/${ row.id }`,
					data: { meta },
				} )
			).rejects.toMatchObject( { code: 'cortext_dependency_cycle' } );
		}

		const stored = await requestUtils.rest( {
			path: `/wp/v2/crtxt_documents/${ design.id }`,
			params: { context: 'edit' },
		} );
		expect( stored.meta[ blockedBy ] ?? [] ).toEqual( [] );

		// A refused request leaves the other relations it carried as they
		// were, on both sides.
		const related = await requestUtils.rest( {
			method: 'POST',
			path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
			data: {
				title: 'Related',
				type: 'relation',
				related_collection_id: fixture.collection.id,
				reverse_title: 'Related to',
			},
		} );
		const relatedKey = `field-${ related.id }`;
		await expect(
			requestUtils.rest( {
				method: 'POST',
				path: `/wp/v2/crtxt_documents/${ design.id }`,
				data: {
					meta: {
						[ relatedKey ]: [ build.id ],
						[ blockedBy ]: [ launch.id ],
					},
				},
			} )
		).rejects.toMatchObject( { code: 'cortext_dependency_cycle' } );
		const relatedRecord = await requestUtils.rest( {
			path: `/wp/v2/crtxt_fields/${ related.id }`,
			params: { context: 'edit' },
		} );
		const relatedToKey = `field-${ relatedRecord.meta.relation_reverse_field_id }`;
		for ( const [ row, key ] of [
			[ design, relatedKey ],
			[ build, relatedToKey ],
		] ) {
			const record = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ row.id }`,
				params: { context: 'edit' },
			} );
			expect( record.meta[ key ] ?? [] ).toEqual( [] );
		}
	} );

	test( 'links documents by dragging and unlinks them from the arrow', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		fixture = await createFixture( requestUtils, { dependencies: true } );
		const [ design, , launch ] = fixture.rows;
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ fixture.page.id }`
		);
		const canvas = page.frameLocator( '[name="editor-canvas"]' );
		const timeline = canvas.locator( '.cortext-timeline' );
		await expect(
			timeline.locator( '.cortext-timeline__arrow' )
		).toHaveCount( 2 );

		// Launch waits on Design too, dragged from Design's dot.
		const designRow = timeline.locator( `[data-row-id="${ design.id }"]` );
		// Design's bar a little in from the side column, with room after it,
		// once the timeline has scrolled to today, which would undo it.
		const scroller = timeline.locator( '.cortext-timeline__scroller' );
		await expect
			.poll( () =>
				scroller.evaluate( ( element ) => element.scrollLeft )
			)
			.toBeGreaterThan( 0 );
		await scroller.evaluate( ( element, id ) => {
			const bar = element.querySelector(
				`[data-row-id="${ id }"] .cortext-timeline__bar`
			);
			element.scrollLeft = parseFloat( bar.style.insetInlineStart ) - 60;
		}, design.id );
		// Hovering the row itself would scroll its middle, months away, into
		// view.
		await designRow.locator( '.cortext-timeline__bar' ).hover();
		const dot = await designRow
			.locator( '.cortext-timeline__link' )
			.boundingBox();
		const target = await timeline
			.locator( `[data-row-id="${ launch.id }"] .cortext-timeline__bar` )
			.boundingBox();
		await page.mouse.move( dot.x + 6, dot.y + 6 );
		await page.mouse.down();
		await page.mouse.move( dot.x + 20, dot.y + 20, { steps: 4 } );
		await page.mouse.move( target.x + 10, target.y + target.height / 2, {
			steps: 8,
		} );
		await page.mouse.up();
		await expect(
			timeline.locator( '.cortext-timeline__arrow' )
		).toHaveCount( 3 );
		const blockedBy = `field-${ fixture.fields[ 1 ].id }`;
		const blockerIds = async () => {
			const record = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ launch.id }`,
				params: { context: 'edit' },
			} );
			return ( record.meta[ blockedBy ] ?? [] )
				.map( ( ref ) => Number( ref.id ?? ref ) )
				.sort();
		};
		await expect
			.poll( blockerIds )
			.toEqual( [ design.id, fixture.rows[ 1 ].id ].sort() );

		// Clicking that arrow offers to remove it.
		const frame = await page
			.locator( '[name="editor-canvas"]' )
			.boundingBox();
		const middle = await timeline
			.locator( '.cortext-timeline__arrow-target' )
			.nth( 2 )
			.evaluate( ( path ) => {
				const point = path.getPointAtLength(
					path.getTotalLength() / 2
				);
				const svg = path.ownerSVGElement.getBoundingClientRect();
				return { x: svg.x + point.x, y: svg.y + point.y };
			} );
		await page.mouse.click( frame.x + middle.x, frame.y + middle.y );
		const menu = page.locator( '.cortext-timeline__dependencies' );
		await expect( menu ).toContainText( 'Launch waits on Design.' );
		await menu
			.getByRole( 'button', { name: 'Remove', exact: true } )
			.click();
		await expect(
			timeline.locator( '.cortext-timeline__arrow' )
		).toHaveCount( 2 );
		await expect.poll( blockerIds ).toEqual( [ fixture.rows[ 1 ].id ] );
	} );

	test( 'pushes what waits on a document when it moves', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		fixture = await createFixture( requestUtils, { dependencies: true } );
		const [ , build, launch ] = fixture.rows;
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ fixture.page.id }`
		);
		const canvas = page.frameLocator( '[name="editor-canvas"]' );
		const dates = async ( row ) => {
			const record = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ row.id }`,
				params: { context: 'edit' },
			} );
			return record.meta[ fixture.datesKey ];
		};

		// A week later, Design ends after Build starts: Build starts the day
		// after Design ends, and Launch the day after Build ends.
		await canvas.getByRole( 'button', { name: 'Move Design' } ).focus();
		await page.keyboard.press( 'Shift+ArrowRight' );
		await expect
			.poll( () => dates( build ) )
			.toBe( `${ daysFromToday( 9 ) }/${ daysFromToday( 13 ) }` );
		await expect
			.poll( () => dates( launch ) )
			.toBe( `${ daysFromToday( 14 ) }/${ daysFromToday( 16 ) }` );
		await expect(
			canvas.locator( '.cortext-timeline__arrow.is-late' )
		).toHaveCount( 0 );
	} );

	test( 'draws the arrows on a published page', async ( {
		page,
		requestUtils,
	} ) => {
		fixture = await createFixture( requestUtils, {
			dependencies: true,
			status: 'publish',
		} );
		await page.goto( `/cortext/${ fixture.page.slug }/` );

		const timeline = page.locator( '.cortext-timeline' );
		await expect(
			timeline.locator( '.cortext-timeline__arrow' )
		).toHaveCount( 2 );
		await expect(
			timeline.locator( '.cortext-timeline__arrow.is-late' )
		).toHaveCount( 1 );
		await expect(
			timeline.getByRole( 'listitem' ).filter( { hasText: 'Launch' } )
		).toContainText( 'Starts before Build ends.' );
		await expect(
			timeline.locator( '.cortext-timeline__link' )
		).toHaveCount( 0 );
	} );

	test( 'turns dependencies on from the timeline', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		fixture = await createFixture( requestUtils, { dependencies: false } );
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ fixture.page.id }`
		);
		const canvas = page.frameLocator( '[name="editor-canvas"]' );
		await expect( canvas.locator( '.cortext-timeline' ) ).toBeVisible();

		await canvas.getByRole( 'button', { name: 'Dependencies' } ).click();
		await page
			.getByRole( 'menuitem', { name: 'Add Blocked by and Blocking' } )
			.click();

		await expect
			.poll( async () => {
				const record = await requestUtils.rest( {
					path: `/wp/v2/crtxt_documents/${ fixture.collection.id }`,
					params: { context: 'edit' },
				} );
				return record.meta?.cortext_dependencies?.field ?? 0;
			} )
			.toBeGreaterThan( 0 );

		await canvas.getByRole( 'button', { name: 'Dependencies' } ).click();
		await expect(
			page.getByRole( 'menuitemcheckbox', { name: 'Show arrows' } )
		).toBeVisible();
	} );
} );
