/**
 * The sidebar's Trash and Archived counts come from SQL for people who can
 * edit every document. This compares them with the lists the views show, on a
 * real database.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );
const {
	default: computeCascadeRoots,
} = require( '../../../src/components/computeCascadeRoots' );
const { uniqueSuffix } = require( '../utils' );

const VIEWS = {
	trash: {
		status: 'trash',
		markerKeys: [
			'_cortext_trashed_by_parent',
			'_cortext_trashed_by_collection',
		],
	},
	archived: {
		status: 'crtxt_archived',
		markerKeys: [
			'_cortext_archived_by_parent',
			'_cortext_archived_by_collection',
		],
	},
};

test( 'counts what Trash and Archived list', async ( { requestUtils } ) => {
	const suffix = uniqueSuffix();
	const created = [];

	const create = async ( data ) => {
		const document = await requestUtils.rest( {
			method: 'POST',
			path: '/wp/v2/crtxt_documents',
			data: {
				title: `E2E Counts ${ suffix }`,
				status: 'private',
				...data,
			},
		} );
		created.push( document.id );
		return document.id;
	};
	const archive = ( id ) =>
		requestUtils.rest( {
			method: 'POST',
			path: `/cortext/v1/documents/${ id }/archive`,
		} );
	const trash = ( id ) =>
		requestUtils.rest( {
			method: 'DELETE',
			path: `/wp/v2/crtxt_documents/${ id }`,
		} );
	const deleteForever = ( id ) =>
		requestUtils.rest( {
			method: 'DELETE',
			path: `/wp/v2/crtxt_documents/${ id }`,
			params: { force: true },
		} );
	const readViews = async () => {
		const views = {};
		for ( const [ name, { status, markerKeys } ] of Object.entries(
			VIEWS
		) ) {
			const { documents } = await requestUtils.rest( {
				path: `/cortext/v1/documents?status=${ status }`,
			} );
			const { roots } = computeCascadeRoots( documents, markerKeys );
			views[ name ] = {
				listed: documents.map( ( { id } ) => id ),
				markers: new Map(
					documents.map( ( { id, meta } ) => [
						id,
						meta[ markerKeys[ 0 ] ],
					] )
				),
				roots: roots.map( ( { id } ) => id ),
			};
		}
		return views;
	};

	try {
		// A page that takes its subpage along, and a collection its row.
		const createFamily = async () => {
			const page = await create();
			const subpage = await create( { parent: page } );
			const collection = await create( { cortext_collection: true } );
			const row = await create( { cortext_trait: collection } );
			return { page, subpage, collection, row };
		};
		const trashed = await createFamily();
		await trash( trashed.page );
		await trash( trashed.collection );
		const archived = await createFamily();
		await archive( archived.page );
		await archive( archived.collection );

		// Archived first, then moved to Trash.
		const both = await create();
		await archive( both );
		await trash( both );

		// Went to Trash with a page that no longer exists. Core's endpoint
		// deletes only the page, and its subpage keeps the marker.
		const missing = await create();
		const orphan = await create( { parent: missing } );
		await trash( missing );
		await deleteForever( missing );

		const views = await readViews();
		for ( const [ name, family ] of [
			[ 'trash', trashed ],
			[ 'archived', archived ],
		] ) {
			expect( views[ name ].listed ).toEqual(
				expect.arrayContaining( Object.values( family ) )
			);
			expect( views[ name ].roots ).toEqual(
				expect.arrayContaining( [ family.page, family.collection ] )
			);
			expect( views[ name ].roots ).not.toContain( family.subpage );
			expect( views[ name ].roots ).not.toContain( family.row );
		}
		expect( views.trash.roots ).toEqual(
			expect.arrayContaining( [ both, orphan ] )
		);
		expect( views.trash.markers.get( orphan ) ).toBe( missing );
		expect( views.archived.listed ).not.toContain( both );

		expect(
			await requestUtils.rest( {
				path: '/cortext/v1/documents/lifecycle-counts',
			} )
		).toMatchObject( {
			trash: views.trash.roots.length,
			archived: views.archived.roots.length,
		} );
	} finally {
		for ( const id of created.reverse() ) {
			await deleteForever( id ).catch( () => {} );
		}
	}
} );
