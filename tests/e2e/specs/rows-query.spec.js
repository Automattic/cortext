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

	test( 'sorts relations by the title of their first visible chip', async ( {
		requestUtils,
	} ) => {
		const suffix = `${ Date.now()
			.toString( 36 )
			.slice( -5 ) }${ Math.random().toString( 36 ).slice( 2, 4 ) }`;
		const created = { documents: [], fields: [] };
		const createDocument = async ( data ) => {
			const document = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: { status: 'private', ...data },
			} );
			created.documents.push( document );
			return document;
		};

		try {
			const targetCollection = await createDocument( {
				title: `E2E Relation Targets ${ suffix }`,
			} );
			created.fields.push(
				await createField(
					requestUtils,
					targetCollection.id,
					'Notes',
					'text'
				)
			);
			const collection = await createDocument( {
				title: `E2E Relation Sort ${ suffix }`,
			} );
			const keep = await createField(
				requestUtils,
				collection.id,
				'Keep',
				'text'
			);
			const relation = await createField(
				requestUtils,
				collection.id,
				'Related',
				'relation',
				{
					related_collection_id: targetCollection.id,
					relation_multiple: true,
				}
			);
			created.fields.push( keep, relation );
			const relationKey = `field-${ relation.id }`;
			const keepKey = `field-${ keep.id }`;

			const targets = {};
			for ( const [ key, title, status ] of [
				[ 'zebra', 'Zebra' ],
				[ 'apple', 'apple' ],
				// Chips show every target outside the Trash, whatever its status.
				[ 'mango', 'Mango', 'pending' ],
				[ 'lemon', 'Lemon' ],
				[ 'trashed', 'Aardvark' ],
				[ 'untitled', '' ],
			] ) {
				targets[ key ] = await createDocument( {
					title,
					cortext_trait: targetCollection.id,
					...( status ? { status } : {} ),
				} );
			}

			const rows = {};
			// Create rows out of sorted order so ID order never matches.
			for ( const [ key, related, kept ] of [
				[ 'zebra', [ targets.zebra.id ], 'yes' ],
				[ 'empty', [], 'yes' ],
				[ 'apple', [ targets.apple.id ], 'no' ],
				[ 'mango', [ targets.mango.id, targets.apple.id ], 'yes' ],
				[ 'lemon', [ targets.trashed.id, targets.lemon.id ], 'yes' ],
				[ 'untitled', [ targets.untitled.id ], 'no' ],
			] ) {
				rows[ key ] = await createDocument( {
					title: `Row ${ key }`,
					cortext_trait: collection.id,
					meta: { [ relationKey ]: related, [ keepKey ]: kept },
				} );
			}

			// The relation keeps the trashed target; its next chip shows first.
			await requestUtils.rest( {
				method: 'DELETE',
				path: `/wp/v2/crtxt_documents/${ targets.trashed.id }`,
			} );

			const sorted = ( direction, params = {} ) =>
				queryRows( requestUtils, collection.id, {
					'sort[field]': relationKey,
					'sort[direction]': direction,
					...params,
				} );

			const ascending = await sorted( 'asc' );
			// An untitled target reads as `#id`, which sorts before letters.
			expect( rowIds( ascending ) ).toEqual( [
				rows.untitled.id,
				rows.apple.id,
				rows.lemon.id,
				rows.mango.id,
				rows.zebra.id,
				rows.empty.id,
			] );
			expect(
				ascending.fields.find( ( field ) => field.id === relation.id )
			).toMatchObject( { type: 'relation', sortable: true } );

			expect( rowIds( await sorted( 'desc' ) ) ).toEqual( [
				rows.zebra.id,
				rows.mango.id,
				rows.lemon.id,
				rows.apple.id,
				rows.untitled.id,
				rows.empty.id,
			] );

			const filtered = await sorted( 'asc', {
				'filters[0][field]': keepKey,
				'filters[0][operator]': 'is',
				'filters[0][value]': 'yes',
			} );
			expect( rowIds( filtered ) ).toEqual( [
				rows.lemon.id,
				rows.mango.id,
				rows.zebra.id,
				rows.empty.id,
			] );

			const secondPage = await sorted( 'asc', { per_page: 2, page: 2 } );
			expect( rowIds( secondPage ) ).toEqual( [
				rows.lemon.id,
				rows.mango.id,
			] );
			expect( secondPage.totalPages ).toBe( 3 );

			await requestUtils.rest( {
				method: 'POST',
				path: `/wp/v2/crtxt_documents/${ targets.zebra.id }`,
				data: { title: 'Aardvark' },
			} );
			expect( rowIds( await sorted( 'asc' ) ) ).toEqual( [
				rows.untitled.id,
				rows.zebra.id,
				rows.apple.id,
				rows.lemon.id,
				rows.mango.id,
				rows.empty.id,
			] );
		} finally {
			for ( const document of created.documents.reverse() ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_documents/${ document.id }`
				);
			}
			for ( const field of created.fields ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_fields/${ field.id }`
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
			const { sub_items: subItems } = await requestUtils.rest( {
				method: 'PUT',
				path: `/cortext/v1/collections/${ collection.id }/sub-items`,
				data: { enabled: true },
			} );
			const parentKey = subItems.parent_field;
			hierarchyFieldIds.push(
				Number( parentKey.replace( 'field-', '' ) )
			);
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

			const underBravo = await queryRows( requestUtils, collection.id, {
				parent: rows.bravo.id,
			} );
			expect( rowIds( underBravo ) ).toEqual( [ rows.charlie.id ] );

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

			// Several parents share one order and one total, page by page,
			// with or without the index.
			const parents = `${ rows.bravo.id },${ rows.charlie.id }`;
			for ( const sort of [
				scoreSort,
				{ 'sort[field]': 'title', 'sort[direction]': 'asc' },
			] ) {
				const pages = [];
				for ( const page of [ 1, 2 ] ) {
					const body = await queryRows( requestUtils, collection.id, {
						parent: parents,
						per_page: 1,
						page,
						...sort,
					} );
					expect( body.total ).toBe( 2 );
					pages.push( ...body.rows );
				}
				const together = await queryRows( requestUtils, collection.id, {
					parent: parents,
					...sort,
				} );
				expect( rowIds( together ) ).toEqual(
					pages.map( ( row ) => row.id )
				);
				expect(
					Object.fromEntries(
						pages.map( ( row ) => [ row.id, row.parent ] )
					)
				).toEqual( {
					[ rows.charlie.id ]: rows.bravo.id,
					[ rows.alpha.id ]: rows.charlie.id,
				} );
			}
			const topAndSubItems = await queryRows(
				requestUtils,
				collection.id,
				{ parent: `0,${ rows.bravo.id }` }
			);
			expect( rowIds( topAndSubItems ).sort() ).toEqual(
				[ rows.bravo.id, rows.charlie.id ].sort()
			);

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
			// The parent in Trash has no sub-items to list.
			expect(
				rowIds(
					await queryRows( requestUtils, collection.id, {
						parent: rows.bravo.id,
					} )
				)
			).toEqual( [] );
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
