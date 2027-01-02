/**
 * The controls of a view fold by the room they have: on a wide screen, the
 * sidebar and the details panel can leave as little as a phone.
 */
const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const REST = '/wp/v2/crtxt_documents';
const NAME = 'Everything we have planned for this summer';

test.describe( 'View controls with little room', () => {
	const created = [];
	let trips;

	test.beforeAll( async ( { requestUtils } ) => {
		const create = async ( data ) => {
			const record = await requestUtils.rest( {
				method: 'POST',
				path: REST,
				data: { status: 'private', ...data },
			} );
			created.push( record.id );
			return record;
		};
		const collection = await create( {
			title: 'Weekend trips',
			cortext_collection: true,
		} );
		await create( {
			title: 'Cabin by the lake',
			cortext_trait: collection.id,
		} );
		const block = {
			collectionId: collection.id,
			view_list: [
				{
					slug: 'default',
					title: NAME,
					view: {
						type: 'table',
						fields: [ 'title' ],
						filters: [],
						perPage: 25,
						search: '',
						layout: {},
					},
				},
			],
		};
		trips = await create( {
			title: 'Summer plans',
			content: `<!-- wp:cortext/data-view ${ JSON.stringify(
				block
			) } /-->`,
		} );
	} );

	test.afterAll( async ( { requestUtils } ) => {
		for ( const id of created.reverse() ) {
			await requestUtils.rest( {
				method: 'DELETE',
				path: `${ REST }/${ id }`,
				params: { force: true },
			} );
		}
	} );

	test( 'keeps the name and the search usable between two panels', async ( {
		admin,
		page,
	} ) => {
		await page.setViewportSize( { width: 1440, height: 900 } );
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ trips.id }`
		);
		const bar = page
			.frameLocator( 'iframe[name="editor-canvas"]' )
			.locator( '.dataviews__view-actions' );
		const tab = bar.getByRole( 'tab', { name: NAME } );
		const search = bar.getByRole( 'searchbox' );
		await expect( tab ).toBeVisible( { timeout: 15_000 } );

		const top = async ( control ) => {
			const { y, height } = await control.boundingBox();
			return Math.round( y + height / 2 );
		};
		// With room, everything is on one line.
		expect( await top( search ) ).toBe( await top( tab ) );

		await search.fill( 'lake' );
		await page.setViewportSize( { width: 1100, height: 900 } );
		await expect
			.poll( async () => ( await search.boundingBox() ).width )
			.toBeGreaterThan( 100 );
		expect( ( await tab.boundingBox() ).width ).toBeGreaterThan( 100 );
		expect( await top( search ) ).toBeGreaterThan( await top( tab ) );

		await expect( search ).toBeFocused();
		await expect( search ).toHaveValue( 'lake' );
	} );
} );
