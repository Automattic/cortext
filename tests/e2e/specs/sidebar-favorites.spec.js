/**
 * E2E coverage for per-user sidebar favorites.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const SUFFIX = Date.now().toString( 36 ).slice( -4 );
const PAGE_TITLE = `E2E Favorite Page ${ SUFFIX }`;
const COLLECTION_TITLE = `E2E Favorite Collection ${ SUFFIX }`;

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
		// Best-effort cleanup; the record may already be gone.
	}
}

async function storedFavoriteKeys( requestUtils ) {
	const response = await requestUtils.rest( {
		path: '/cortext/v1/favorites',
	} );
	return ( response?.favorites ?? [] ).map(
		( favorite ) => `favorite:${ favorite.id }`
	);
}

async function expectStoredFavorites( requestUtils, keys ) {
	await expect
		.poll( () => storedFavoriteKeys( requestUtils ) )
		.toEqual( keys );
}

async function favoriteFromSidebar( page, title, requestUtils, storedKeys ) {
	const sidebar = page.locator( '.cortext-sidebar' );
	await sidebar.getByRole( 'button', { name: title, exact: true } ).hover();
	await sidebar
		.getByRole( 'button', {
			name: `Actions for ${ title }`,
			exact: true,
		} )
		.click( { force: true } );
	await page.getByRole( 'menuitem', { name: 'Add to favorites' } ).click();
	await expect(
		page.locator( '.cortext-sidebar__favorites' ).getByText( title )
	).toBeVisible();
	await expectStoredFavorites( requestUtils, storedKeys );
}

async function removeFavorite( page, title, requestUtils, storedKeys ) {
	const favorites = page.locator( '.cortext-sidebar__favorites' );
	await favorites
		.getByRole( 'button', {
			name: `Remove ${ title } from favorites`,
			exact: true,
		} )
		.click( { force: true } );
	await expectStoredFavorites( requestUtils, storedKeys );
}

async function favoriteTitles( page ) {
	return page
		.locator(
			'.cortext-sidebar__favorites .cortext-sidebar__favorite-title'
		)
		.evaluateAll( ( buttons ) =>
			buttons.map( ( button ) => button.textContent.trim() )
		);
}

async function dragFavoriteBefore(
	page,
	activeKey,
	overKey,
	requestUtils,
	storedKeys
) {
	const active = page.locator(
		`.cortext-sidebar__favorite-row[data-favorite-key="${ activeKey }"] .cortext-sidebar__row`
	);
	const over = page.locator(
		`.cortext-sidebar__favorite-row[data-favorite-key="${ overKey }"] .cortext-sidebar__row`
	);
	await active.scrollIntoViewIfNeeded();
	await over.scrollIntoViewIfNeeded();
	const activeBox = await active.boundingBox();
	const overBox = await over.boundingBox();
	expect( activeBox ).toBeTruthy();
	expect( overBox ).toBeTruthy();

	await page.mouse.move(
		activeBox.x + 12,
		activeBox.y + activeBox.height / 2
	);
	await page.mouse.down();
	await page.mouse.move( overBox.x + 12, overBox.y + overBox.height / 2, {
		steps: 8,
	} );
	await page.mouse.up();
	await expectStoredFavorites( requestUtils, storedKeys );
}

async function rowBackground( locator ) {
	return locator.evaluate(
		( element ) => window.getComputedStyle( element ).backgroundColor
	);
}

async function rowBackgroundFrames( locator, frameCount = 24 ) {
	return locator.evaluate(
		( element, count ) =>
			new Promise( ( resolve ) => {
				const frames = [];
				const sample = () => {
					frames.push(
						window.getComputedStyle( element ).backgroundColor
					);
					if ( frames.length >= count ) {
						resolve( frames );
						return;
					}
					window.requestAnimationFrame( sample );
				};
				window.requestAnimationFrame( sample );
			} ),
		frameCount
	);
}

async function activeElementClass( page ) {
	return page
		.locator( 'body' )
		.evaluate(
			( body ) =>
				body.ownerDocument.activeElement?.className?.toString() ?? ''
		);
}

test.describe( 'Sidebar favorites', () => {
	test( 'star, unstar, reorder, and persist favorites', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		let createdPage;
		let collection;

		try {
			createdPage = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: PAGE_TITLE,
					status: 'private',
				},
			} );
			collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: COLLECTION_TITLE,
					status: 'private',
				},
			} );
			await requestUtils.rest( {
				method: 'PUT',
				path: '/cortext/v1/favorites',
				data: { favorites: [] },
			} );

			await admin.visitAdminPage( 'admin.php', 'page=cortext' );
			const pageKey = `favorite:${ createdPage.id }`;
			const collectionKey = `favorite:${ collection.id }`;

			await favoriteFromSidebar( page, PAGE_TITLE, requestUtils, [
				pageKey,
			] );
			await favoriteFromSidebar( page, COLLECTION_TITLE, requestUtils, [
				pageKey,
				collectionKey,
			] );

			const favorites = page.locator(
				'.cortext-sidebar__section--favorites'
			);
			await expect(
				favorites.getByRole( 'heading', { name: 'Favorites' } )
			).toBeVisible();
			await expect( favorites.getByText( PAGE_TITLE ) ).toBeVisible();
			await expect(
				favorites.getByText( COLLECTION_TITLE )
			).toBeVisible();

			await admin.visitAdminPage( 'admin.php', 'page=cortext' );
			await expect(
				page.locator( '.cortext-sidebar__favorites' )
			).toBeVisible();
			await expect
				.poll( () => favoriteTitles( page ) )
				.toEqual( [ PAGE_TITLE, COLLECTION_TITLE ] );

			await removeFavorite( page, PAGE_TITLE, requestUtils, [
				collectionKey,
			] );
			await expect
				.poll( () => favoriteTitles( page ) )
				.toEqual( [ COLLECTION_TITLE ] );

			await favoriteFromSidebar( page, PAGE_TITLE, requestUtils, [
				collectionKey,
				pageKey,
			] );
			await dragFavoriteBefore(
				page,
				pageKey,
				collectionKey,
				requestUtils,
				[ pageKey, collectionKey ]
			);
			await expect
				.poll( () => favoriteTitles( page ) )
				.toEqual( [ PAGE_TITLE, COLLECTION_TITLE ] );

			await admin.visitAdminPage( 'admin.php', 'page=cortext' );
			await expect
				.poll( () => favoriteTitles( page ) )
				.toEqual( [ PAGE_TITLE, COLLECTION_TITLE ] );
		} finally {
			await deleteIfCreated(
				requestUtils,
				collection && `/wp/v2/crtxt_documents/${ collection.id }`
			);
			await deleteIfCreated(
				requestUtils,
				createdPage && `/wp/v2/crtxt_documents/${ createdPage.id }`
			);
		}
	} );

	test( 'moves a favorite by dragging a lifted copy, and with the keyboard', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const created = [];
		const titles = [ 'First', 'Second', 'Third' ].map(
			( name ) => `${ PAGE_TITLE } ${ name }`
		);

		try {
			for ( const title of titles ) {
				created.push(
					await requestUtils.rest( {
						method: 'POST',
						path: '/wp/v2/crtxt_documents',
						data: { title, status: 'private' },
					} )
				);
			}
			const keys = created.map( ( doc ) => `favorite:${ doc.id }` );
			await requestUtils.rest( {
				method: 'PUT',
				path: '/cortext/v1/favorites',
				data: {
					favorites: created.map( ( doc ) => ( { id: doc.id } ) ),
				},
			} );

			await admin.visitAdminPage( 'admin.php', 'page=cortext' );
			await expect.poll( () => favoriteTitles( page ) ).toEqual( titles );

			const rowFor = ( key ) =>
				page.locator(
					`.cortext-sidebar__favorite-row[data-favorite-key="${ key }"] .cortext-sidebar__row`
				);
			const from = await rowFor( keys[ 2 ] ).boundingBox();
			const to = await rowFor( keys[ 0 ] ).boundingBox();
			await page.mouse.move( from.x + 12, from.y + from.height / 2 );
			await page.mouse.down();
			await page.mouse.move( from.x + 18, from.y + from.height / 2, {
				steps: 4,
			} );
			await page.mouse.move( to.x + 12, to.y + to.height / 2, {
				steps: 12,
			} );
			// A lifted copy follows the pointer while the favorite's place
			// shows the drop outline.
			await expect(
				page.locator(
					'.cortext-sidebar__favorites .cortext-drag-lift .cortext-sidebar__drag-copy'
				)
			).toContainText( titles[ 2 ] );
			await expect( rowFor( keys[ 2 ] ) ).toHaveClass(
				/cortext-drop-placeholder/
			);
			await page.mouse.up();

			await expectStoredFavorites( requestUtils, [
				keys[ 2 ],
				keys[ 0 ],
				keys[ 1 ],
			] );
			await expect
				.poll( () => favoriteTitles( page ) )
				.toEqual( [ titles[ 2 ], titles[ 0 ], titles[ 1 ] ] );
			await expect(
				page.locator( '.cortext-sidebar__favorites .cortext-drag-lift' )
			).toHaveCount( 0 );

			// Each key waits for what the screen reader hears.
			const heard = ( text ) =>
				expect(
					page.getByRole( 'status' ).filter( { hasText: text } )
				).toBeAttached();
			await rowFor( keys[ 2 ] ).focus();
			await page.keyboard.press( 'Space' );
			await heard( `Picked up ${ titles[ 2 ] }.` );
			await page.keyboard.press( 'ArrowDown' );
			await heard( `is over ${ titles[ 0 ] }.` );
			await page.keyboard.press( 'ArrowDown' );
			await heard( `is over ${ titles[ 1 ] }.` );
			await page.keyboard.press( 'Space' );

			await expectStoredFavorites( requestUtils, [
				keys[ 0 ],
				keys[ 1 ],
				keys[ 2 ],
			] );
			await expect.poll( () => favoriteTitles( page ) ).toEqual( titles );
			// The moved favorite keeps the focus.
			await expect( rowFor( keys[ 2 ] ) ).toBeFocused();

			// Enter on a favorite's title opens it rather than picking the
			// row up.
			const firstTitle = rowFor( keys[ 0 ] ).locator(
				'.cortext-sidebar__favorite-title'
			);
			await firstTitle.focus();
			await page.keyboard.press( 'Enter' );
			await expect( page ).toHaveURL(
				new RegExp( `${ created[ 0 ].id }` )
			);
			await expect(
				page.locator(
					'.cortext-sidebar__favorites .cortext-drop-placeholder'
				)
			).toHaveCount( 0 );
		} finally {
			for ( const doc of created ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_documents/${ doc.id }`
				);
			}
		}
	} );

	test( 'favorite title click keeps the hover background stable', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		let createdPage;
		let otherPage;

		try {
			createdPage = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `${ PAGE_TITLE } Flash`,
					status: 'private',
				},
			} );
			otherPage = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `${ PAGE_TITLE } Flash Target`,
					status: 'private',
				},
			} );
			await requestUtils.rest( {
				method: 'PUT',
				path: '/cortext/v1/favorites',
				data: {
					favorites: [ { id: createdPage.id }, { id: otherPage.id } ],
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ createdPage.id }`
			);

			const row = page.locator(
				`.cortext-sidebar__favorite-row[data-favorite-key="favorite:${ createdPage.id }"] .cortext-sidebar__row`
			);
			const title = row.locator( '.cortext-sidebar__favorite-title' );
			await expect( row ).toBeVisible();
			await title.hover();

			const hoveredBackground = await rowBackground( row );
			const box = await title.boundingBox();
			expect( box ).toBeTruthy();

			await page.mouse.move(
				box.x + box.width / 2,
				box.y + box.height / 2
			);
			await page.mouse.down();
			const downBackground = await rowBackground( row );
			await page.mouse.up();
			const upBackground = await rowBackground( row );
			const activeClass = await activeElementClass( page );
			const postClickBackgrounds = await rowBackgroundFrames( row );

			expect( downBackground ).toBe( hoveredBackground );
			expect( upBackground ).toBe( hoveredBackground );
			expect( activeClass ).not.toContain(
				'cortext-sidebar__favorite-title'
			);
			expect( postClickBackgrounds ).toEqual(
				Array( postClickBackgrounds.length ).fill( hoveredBackground )
			);

			const otherRow = page.locator(
				`.cortext-sidebar__favorite-row[data-favorite-key="favorite:${ otherPage.id }"] .cortext-sidebar__row`
			);
			const otherTitle = otherRow.locator(
				'.cortext-sidebar__favorite-title'
			);
			const otherIdleBackground = await rowBackground( otherRow );
			await otherTitle.hover();
			const otherHoveredBackground = await rowBackground( otherRow );
			// Guards the comparisons below against reading a resting row.
			expect( otherHoveredBackground ).not.toBe( otherIdleBackground );
			const otherBox = await otherTitle.boundingBox();
			expect( otherBox ).toBeTruthy();

			await page.mouse.move(
				otherBox.x + otherBox.width / 2,
				otherBox.y + otherBox.height / 2
			);
			await page.mouse.down();
			const otherDownBackground = await rowBackground( otherRow );
			await page.mouse.up();
			const otherUpBackground = await rowBackground( otherRow );
			const otherPostClickBackgrounds =
				await rowBackgroundFrames( otherRow );

			expect( otherDownBackground ).toBe( otherHoveredBackground );
			expect( otherUpBackground ).toBe( otherHoveredBackground );
			expect( otherPostClickBackgrounds ).toEqual(
				Array( otherPostClickBackgrounds.length ).fill(
					otherHoveredBackground
				)
			);
			await expect
				.poll( () => activeElementClass( page ) )
				.not.toContain( 'cortext-sidebar__favorite-title' );
		} finally {
			await deleteIfCreated(
				requestUtils,
				otherPage && `/wp/v2/crtxt_documents/${ otherPage.id }`
			);
			await deleteIfCreated(
				requestUtils,
				createdPage && `/wp/v2/crtxt_documents/${ createdPage.id }`
			);
		}
	} );

	test( 'favorite a collection and a row, and lock a row, from the inspector', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const collectionTitle = `E2E Inspector Collection ${ SUFFIX }`;
		const rowTitle = `E2E Inspector Row ${ SUFFIX }`;
		let collection;
		let row;

		async function favoriteFromInspector( target, inspectorClass ) {
			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ target.id }`
			);
			const actions = page
				.locator( inspectorClass )
				.locator( '.cortext-document-inspector__actions' );
			await expect(
				actions.getByRole( 'button', { name: 'Move to Trash' } )
			).toBeVisible();
			await actions
				.getByRole( 'button', { name: 'Add to favorites' } )
				.click();
		}

		try {
			collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: collectionTitle,
					status: 'private',
					cortext_collection: true,
				},
			} );
			row = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: rowTitle,
					status: 'private',
					cortext_trait: collection.id,
				},
			} );
			await requestUtils.rest( {
				method: 'PUT',
				path: '/cortext/v1/favorites',
				data: { favorites: [] },
			} );

			const collectionKey = `favorite:${ collection.id }`;
			const rowKey = `favorite:${ row.id }`;

			await favoriteFromInspector(
				collection,
				'.cortext-document-inspector'
			);
			await expectStoredFavorites( requestUtils, [ collectionKey ] );

			await favoriteFromInspector( row, '.cortext-document-inspector' );
			await expectStoredFavorites( requestUtils, [
				collectionKey,
				rowKey,
			] );
			await expect(
				page
					.locator( '.cortext-sidebar__favorites' )
					.getByText( rowTitle )
			).toBeVisible();

			// Actions stay usable on a locked row, so it can be unlocked here.
			const rowActions = page.locator(
				'.cortext-document-inspector .cortext-document-inspector__actions'
			);
			await rowActions.getByRole( 'button', { name: 'Lock' } ).click();
			await expect(
				page.locator( '.cortext-breadcrumbs .cortext-frozen-badge' )
			).toContainText( 'Locked' );
			await rowActions.getByRole( 'button', { name: 'Unlock' } ).click();
			await expect(
				page.locator( '.cortext-breadcrumbs .cortext-frozen-badge' )
			).toHaveCount( 0 );
		} finally {
			await deleteIfCreated(
				requestUtils,
				row && `/wp/v2/crtxt_documents/${ row.id }`
			);
			await deleteIfCreated(
				requestUtils,
				collection && `/wp/v2/crtxt_documents/${ collection.id }`
			);
		}
	} );
} );
