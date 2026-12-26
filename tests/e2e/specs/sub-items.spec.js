/**
 * E2E coverage for sub-items in a collection's table: they show under their
 * parent when its row is opened, a new one is added from a row's menu, the
 * two switches turn them on and off without losing anything, and dragging
 * moves them between levels.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const { waitForDragKeys } = require( '../utils' );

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

// A collection whose twenty rows, "Row 1." to "Row 20.", don't fit on screen.
async function createLongTable( requestUtils ) {
	const documentsPath = '/wp/v2/crtxt_documents';
	const rows = [];
	const collection = await requestUtils.rest( {
		method: 'POST',
		path: documentsPath,
		data: {
			title: 'E2E Dragging while scrolling',
			status: 'private',
			cortext_collection: true,
		},
	} );
	for ( let i = 1; i <= 20; i++ ) {
		rows.push(
			await requestUtils.rest( {
				method: 'POST',
				path: documentsPath,
				data: {
					title: `Row ${ i }.`,
					status: 'private',
					cortext_trait: collection.id,
				},
			} )
		);
	}
	return { collection, rows };
}

async function deleteLongTable( requestUtils, table ) {
	for ( const { id } of table ? [ ...table.rows, table.collection ] : [] ) {
		await deleteIfCreated( requestUtils, `/wp/v2/crtxt_documents/${ id }` );
	}
}

test.describe( 'Sub-items', () => {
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
			const created = page.waitForResponse( ( response ) =>
				decodeURIComponent( response.url() ).includes(
					'/wp-abilities/v1/abilities/cortext/collection-document-create/run'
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

	test( 'moves documents between levels with the pointer and the keyboard, and puts them back when saving fails', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		const documentsPath = '/wp/v2/crtxt_documents';
		let collection;
		let subItems;
		const created = {};
		const parentOf = async ( title ) => {
			const { meta } = await requestUtils.rest( {
				path: `${ documentsPath }/${ created[ title ].id }`,
				params: { context: 'edit' },
			} );
			return meta[ subItems.parent_field ].map( Number );
		};
		try {
			collection = await requestUtils.rest( {
				method: 'POST',
				path: documentsPath,
				data: {
					title: 'E2E Sub-items dragging',
					status: 'private',
					cortext_collection: true,
				},
			} );
			( { sub_items: subItems } = await requestUtils.rest( {
				method: 'PUT',
				path: `/cortext/v1/collections/${ collection.id }/sub-items`,
				data: { enabled: true },
			} ) );
			for ( const [ title, parent ] of [
				[ 'Launch' ],
				[ 'Hiring' ],
				[ 'Budget' ],
				[ 'Press kit', 'Launch' ],
				[ 'Landing page', 'Launch' ],
			] ) {
				created[ title ] = await requestUtils.rest( {
					method: 'POST',
					path: documentsPath,
					data: {
						title,
						status: 'private',
						cortext_trait: collection.id,
						meta: parent
							? {
									[ subItems.parent_field ]: [
										created[ parent ].id,
									],
							  }
							: {},
					},
				} );
			}

			await openCollection( { admin, page }, collection.id );
			const table = editor.canvas.locator( '.dataviews-view-table' );
			const row = ( title ) =>
				table.locator( 'tbody > tr' ).filter( {
					has: editor.canvas.locator( '.cortext-title-cell', {
						hasText: title,
					} ),
				} );
			const handle = ( title ) =>
				row( title ).locator( '.cortext-row-drag-handle' );
			// Titles in order, with a dash for each level.
			const expectRows = ( expected ) =>
				expect
					.poll( () =>
						table
							.locator( 'tbody .cortext-title-cell' )
							.evaluateAll( ( cells ) =>
								cells.map(
									( cell ) =>
										'-'.repeat(
											Number(
												cell.style.getPropertyValue(
													'--cortext-sub-item-depth'
												)
											)
										) +
										cell.querySelector(
											'.cortext-editable-cell'
										).textContent
								)
							)
					)
					.toEqual( expected );
			// `at` is how far down the target row; `shift`, sideways once
			// it's there. The way there drifts, which doesn't count.
			const drag = async ( title, target, at, shift = 0 ) => {
				await row( title ).hover();
				const from = await handle( title ).boundingBox();
				const x = from.x + from.width / 2;
				const y = from.y + from.height / 2;
				await page.mouse.move( x, y );
				await page.mouse.down();
				await page.mouse.move( x + 3, y + 5, { steps: 3 } );
				const to = await row( target ).boundingBox();
				const height = to.y + to.height * at;
				await page.mouse.move( x + 30, height, { steps: 10 } );
				await page.mouse.move( x + 30 + shift, height, { steps: 5 } );
				await expect(
					editor.canvas
						.locator( '.cortext-row-drop-placeholder' )
						.first()
				).toBeVisible();
				await expect(
					editor.canvas.locator(
						'.cortext-row-drop-placeholder--parent'
					)
				).toHaveCount( shift > 0 ? 1 : 0 );
				await page.mouse.up();
			};
			const reordered = () =>
				page.waitForResponse( ( response ) =>
					decodeURIComponent( response.url() ).includes( '/reorder' )
				);
			const move = async ( ...args ) => {
				const saved = reordered();
				await drag( ...args );
				expect( ( await saved ).status() ).toBe( 200 );
			};
			const start = [
				'Launch',
				'-Press kit',
				'-Landing page',
				'Hiring',
				'Budget',
			];

			await row( 'Launch' )
				.getByRole( 'button', { name: 'Expand' } )
				.click();
			await expectRows( start );

			// Between two rows: another place at the same level.
			await move( 'Landing page', 'Press kit', 0.1 );
			await expectRows( [
				'Launch',
				'-Landing page',
				'-Press kit',
				'Hiring',
				'Budget',
			] );
			expect( await parentOf( 'Landing page' ) ).toEqual( [
				created.Launch.id,
			] );

			// To the right: a sub-item of the row above.
			await move( 'Budget', 'Budget', 0.5, 45 );
			await expectRows( [
				'Launch',
				'-Landing page',
				'-Press kit',
				'Hiring',
				'-Budget',
			] );
			expect( await parentOf( 'Budget' ) ).toEqual( [
				created.Hiring.id,
			] );

			// To the left: out of its parent. Undo brings back both.
			await move( 'Press kit', 'Press kit', 0.5, -80 );
			const out = [
				'Launch',
				'-Landing page',
				'Press kit',
				'Hiring',
				'-Budget',
			];
			await expectRows( out );
			expect( await parentOf( 'Press kit' ) ).toEqual( [] );
			const undone = reordered();
			await page
				.locator( '.components-snackbar' )
				.getByRole( 'button', { name: 'Undo' } )
				.click();
			expect( ( await undone ).status() ).toBe( 200 );
			await expectRows( [
				'Launch',
				'-Landing page',
				'-Press kit',
				'Hiring',
				'-Budget',
			] );
			expect( await parentOf( 'Press kit' ) ).toEqual( [
				created.Launch.id,
			] );

			// The same from the keyboard, with the result read out.
			const announced = editor.canvas.locator( '[id^="DndLiveRegion"]' );
			await handle( 'Press kit' ).focus();
			await page.keyboard.press( 'Space' );
			await expect(
				announced.filter( { hasText: 'Picked up Press kit.' } )
			).toBeAttached();
			await waitForDragKeys( page );
			await page.keyboard.press( 'ArrowLeft' );
			await expect(
				announced.filter( {
					hasText: 'Press kit is over the place after Launch.',
				} )
			).toBeAttached();
			const saved = reordered();
			await page.keyboard.press( 'Space' );
			expect( ( await saved ).status() ).toBe( 200 );
			await expectRows( out );
			await expect( handle( 'Press kit' ) ).toBeFocused();

			// A save that fails leaves everything where it was.
			await page.route(
				( url ) =>
					decodeURIComponent( url.href ).includes( '/reorder' ),
				( route ) =>
					route.fulfill( {
						status: 500,
						contentType: 'application/json',
						body: '{"code":"error","message":"No"}',
					} )
			);
			await drag( 'Press kit', 'Press kit', 0.5, 85 );
			await expect(
				page.locator( '.components-snackbar' ).filter( {
					hasText: "Couldn't move the document",
				} )
			).toBeVisible();
			await expectRows( out );
			expect( await parentOf( 'Press kit' ) ).toEqual( [] );
		} finally {
			for ( const { id } of Object.values( created ).reverse() ) {
				await deleteIfCreated(
					requestUtils,
					`${ documentsPath }/${ id }`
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
					`${ documentsPath }/${ collection.id }`
				);
			}
		}
	} );

	test( 'nests a list the same way, with rows named after their title and level', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		const documentsPath = '/wp/v2/crtxt_documents';
		let collection;
		let subItems;
		const created = {};
		try {
			collection = await requestUtils.rest( {
				method: 'POST',
				path: documentsPath,
				data: {
					title: 'E2E Sub-items list',
					status: 'private',
					cortext_collection: true,
				},
			} );
			( { sub_items: subItems } = await requestUtils.rest( {
				method: 'PUT',
				path: `/cortext/v1/collections/${ collection.id }/sub-items`,
				data: { enabled: true },
			} ) );
			for ( const [ title, parent ] of [
				[ 'Launch' ],
				[ 'Hiring' ],
				[ 'Press kit', 'Launch' ],
			] ) {
				created[ title ] = await requestUtils.rest( {
					method: 'POST',
					path: documentsPath,
					data: {
						title,
						status: 'private',
						cortext_trait: collection.id,
						meta: parent
							? {
									[ subItems.parent_field ]: [
										created[ parent ].id,
									],
							  }
							: {},
					},
				} );
			}

			await openCollection( { admin, page }, collection.id );
			await editor.canvas
				.getByRole( 'button', { name: 'Layout' } )
				.click();
			await page.getByRole( 'menuitemradio', { name: 'List' } ).click();
			const list = editor.canvas.locator( '.dataviews-view-list' );
			const titles = list.locator(
				'.cortext-title-cell .cortext-cell-readonly'
			);
			const row = ( title ) =>
				list.getByRole( 'row' ).filter( { hasText: title } );
			await expect( titles ).toHaveText( [ 'Launch', 'Hiring' ] );

			// The arrow opens the sub-items, not the document.
			const address = page.url();
			await list.getByRole( 'button', { name: 'Expand Launch' } ).click();
			await expect( titles ).toHaveText( [
				'Launch',
				'Press kit',
				'Hiring',
			] );
			expect( page.url() ).toBe( address );
			await expect(
				list.getByRole( 'button', { name: 'Launch', exact: true } )
			).toBeVisible();
			await expect(
				list.getByRole( 'button', {
					name: 'Press kit Hierarchy level 2',
					exact: true,
				} )
			).toBeVisible();

			// Past another row and to the right, it becomes its sub-item.
			await row( 'Press kit' ).hover();
			const from = await row( 'Press kit' )
				.locator( '.cortext-row-drag-handle' )
				.boundingBox();
			const x = from.x + from.width / 2;
			const y = from.y + from.height / 2;
			await page.mouse.move( x, y );
			await page.mouse.down();
			await page.mouse.move( x + 3, y + 5, { steps: 3 } );
			const to = await row( 'Hiring' ).boundingBox();
			const height = to.y + to.height * 0.9;
			await page.mouse.move( x, height, { steps: 10 } );
			await page.mouse.move( x + 45, height, { steps: 5 } );
			await expect(
				editor.canvas.locator( '.cortext-row-drop-placeholder--parent' )
			).toBeVisible();
			const saved = page.waitForResponse( ( response ) =>
				decodeURIComponent( response.url() ).includes( '/reorder' )
			);
			await page.mouse.up();
			expect( ( await saved ).status() ).toBe( 200 );
			await expect( titles ).toHaveText( [
				'Launch',
				'Hiring',
				'Press kit',
			] );
			const { meta } = await requestUtils.rest( {
				path: `${ documentsPath }/${ created[ 'Press kit' ].id }`,
				params: { context: 'edit' },
			} );
			expect( meta[ subItems.parent_field ].map( Number ) ).toEqual( [
				created.Hiring.id,
			] );

			// A list's titles aren't edited in place, so a new sub-item opens.
			await row( 'Launch' ).hover();
			await row( 'Launch' )
				.getByRole( 'button', { name: 'Actions' } )
				.click( { force: true } );
			const creation = page.waitForResponse( ( response ) =>
				decodeURIComponent( response.url() ).includes(
					'/wp-abilities/v1/abilities/cortext/collection-document-create/run'
				)
			);
			await page
				.locator(
					'[data-wp-compat-overlay-slot] [role="menu"][data-open]'
				)
				.getByRole( 'menuitem', { name: 'Add sub-item' } )
				.click();
			created.New = await ( await creation ).json();
			await expect
				.poll( () => decodeURIComponent( page.url() ) )
				.toContain( String( created.New.id ) );
			await expect(
				page.getByRole( 'dialog', { name: 'Detail' } )
			).toBeVisible();
		} finally {
			for ( const { id } of Object.values( created ).reverse() ) {
				await deleteIfCreated(
					requestUtils,
					`${ documentsPath }/${ id }`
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
					`${ documentsPath }/${ collection.id }`
				);
			}
		}
	} );

	test( 'leaves the page where a row was dropped after scrolling', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		let table;
		try {
			await page.setViewportSize( { width: 1280, height: 560 } );
			table = await createLongTable( requestUtils );

			await openCollection( { admin, page }, table.collection.id );
			const { canvas } = editor;
			const row = canvas
				.locator( '.dataviews-view-table tbody > tr' )
				.filter( { hasText: 'Row 1.' } );
			const pageTop = () =>
				canvas
					.locator( 'html' )
					.evaluate( ( { scrollTop } ) => Math.round( scrollTop ) );

			for ( const cancels of [ true, false ] ) {
				await row.scrollIntoViewIfNeeded();
				await row.hover();
				const from = await row
					.locator( '.cortext-row-drag-handle' )
					.boundingBox();
				const x = from.x + from.width / 2;
				const y = from.y + from.height / 2;
				await page.mouse.move( x, y );
				await page.mouse.down();
				await page.mouse.move( x + 3, y + 5, { steps: 3 } );
				// Until the row's own place is out of view.
				await page.mouse.wheel( 0, 450 );
				await expect( row ).not.toBeInViewport();
				await page.mouse.move( x, 300, { steps: 5 } );
				await expect(
					canvas.locator( '.cortext-row-drop-placeholder' )
				).toBeInViewport();
				const top = await pageTop();

				if ( cancels ) {
					await page.keyboard.press( 'Escape' );
					await page.mouse.up();
				} else {
					const saved = page.waitForResponse( ( response ) =>
						decodeURIComponent( response.url() ).includes(
							'/reorder'
						)
					);
					await page.mouse.up();
					expect( ( await saved ).status() ).toBe( 200 );
					await expect( row ).toBeInViewport();
				}
				await expect(
					canvas.locator( '.cortext-row-drag-preview' )
				).toHaveCount( 0 );
				expect( await pageTop() ).toBe( top );
			}
		} finally {
			await deleteLongTable( requestUtils, table );
		}
	} );

	test( 'scrolls the page while a row is held at its top or bottom edge', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		let table;
		try {
			await page.setViewportSize( { width: 1280, height: 560 } );
			table = await createLongTable( requestUtils );

			await openCollection( { admin, page }, table.collection.id );
			const { canvas } = editor;
			const rows = canvas.locator( '.dataviews-view-table tbody > tr' );
			const row = rows.filter( { hasText: 'Row 1.' } );
			const pageTop = () =>
				canvas
					.locator( 'html' )
					.evaluate( ( { scrollTop } ) => scrollTop );
			const expectStill = async () => {
				const top = await pageTop();
				// Longer than a few frames of scrolling.
				await page.waitForTimeout( 300 );
				expect( await pageTop() ).toBe( top );
			};
			const pickUp = async () => {
				await row.hover();
				const from = await row
					.locator( '.cortext-row-drag-handle' )
					.boundingBox();
				const x = from.x + from.width / 2;
				const y = from.y + from.height / 2;
				await page.mouse.move( x, y );
				await page.mouse.down();
				await page.mouse.move( x + 3, y + 8, { steps: 3 } );
				return x;
			};

			// Held at the bottom it scrolls, and away from it no more.
			let x = await pickUp();
			await page.mouse.move( x, 550, { steps: 10 } );
			await expect( row ).not.toBeInViewport();
			await page.mouse.move( x, 300, { steps: 5 } );
			await expectStill();

			// Dropped while it scrolls, the row lands there and the page stops.
			await page.mouse.move( x, 550, { steps: 5 } );
			await expect(
				rows.filter( { hasText: 'Row 20.' } )
			).toBeInViewport();
			const saved = page.waitForResponse( ( response ) =>
				decodeURIComponent( response.url() ).includes( '/reorder' )
			);
			await page.mouse.up();
			await expectStill();
			expect( ( await saved ).status() ).toBe( 200 );
			await expect( row ).toBeInViewport();

			// Up again at the top, until Escape.
			const bottom = await pageTop();
			x = await pickUp();
			await page.mouse.move( x, 60, { steps: 10 } );
			await expect.poll( pageTop ).toBeLessThan( bottom - 50 );
			await page.keyboard.press( 'Escape' );
			await expectStill();
			await page.mouse.up();
		} finally {
			await deleteLongTable( requestUtils, table );
		}
	} );
} );
