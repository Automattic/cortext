/**
 * E2E coverage for looking a place up on OpenStreetMap.
 *
 * Nominatim is routed to a canned answer, so the test checks Cortext's side:
 * no request while typing, one on Enter, and the picked place saved with its
 * coordinates and shown as a link to its spot on the map.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const SUFFIX = Date.now().toString( 36 ).slice( -4 );
const NOMINATIM = /^https:\/\/nominatim\.openstreetmap\.org\/search/;

test.describe( 'Place search', () => {
	test( 'saves the place picked from the search', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const post = ( path, data ) =>
			requestUtils.rest( { method: 'POST', path, data } );
		const searches = [];
		await page.route( NOMINATIM, ( route ) => {
			searches.push( new URL( route.request().url() ) );
			return route.fulfill( {
				json: [
					{
						place_id: 1,
						name: 'Plaza Mayor',
						display_name:
							'Plaza Mayor, Sol, Centro, Madrid, España',
						lat: '40.4153949',
						lon: '-3.7069974',
					},
				],
			} );
		} );

		let offices;
		let row;
		try {
			offices = await post( '/wp/v2/crtxt_documents', {
				title: `E2E Offices ${ SUFFIX }`,
				status: 'private',
			} );
			const office = await post(
				`/cortext/v1/collections/${ offices.id }/fields`,
				{ title: 'Office', type: 'place' }
			);
			row = await post( '/wp/v2/crtxt_documents', {
				title: 'Madrid team',
				status: 'private',
				cortext_trait: offices.id,
				meta: { [ `field-${ office.id }` ]: 'Madrid' },
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ offices.slug }-${ offices.id }`
			);
			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			const tableRow = canvas
				.locator( '.dataviews-view-table tbody tr' )
				.filter( { hasText: 'Madrid team' } );
			await expect(
				tableRow.getByRole( 'link', { name: 'Madrid', exact: true } )
			).toHaveAttribute(
				'href',
				/openstreetmap\.org\/search\?query=Madrid/
			);

			await tableRow
				.locator( 'td' )
				.filter( { hasText: /^Madrid$/ } )
				.click();
			// The search popover renders in the shell, outside the canvas.
			const search = page.getByRole( 'searchbox', {
				name: 'Search for a place',
			} );
			await search.fill( 'Plaza Mayor, Madrid' );
			expect( searches ).toHaveLength( 0 );
			await search.press( 'Enter' );

			await page
				.getByRole( 'button', {
					name: /^Plaza Mayor Plaza Mayor, Sol/,
				} )
				.click();

			await expect(
				tableRow.getByRole( 'link', { name: 'Plaza Mayor' } )
			).toHaveAttribute( 'href', /mlat=40\.4153949&mlon=-3\.7069974/ );
			expect( searches ).toHaveLength( 1 );
			expect( searches[ 0 ].searchParams.get( 'q' ) ).toBe(
				'Plaza Mayor, Madrid'
			);

			const saved = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ row.id }`,
				params: { context: 'edit' },
			} );
			expect( saved.meta[ `field-${ office.id }` ] ).toBe(
				'Plaza Mayor'
			);
			expect( saved.meta[ `place-coords-${ office.id }` ] ).toBe(
				'40.4153949,-3.7069974'
			);
		} finally {
			for ( const doc of [ row, offices ] ) {
				if ( doc ) {
					await requestUtils
						.rest( {
							method: 'DELETE',
							path: `/wp/v2/crtxt_documents/${ doc.id }`,
							params: { force: true },
						} )
						.catch( () => {} );
				}
			}
		}
	} );
} );
