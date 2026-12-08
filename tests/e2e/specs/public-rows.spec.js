/**
 * E2E coverage for publishing rows one by one in a collection that shows only
 * its published rows on the web.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

test.describe( 'Public rows', () => {
	let collection;
	let rows = [];

	test.beforeEach( async ( { requestUtils } ) => {
		const suffix = Date.now().toString( 36 );
		collection = await requestUtils.rest( {
			method: 'POST',
			path: '/wp/v2/crtxt_documents',
			data: {
				title: `Reading log ${ suffix }`,
				status: 'publish',
				cortext_collection: true,
				meta: { cortext_public_rows: 'published' },
			},
		} );
		rows = [];
		for ( const name of [ 'Dune', 'Emma' ] ) {
			rows.push(
				await requestUtils.rest( {
					method: 'POST',
					path: '/wp/v2/crtxt_documents',
					data: {
						title: `${ name } ${ suffix }`,
						status: 'private',
						cortext_trait: collection.id,
					},
				} )
			);
		}
	} );

	test.afterEach( async ( { requestUtils } ) => {
		for ( const document of [ ...rows, collection ] ) {
			try {
				await requestUtils.rest( {
					method: 'DELETE',
					path: `/wp/v2/crtxt_documents/${ document?.id }`,
					params: { force: true },
				} );
			} catch {
				// Cleanup is best effort.
			}
		}
	} );

	test( 'publishes a row from the table and only that row goes public', async ( {
		admin,
		page,
		request,
	} ) => {
		const publicTitles = async () => {
			const response = await request.get(
				`/?rest_route=/cortext/v1/rows&trait=${ collection.id }&context=view`
			);
			const data = await response.json();
			return ( data.rows ?? [] ).map( ( row ) => row.title.raw );
		};
		expect( await publicTitles() ).toEqual( [] );

		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ collection.id }`
		);
		const canvas = page.frameLocator( '[name="editor-canvas"]' ).first();
		const row = canvas.getByRole( 'row', {
			name: new RegExp( rows[ 0 ].title.raw ),
		} );
		await expect( row ).toBeVisible( { timeout: 15000 } );
		await row.hover();
		await row.getByRole( 'button', { name: 'Actions' } ).click();
		await page.getByRole( 'menuitem', { name: 'Publish' } ).click();

		await expect.poll( publicTitles ).toEqual( [ rows[ 0 ].title.raw ] );

		await row.hover();
		await row.getByRole( 'button', { name: 'Actions' } ).click();
		await expect(
			page.getByRole( 'menuitem', { name: 'Make private' } )
		).toBeVisible();
	} );
} );
