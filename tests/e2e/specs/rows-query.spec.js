/**
 * E2E coverage for server-backed row query behavior.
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

function rowsPath( params ) {
	const query = new URLSearchParams();
	for ( const [ key, value ] of Object.entries( params ) ) {
		query.append( key, String( value ) );
	}
	return `/cortext/v1/rows?${ query.toString() }`;
}

async function queryRows( requestUtils, collectionId, params = {} ) {
	return requestUtils.rest( {
		path: rowsPath( {
			trait: collectionId,
			per_page: 100,
			...params,
		} ),
	} );
}

function rowIds( response ) {
	return response.rows.map( ( row ) => row.id );
}

async function createField(
	requestUtils,
	collectionId,
	title,
	type,
	extra = {}
) {
	return requestUtils.rest( {
		method: 'POST',
		path: `/cortext/v1/collections/${ collectionId }/fields`,
		data: {
			title,
			type,
			...extra,
		},
	} );
}

async function createRowsQueryFixture( requestUtils ) {
	const suffix = `${ Date.now().toString( 36 ).slice( -5 ) }${ Math.random()
		.toString( 36 )
		.slice( 2, 4 ) }`;

	const collection = await requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: {
			title: `E2E Rows ${ suffix }`,
			status: 'private',
		},
	} );

	const fields = {
		status: await createField(
			requestUtils,
			collection.id,
			'Status',
			'text'
		),
		notes: await createField(
			requestUtils,
			collection.id,
			'Notes',
			'text'
		),
		score: await createField(
			requestUtils,
			collection.id,
			'Score',
			'number'
		),
		due: await createField( requestUtils, collection.id, 'Due', 'date' ),
		// Options out of alphabetical order, so option order is visible.
		phase: await createField(
			requestUtils,
			collection.id,
			'Phase',
			'select',
			{
				options: [
					{ value: 'gamma', label: 'Gamma' },
					{ value: 'alpha', label: 'Alpha' },
					{ value: 'beta', label: 'Beta' },
				],
			}
		),
	};

	const rows = {};
	// Create rows out of title order so ID order never matches a sorted result.
	for ( const spec of [
		{
			key: 'bravo',
			title: 'Bravo',
			status: 'blue',
			notes: 'needle in the meta field',
			score: '10',
			due: '2026-03-01',
			phase: 'gamma',
		},
		{
			key: 'charlie',
			title: 'Charlie',
			status: 'blue',
			notes: 'ordinary note',
			score: '2',
			due: '2026-01-01',
			phase: 'alpha',
		},
		{
			key: 'alpha',
			title: 'Alpha',
			status: 'red',
			notes: 'ordinary note',
			score: '9',
			due: '2026-02-01',
			phase: 'beta',
		},
	] ) {
		rows[ spec.key ] = await requestUtils.rest( {
			method: 'POST',
			path: '/wp/v2/crtxt_documents',
			data: {
				title: spec.title,
				status: 'private',
				cortext_trait: collection.id,
				meta: {
					[ `field-${ fields.status.id }` ]: spec.status,
					[ `field-${ fields.notes.id }` ]: spec.notes,
					[ `field-${ fields.score.id }` ]: spec.score,
					[ `field-${ fields.due.id }` ]: spec.due,
					[ `field-${ fields.phase.id }` ]: spec.phase,
				},
			},
		} );
	}

	return { collection, fields, rows };
}

test.describe( 'rows endpoint server query', () => {
	test( 'searches meta, applies grouped filters, and sorts supported fields', async ( {
		requestUtils,
	} ) => {
		let fixture;
		try {
			fixture = await createRowsQueryFixture( requestUtils );
			const { collection, fields, rows } = fixture;

			const search = await queryRows( requestUtils, collection.id, {
				search: 'needle',
			} );
			expect( rowIds( search ) ).toEqual( [ rows.bravo.id ] );

			const grouped = await queryRows( requestUtils, collection.id, {
				'sort[field]': 'title',
				'sort[direction]': 'asc',
				'filters[0][relation]': 'AND',
				'filters[0][filters][0][field]': 'title',
				'filters[0][filters][0][operator]': 'notContains',
				'filters[0][filters][0][value]': 'Charlie',
				'filters[0][filters][1][relation]': 'OR',
				'filters[0][filters][1][filters][0][field]': `field-${ fields.status.id }`,
				'filters[0][filters][1][filters][0][operator]': 'is',
				'filters[0][filters][1][filters][0][value]': 'red',
				'filters[0][filters][1][filters][1][field]': `field-${ fields.score.id }`,
				'filters[0][filters][1][filters][1][operator]': 'greaterThan',
				'filters[0][filters][1][filters][1][value]': 9,
			} );
			expect( rowIds( grouped ) ).toEqual( [
				rows.alpha.id,
				rows.bravo.id,
			] );

			const titleSort = await queryRows( requestUtils, collection.id, {
				'sort[field]': 'title',
				'sort[direction]': 'asc',
			} );
			expect( rowIds( titleSort ) ).toEqual( [
				rows.alpha.id,
				rows.bravo.id,
				rows.charlie.id,
			] );

			const numberSort = await queryRows( requestUtils, collection.id, {
				'sort[field]': `field-${ fields.score.id }`,
				'sort[direction]': 'asc',
			} );
			expect( rowIds( numberSort ) ).toEqual( [
				rows.charlie.id,
				rows.alpha.id,
				rows.bravo.id,
			] );

			const dateSort = await queryRows( requestUtils, collection.id, {
				'sort[field]': `field-${ fields.due.id }`,
				'sort[direction]': 'asc',
			} );
			expect( rowIds( dateSort ) ).toEqual( [
				rows.charlie.id,
				rows.alpha.id,
				rows.bravo.id,
			] );

			const selectSort = await queryRows( requestUtils, collection.id, {
				'sort[field]': `field-${ fields.phase.id }`,
				'sort[direction]': 'asc',
			} );
			expect( rowIds( selectSort ) ).toEqual( [
				rows.bravo.id,
				rows.charlie.id,
				rows.alpha.id,
			] );

			const selectGroup = await queryRows( requestUtils, collection.id, {
				'group[field]': `field-${ fields.phase.id }`,
				'group[direction]': 'desc',
				'sort[field]': 'title',
				'sort[direction]': 'asc',
			} );
			expect( rowIds( selectGroup ) ).toEqual( [
				rows.alpha.id,
				rows.charlie.id,
				rows.bravo.id,
			] );

			const textGroup = await queryRows( requestUtils, collection.id, {
				'group[field]': `field-${ fields.status.id }`,
				'group[direction]': 'asc',
				'sort[field]': `field-${ fields.score.id }`,
				'sort[direction]': 'desc',
			} );
			expect( rowIds( textGroup ) ).toEqual( [
				rows.bravo.id,
				rows.charlie.id,
				rows.alpha.id,
			] );
		} finally {
			if ( fixture ) {
				for ( const row of Object.values( fixture.rows ) ) {
					await deleteIfCreated(
						requestUtils,
						`/wp/v2/crtxt_documents/${ row.id }`
					);
				}
				for ( const field of Object.values( fixture.fields ) ) {
					await deleteIfCreated(
						requestUtils,
						`/wp/v2/crtxt_fields/${ field.id }`
					);
				}
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
				);
			}
		}
	} );

	test( 'lists one level of a collection with sub-items when asked for one', async ( {
		requestUtils,
	} ) => {
		let fixture;
		const hierarchyFieldIds = [];
		try {
			fixture = await createRowsQueryFixture( requestUtils );
			const { collection, fields, rows } = fixture;
			const parentField = await createField(
				requestUtils,
				collection.id,
				'Parent',
				'relation',
				{
					related_collection_id: collection.id,
					reverse_title: 'Sub-items',
					sub_items: true,
				}
			);
			hierarchyFieldIds.push( parentField.id );
			const parentKey = `field-${ parentField.id }`;
			const putUnder = ( row, parent ) =>
				requestUtils.rest( {
					method: 'POST',
					path: `/wp/v2/crtxt_documents/${ row.id }`,
					data: { meta: { [ parentKey ]: [ parent.id ] } },
				} );

			// Charlie goes under Bravo, and Alpha under Charlie.
			await putUnder( rows.charlie, rows.bravo );
			await putUnder( rows.alpha, rows.charlie );

			// Without `parent` every level comes back, each row with its place.
			const everyLevel = await queryRows( requestUtils, collection.id );
			expect( everyLevel.collection.sub_items.parent_field ).toBe(
				parentKey
			);
			hierarchyFieldIds.push(
				Number(
					everyLevel.collection.sub_items.children_field.replace(
						'field-',
						''
					)
				)
			);
			expect( everyLevel.total ).toBe( 3 );
			const byId = Object.fromEntries(
				everyLevel.rows.map( ( row ) => [ row.id, row ] )
			);
			expect( byId[ rows.bravo.id ] ).toMatchObject( {
				parent: 0,
				child_count: 1,
			} );
			expect( byId[ rows.charlie.id ] ).toMatchObject( {
				parent: rows.bravo.id,
				child_count: 1,
			} );
			expect( byId[ rows.alpha.id ] ).toMatchObject( {
				parent: rows.charlie.id,
				child_count: 0,
			} );

			const topLevel = await queryRows( requestUtils, collection.id, {
				parent: 0,
			} );
			expect( rowIds( topLevel ) ).toEqual( [ rows.bravo.id ] );
			expect( topLevel.total ).toBe( 1 );

			// Calculations cover the level the request lists.
			const scoreKey = `field-${ fields.score.id }`;
			const topLevelSum = await queryRows( requestUtils, collection.id, {
				parent: 0,
				[ `calculations[${ scoreKey }]` ]: 'sum',
			} );
			expect( topLevelSum.calculations[ scoreKey ].value ).toBe( 10 );

			const subItems = await queryRows( requestUtils, collection.id, {
				parent: rows.bravo.id,
			} );
			expect( rowIds( subItems ) ).toEqual( [ rows.charlie.id ] );

			// Sorting by a number property reads through the field-value index.
			const scoreSort = {
				'sort[field]': scoreKey,
				'sort[direction]': 'asc',
			};
			const sortedTopLevel = await queryRows(
				requestUtils,
				collection.id,
				{ parent: 0, ...scoreSort }
			);
			expect( rowIds( sortedTopLevel ) ).toEqual( [ rows.bravo.id ] );
			const sortedSubItems = await queryRows(
				requestUtils,
				collection.id,
				{ parent: rows.charlie.id, ...scoreSort }
			);
			expect( rowIds( sortedSubItems ) ).toEqual( [ rows.alpha.id ] );

			// Search reaches every level unless the request asks for one.
			const search = await queryRows( requestUtils, collection.id, {
				search: 'Alpha',
			} );
			expect( rowIds( search ) ).toEqual( [ rows.alpha.id ] );
			const topLevelSearch = await queryRows(
				requestUtils,
				collection.id,
				{ search: 'Alpha', parent: 0 }
			);
			expect( rowIds( topLevelSearch ) ).toEqual( [] );

			// A document can't go under one of its own sub-items.
			await expect(
				putUnder( rows.bravo, rows.alpha )
			).rejects.toMatchObject( { code: 'cortext_sub_item_cycle' } );

			// Trash takes sub-items along. One restored on its own, with its
			// parent still in Trash, lists at the top level.
			await requestUtils.rest( {
				method: 'DELETE',
				path: `/wp/v2/crtxt_documents/${ rows.bravo.id }`,
			} );
			const afterTrash = await queryRows( requestUtils, collection.id );
			expect( rowIds( afterTrash ) ).toEqual( [] );

			await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/documents/${ rows.charlie.id }/restore`,
			} );
			const afterRestore = await queryRows( requestUtils, collection.id, {
				parent: 0,
			} );
			expect( rowIds( afterRestore ) ).toEqual( [ rows.charlie.id ] );
			expect( afterRestore.rows[ 0 ] ).toMatchObject( {
				parent: 0,
				child_count: 1,
			} );
		} finally {
			if ( fixture ) {
				for ( const row of Object.values( fixture.rows ) ) {
					await deleteIfCreated(
						requestUtils,
						`/wp/v2/crtxt_documents/${ row.id }`
					);
				}
				for ( const fieldId of [
					...hierarchyFieldIds,
					...Object.values( fixture.fields ).map(
						( field ) => field.id
					),
				] ) {
					await deleteIfCreated(
						requestUtils,
						`/wp/v2/crtxt_fields/${ fieldId }`
					);
				}
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
				);
			}
		}
	} );
} );
