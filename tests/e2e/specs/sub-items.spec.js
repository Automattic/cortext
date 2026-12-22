/**
 * E2E coverage for sub-items in a collection's table: they show under their
 * parent when its row is opened, and a new one is added from a row's menu.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

async function deleteIfCreated( requestUtils, path ) {
	try {
		await requestUtils.rest( {
			method: 'DELETE',
			path,
			params: { force: true },
		} );
	} catch {
		// Best-effort cleanup; the record may already be gone.
	}
}

async function openCollection( { admin, page }, id ) {
	await admin.visitAdminPage( 'admin.php', `page=cortext&p=/${ id }` );
	await page.waitForFunction(
		( postId ) =>
			window.wp?.data?.select( 'core/editor' )?.getCurrentPostId?.() ===
			postId,
		id,
		{ timeout: 15_000 }
	);
}

test.describe( 'Sub-items in a table', () => {
	test( 'shows sub-items under their open parent and adds one from a row', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		let collection;
		let subItems;
		const rows = [];
		const createRow = async ( title, parent ) => {
			const row = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title,
					status: 'private',
					cortext_trait: collection.id,
					...( parent
						? {
								meta: {
									[ subItems.parent_field ]: [ parent.id ],
								},
						  }
						: {} ),
				},
			} );
			rows.push( row );
			return row;
		};
		try {
			collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'E2E Sub-items',
					status: 'private',
					cortext_collection: true,
				},
			} );
			( { sub_items: subItems } = await requestUtils.rest( {
				method: 'PUT',
				path: `/cortext/v1/collections/${ collection.id }/sub-items`,
				data: { enabled: true },
			} ) );
			const launch = await createRow( 'Launch' );
			await createRow( 'Hiring' );
			const pressKit = await createRow( 'Press kit', launch );
			await createRow( 'Landing page', launch );
			await createRow( 'Photos', pressKit );

			await openCollection( { admin, page }, collection.id );
			const table = editor.canvas.locator( '.dataviews-view-table' );
			const titles = table.locator(
				'tbody .cortext-title-cell .cortext-editable-cell'
			);
			// By its title: the Parent column names other rows too.
			const row = ( title ) =>
				table.locator( 'tbody > tr' ).filter( {
					has: editor.canvas.locator( '.cortext-title-cell', {
						hasText: title,
					} ),
				} );

			// Only the top level shows until a row is opened.
			await expect( titles ).toHaveText( [ 'Launch', 'Hiring' ] );
			await expect(
				row( 'Hiring' ).getByRole( 'button', { name: 'Expand' } )
			).toHaveCount( 0 );

			await row( 'Launch' )
				.getByRole( 'button', { name: 'Expand' } )
				.click();
			await expect( titles ).toHaveText( [
				'Launch',
				'Press kit',
				'Landing page',
				'Hiring',
			] );

			// A sub-item opens its own, one level further in.
			await row( 'Press kit' )
				.getByRole( 'button', { name: 'Expand' } )
				.click();
			await expect( titles ).toHaveText( [
				'Launch',
				'Press kit',
				'Photos',
				'Landing page',
				'Hiring',
			] );
			const depthOf = ( title ) =>
				row( title )
					.locator( '.cortext-title-cell' )
					.evaluate( ( cell ) =>
						cell.style.getPropertyValue(
							'--cortext-sub-item-depth'
						)
					);
			expect( await depthOf( 'Launch' ) ).toBe( '0' );
			expect( await depthOf( 'Press kit' ) ).toBe( '1' );
			expect( await depthOf( 'Photos' ) ).toBe( '2' );
			// Said with the title, since indentation alone is only visual.
			await expect(
				row( 'Photos' ).getByRole( 'button', {
					name: 'Title',
					exact: true,
				} )
			).toHaveAccessibleDescription( 'Photos Hierarchy level 3' );
			await expect(
				row( 'Launch' ).getByRole( 'button', {
					name: 'Title',
					exact: true,
				} )
			).toHaveAccessibleDescription( 'Launch' );

			await row( 'Launch' )
				.getByRole( 'button', { name: 'Collapse' } )
				.click();
			await expect( titles ).toHaveText( [ 'Launch', 'Hiring' ] );

			// A row without sub-items gets its first one from its menu. It
			// shows under the row, ready for its title.
			await row( 'Hiring' ).hover();
			await row( 'Hiring' )
				.getByRole( 'button', { name: 'Actions' } )
				.click( { force: true } );
			const created = page.waitForResponse(
				( response ) =>
					response.request().method() === 'POST' &&
					new URL( response.url() ).pathname.endsWith(
						'/wp/v2/crtxt_documents'
					)
			);
			await page
				.locator(
					'[data-wp-compat-overlay-slot] [role="menu"][data-open]'
				)
				.getByRole( 'menuitem', { name: 'Add sub-item' } )
				.click();
			rows.push( await ( await created ).json() );

			const editing = editor.canvas.locator(
				'.cortext-editable-cell--editing'
			);
			await expect( editing ).toBeVisible();
			await page.keyboard.type( 'Interview loop' );
			await page.keyboard.press( 'Enter' );
			await expect( titles ).toHaveText( [
				'Launch',
				'Hiring',
				'Interview loop',
			] );
			expect( await depthOf( 'Interview loop' ) ).toBe( '1' );

			// The open rows are remembered for the session.
			await openCollection( { admin, page }, collection.id );
			await expect( titles ).toHaveText( [
				'Launch',
				'Hiring',
				'Interview loop',
			] );

			// A search lists every match on one level.
			await editor.canvas
				.getByRole( 'searchbox' )
				.first()
				.fill( 'Photos' );
			await expect( titles ).toHaveText( [ 'Photos' ] );
			expect( await depthOf( 'Photos' ) ).toBe( '' );
		} finally {
			for ( const row of rows.reverse() ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_documents/${ row.id }`
				);
			}
			if ( subItems ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_fields/${ subItems.parent_field.replace(
						'field-',
						''
					) }`
				);
			}
			if ( collection ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_documents/${ collection.id }`
				);
			}
		}
	} );
} );
