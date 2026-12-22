/**
 * E2E coverage for sub-items in a collection's table: they show under their
 * parent when its row is opened, a new one is added from a row's menu, and
 * the two switches turn them on and off without losing anything.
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

	test( 'turns on and off from View options and the details, keeping the properties', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		const documentsPath = '/wp/v2/crtxt_documents';
		let collection;
		const rows = [];
		const read = ( id ) =>
			requestUtils.rest( {
				path: `${ documentsPath }/${ id }`,
				params: { context: 'edit' },
			} );
		try {
			collection = await requestUtils.rest( {
				method: 'POST',
				path: documentsPath,
				data: {
					title: 'E2E Sub-items switches',
					status: 'private',
					cortext_collection: true,
				},
			} );
			for ( const title of [ 'Launch', 'Press kit' ] ) {
				rows.push(
					await requestUtils.rest( {
						method: 'POST',
						path: documentsPath,
						data: {
							title,
							status: 'private',
							cortext_trait: collection.id,
						},
					} )
				);
			}
			const [ launch, pressKit ] = rows;

			await openCollection( { admin, page }, collection.id );
			const table = editor.canvas.locator( '.dataviews-view-table' );
			const titles = table.locator(
				'tbody .cortext-title-cell .cortext-editable-cell'
			);
			const column = ( name ) =>
				editor.canvas.getByRole( 'columnheader', { name } );
			await expect( titles ).toHaveText( [ 'Launch', 'Press kit' ] );

			const details = page.locator(
				'.cortext-document-actions__settings'
			);
			if ( ( await details.getAttribute( 'aria-pressed' ) ) !== 'true' ) {
				await details.click();
			}
			await page
				.locator( '.components-panel__body-toggle' )
				.filter( { hasText: 'Sub-items' } )
				.click();
			const inDetails = page.getByRole( 'checkbox', {
				name: 'Documents can have sub-items',
			} );
			await expect( inDetails ).not.toBeChecked();

			// On from View options: one click, and the details follow.
			const viewOptions = editor.canvas.getByRole( 'button', {
				name: 'View options',
			} );
			await viewOptions.click();
			const inView = page
				.locator( '.dataviews-view-config' )
				.getByRole( 'checkbox', { name: 'Sub-items' } );
			await expect(
				page
					.locator( '.dataviews-view-config' )
					.getByRole( 'heading', { name: 'Settings' } )
			).toBeVisible();
			await inView.click();
			await expect( inDetails ).toBeChecked();
			await expect( inView ).toBeChecked();
			await expect( column( /Parent/ ) ).toBeVisible();
			await expect( column( /Sub-items/ ) ).toHaveCount( 0 );
			await viewOptions.click();

			const { cortext_sub_items: first } = await read( collection.id );
			expect( first.enabled ).toBe( true );
			await requestUtils.rest( {
				method: 'POST',
				path: `${ documentsPath }/${ pressKit.id }`,
				data: { meta: { [ first.parent_field ]: [ launch.id ] } },
			} );
			await openCollection( { admin, page }, collection.id );
			await expect( titles ).toHaveText( [ 'Launch' ] );

			// Off from the details: every document lists again, and the
			// property and its value stay.
			await page
				.locator( '.components-panel__body-toggle' )
				.filter( { hasText: 'Sub-items' } )
				.click();
			await inDetails.click();
			await expect( titles ).toHaveText( [ 'Launch', 'Press kit' ] );
			await expect( column( /Parent/ ) ).toBeVisible();
			await viewOptions.click();
			await expect( inView ).not.toBeChecked();
			expect( ( await read( collection.id ) ).cortext_sub_items ).toEqual(
				{ ...first, enabled: false }
			);
			expect(
				( await read( pressKit.id ) ).meta[ first.parent_field ]
			).toEqual( [ launch.id ] );

			// On again: the same properties, so the nesting is back.
			await inView.click();
			await expect( titles ).toHaveText( [ 'Launch' ] );
			await expect( inDetails ).toBeChecked();
			expect( ( await read( collection.id ) ).cortext_sub_items ).toEqual(
				first
			);
			await expect( column( /Parent/ ) ).toHaveCount( 1 );
		} finally {
			for ( const { id } of rows.concat( collection ?? [] ) ) {
				await deleteIfCreated(
					requestUtils,
					`${ documentsPath }/${ id }`
				);
			}
		}
	} );

	test( 'keeps View options open, with focus on the switch, while it changes', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		const documentsPath = '/wp/v2/crtxt_documents';
		let collection;
		let row;
		try {
			collection = await requestUtils.rest( {
				method: 'POST',
				path: documentsPath,
				data: {
					title: 'E2E Sub-items panel',
					status: 'private',
					cortext_collection: true,
				},
			} );
			row = await requestUtils.rest( {
				method: 'POST',
				path: documentsPath,
				data: {
					title: 'Launch',
					status: 'private',
					cortext_trait: collection.id,
				},
			} );

			await openCollection( { admin, page }, collection.id );
			await editor.canvas
				.getByRole( 'button', { name: 'View options' } )
				.click();
			const panel = page.locator( '.dataviews-view-config' );
			const toggle = panel.getByRole( 'checkbox', { name: 'Sub-items' } );

			for ( const [ key, state ] of [
				[ 'click', 'on' ],
				[ 'Space', 'off' ],
				[ 'Space', 'on' ],
			] ) {
				// The table reads its rows again after the switch saves.
				const rowsRead = page.waitForResponse( ( response ) =>
					decodeURIComponent( response.url() ).includes(
						'/cortext/v1/rows'
					)
				);
				if ( key === 'click' ) {
					await toggle.click();
				} else {
					await page.keyboard.press( key );
				}
				await rowsRead;
				await expect(
					page
						.locator( '.components-snackbar' )
						.filter( { hasText: `Sub-items turned ${ state }.` } )
				).toBeVisible();
				await expect( toggle ).toBeFocused();
				await expect( toggle ).toBeChecked( {
					checked: state === 'on',
				} );
			}
		} finally {
			for ( const { id } of [ row, collection ].filter( Boolean ) ) {
				await deleteIfCreated(
					requestUtils,
					`${ documentsPath }/${ id }`
				);
			}
		}
	} );
} );
