/**
 * History on a phone: the list of versions takes half the screen, with the
 * version picked in the other half. A tap on the document folds the list and
 * leaves the version's changes, where "Older" and "Newer" lead to the others.
 * "‹ History" brings the list back.
 */
const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const { uniqueSuffix } = require( '../utils' );

const REST = '/wp/v2/crtxt_documents';

test.use( {
	viewport: { width: 390, height: 844 },
	hasTouch: true,
	isMobile: true,
} );

test.describe( 'Mobile history', () => {
	let documentId;

	test.beforeAll( async ( { requestUtils } ) => {
		const created = await requestUtils.rest( {
			method: 'POST',
			path: REST,
			data: {
				title: 'Trip plan',
				status: 'private',
				content:
					'<!-- wp:cortext/document-icon /--><!-- wp:post-title /--><!-- wp:paragraph --><p>Go to Lisbon</p><!-- /wp:paragraph -->',
				meta: {
					cortext_document_icon: JSON.stringify( {
						type: 'emoji',
						value: '🧳',
					} ),
				},
			},
		} );
		documentId = created.id;
	} );

	test.afterAll( async ( { requestUtils } ) => {
		await requestUtils.resetPreferences();
		await requestUtils.rest( {
			method: 'DELETE',
			path: `${ REST }/${ documentId }`,
			params: { force: true },
		} );
	} );

	// Saves minutes apart share a version, but a restore keeps what it replaces
	// as one of its own.
	async function restoreFirst( requestUtils, id ) {
		const [ first ] = await requestUtils.rest( {
			path: `${ REST }/${ id }/revisions`,
		} );
		await requestUtils.rest( {
			method: 'POST',
			path: `/cortext/v1/documents/${ id }/restore-revision`,
			data: { revision_id: first.id },
		} );
	}

	// "Go to Lisbon by train" went back to "Go to Lisbon".
	async function createWithVersions( requestUtils ) {
		const content = ( text ) =>
			`<!-- wp:post-title /--><!-- wp:paragraph --><p>${ text }</p><!-- /wp:paragraph -->`;
		const { id } = await requestUtils.rest( {
			method: 'POST',
			path: REST,
			data: {
				title: 'Trip',
				status: 'private',
				content: content( 'Go to Lisbon' ),
			},
		} );
		await requestUtils.rest( {
			method: 'POST',
			path: `${ REST }/${ id }`,
			data: { content: content( 'Go to Lisbon by train' ) },
		} );
		await restoreFirst( requestUtils, id );
		return id;
	}

	test( 'shows the versions picked, goes into one, on to another and back', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const id = await createWithVersions( requestUtils );
		await admin.visitAdminPage( 'admin.php', `page=cortext&p=/${ id }` );
		const canvas = page.frameLocator( 'iframe[name="editor-canvas"]' );
		const text = canvas.locator( 'p.wp-block-paragraph' );
		const list = page.locator( '.cortext-revision-history' );
		const versions = list.locator( '.cortext-revision-history__button' );
		const earlier = versions.filter( { hasText: 'Before the restore' } );
		const history = page.getByRole( 'button', {
			name: 'History',
			exact: true,
		} );
		const exit = page.getByRole( 'button', { name: 'Exit', exact: true } );
		const back = page.getByRole( 'button', { name: 'Back to History' } );
		const steps = page.getByRole( 'group', { name: 'Versions' } );
		const older = steps.getByRole( 'button', { name: 'Older version' } );
		const newer = steps.getByRole( 'button', { name: 'Newer version' } );
		const spoken = page.locator( '#a11y-speak-polite' );

		// The current version opens with the list, under the document.
		await expect( text ).toHaveText( 'Go to Lisbon' );
		await history.click();
		await expect( versions.first() ).toHaveAttribute(
			'aria-current',
			'true'
		);
		await expect(
			page.getByRole( 'button', { name: 'History, hide the list' } )
		).toBeFocused();

		await expect( versions.first() ).toBeInViewport( { ratio: 1 } );
		const { y } = await list.boundingBox();
		expect( y ).toBeGreaterThan( 844 * 0.45 );

		// The list stays while the reader picks one after another.
		await versions.last().tap();
		await expect( versions.last() ).toHaveAttribute(
			'aria-current',
			'true'
		);
		await earlier.tap();
		await expect( earlier ).toHaveAttribute( 'aria-current', 'true' );
		await expect( text ).toHaveText( 'Go to Lisbon by train' );
		await expect( text ).toBeInViewport( { ratio: 1 } );
		await expect( earlier ).toBeInViewport( { ratio: 1 } );
		await expect( exit ).toBeVisible();

		// A tap on the document folds it, and the way back gets focus.
		await text.tap();
		await expect( list ).toBeHidden();
		await expect( exit ).toBeHidden();
		await expect( back ).toBeFocused();
		await expect( older ).toBeEnabled();
		await expect( newer ).toBeEnabled();
		// Its only change is on screen.
		await expect(
			page.getByRole( 'button', { name: 'Next change' } )
		).toBeHidden();
		const total = await versions.count();

		// Going through versions keeps focus, and stops at both ends.
		await older.click();
		await expect( steps ).toContainText( 'Created · Today' );
		await expect( text ).toHaveText( 'Go to Lisbon' );
		await expect( older ).toBeFocused();
		await expect( older ).toBeDisabled();
		await expect( spoken ).toHaveText(
			new RegExp( `, Version 1 of ${ total }, First version$` )
		);
		for ( let index = 1; index < total; index++ ) {
			await newer.click();
		}
		await expect( newer ).toBeDisabled();
		await expect( spoken ).toContainText(
			`, Version ${ total } of ${ total }, `
		);
		for ( let index = 1; index < total; index++ ) {
			await older.click();
		}

		// The list comes back on the version reached, in view.
		await page
			.locator( '.interface-complementary-area.cortext-revision-history' )
			.evaluate( ( element ) => {
				element.style.maxHeight = '130px';
				element.scrollTop = 0;
			} );
		await back.click();
		await expect( versions.last() ).toBeFocused();
		await expect( versions.last() ).toHaveAttribute(
			'aria-current',
			'true'
		);
		await expect( versions.last() ).toBeInViewport( { ratio: 1 } );

		// So does Escape from a version, however many it went through, and
		// from the list it leaves History.
		await text.click();
		await expect( list ).toBeHidden();
		await newer.click();
		await page.keyboard.press( 'Escape' );
		await expect( list ).toBeVisible();
		await page.keyboard.press( 'Escape' );
		await expect( list ).toBeHidden();
		await expect( history ).toBeFocused();
		await expect( text ).toHaveText( 'Go to Lisbon' );

		// On its side, the list sits beside the document, and folds too.
		await page.setViewportSize( { width: 780, height: 340 } );
		await history.click();
		await expect( earlier ).toBeInViewport( { ratio: 1 } );
		const side = await list.boundingBox();
		expect( side.x ).toBeGreaterThan( 780 / 2 );
		await expect( text ).toBeInViewport();
		await text.click();
		await expect( list ).toBeHidden();
		// The top bar has it all.
		const { y: top, height } = await steps.boundingBox();
		expect( top + height ).toBeLessThanOrEqual( 52 );
		await older.click();
		await expect( spoken ).toContainText(
			`, Version ${ total - 1 } of ${ total }, `
		);
		await back.click();
		await expect( list ).toBeVisible();

		await requestUtils.rest( {
			method: 'DELETE',
			path: `${ REST }/${ id }`,
			params: { force: true },
		} );
	} );

	test( 'goes into a version with a double tap or a double click', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const id = await createWithVersions( requestUtils );
		await admin.visitAdminPage( 'admin.php', `page=cortext&p=/${ id }` );
		const list = page.locator( '.cortext-revision-history' );
		const versions = list.locator( '.cortext-revision-history__button' );
		const back = page.getByRole( 'button', { name: 'Back to History' } );
		await page
			.getByRole( 'button', { name: 'History', exact: true } )
			.click();
		await expect( versions.first() ).toHaveAttribute(
			'aria-current',
			'true'
		);
		for ( const press of [
			async ( ...at ) => {
				await page.touchscreen.tap( ...at );
				await page.touchscreen.tap( ...at );
			},
			( ...at ) => page.mouse.dblclick( ...at ),
		] ) {
			await expect( versions.first() ).toBeVisible();
			// The rows below the open one move as it closes.
			await versions.first().tap();
			await expect(
				list.locator( '[class^="cortext-revision-changes"]' ).first()
			).toBeVisible();
			await page.waitForTimeout( 500 );
			const row = versions.filter( { hasText: 'Before the restore' } );
			const { x, y, width, height } = await row.boundingBox();
			await press( x + width / 2, y + height / 2 );
			await expect( list ).toBeHidden();
			await back.click();
			await expect( row ).toHaveAttribute( 'aria-current', 'true' );
		}
		await requestUtils.rest( {
			method: 'DELETE',
			path: `${ REST }/${ id }`,
			params: { force: true },
		} );
	} );

	for ( const isFolded of [ false, true ] ) {
		test( `restores a version with the list ${
			isFolded ? 'folded' : 'open'
		}, and undoes it`, async ( { admin, page, requestUtils } ) => {
			const id = await createWithVersions( requestUtils );
			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ id }`
			);
			const canvas = page.frameLocator( 'iframe[name="editor-canvas"]' );
			const text = canvas.locator( 'p.wp-block-paragraph' );
			const list = page.locator( '.cortext-revision-history' );
			const restore = page.getByRole( 'button', {
				name: 'Restore',
				exact: true,
			} );
			await expect( text ).toHaveText( 'Go to Lisbon' );
			await page
				.getByRole( 'button', { name: 'History', exact: true } )
				.click();
			await list
				.locator( '.cortext-revision-history__button' )
				.filter( { hasText: 'Before the restore' } )
				.click();
			await expect( text ).toHaveText( 'Go to Lisbon by train' );
			await expect( list ).toBeVisible();
			if ( isFolded ) {
				await text.tap();
				await expect( list ).toBeHidden();
			}

			await restore.click();
			await expect( restore ).toBeHidden();
			await expect( list ).toBeHidden();
			await expect( text ).toHaveText( 'Go to Lisbon by train' );
			await page.getByRole( 'button', { name: 'Undo' } ).last().click();
			await expect( text ).toHaveText( 'Go to Lisbon' );

			await requestUtils.rest( {
				method: 'DELETE',
				path: `${ REST }/${ id }`,
				params: { force: true },
			} );
		} );
	}

	test( 'folds the list with a tap anywhere on the document, which does nothing else', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const create = ( data ) =>
			requestUtils.rest( {
				method: 'POST',
				path: REST,
				data: { status: 'private', ...data },
			} );
		const collection = await create( { title: 'Places' } );
		await requestUtils.rest( {
			method: 'POST',
			path: `/cortext/v1/collections/${ collection.id }/fields`,
			data: { title: 'City', type: 'text' },
		} );
		const row = await create( {
			title: 'Belem tower',
			cortext_trait: collection.id,
		} );
		const pixel =
			'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
		const { id } = await create( {
			title: 'Trip',
			content: `<!-- wp:post-title /--><!-- wp:paragraph --><p><a href="https://example.com/">A link</a></p><!-- /wp:paragraph --><!-- wp:image {"width":"200px","height":"120px"} --><figure class="wp-block-image is-resized"><img src="${ pixel }" alt="" style="width:200px;height:120px"/></figure><!-- /wp:image --><!-- wp:cortext/data-view ${ JSON.stringify(
				{ collectionId: collection.id }
			) } /-->`,
		} );

		// The version takes a while to open, and a tap meanwhile isn't lost.
		let release;
		const held = new Promise( ( resolve ) => ( release = resolve ) );
		await page.route( /settle-revisions/, async ( route ) => {
			await held;
			await route.continue();
		} );
		await admin.visitAdminPage( 'admin.php', `page=cortext&p=/${ id }` );
		const canvas = page.frameLocator( 'iframe[name="editor-canvas"]' );
		const link = canvas.getByRole( 'link', { name: 'A link' } );
		const list = page.locator( '.cortext-revision-history' );
		const back = page.getByRole( 'button', { name: 'Back to History' } );
		await expect( link ).toBeVisible();
		await page
			.getByRole( 'button', { name: 'History', exact: true } )
			.click();
		await expect( list ).toBeVisible();
		await link.tap();
		await expect( list ).toBeHidden();
		await expect( canvas.locator( ':focus' ) ).toHaveCount( 0 );
		release();
		await expect( back ).toBeVisible();
		await expect( list ).toBeHidden();

		const url = page.url();
		for ( const target of [
			link,
			canvas.locator( '.wp-block-image img' ),
			canvas.getByText( 'Belem tower' ).first(),
			canvas.getByText( 'City' ).first(),
		] ) {
			await back.click();
			await expect( list ).toBeVisible();
			await target.scrollIntoViewIfNeeded();
			const { x, y, width, height } = await target.boundingBox();
			const at = [ x + width / 2, y + height / 2 ];
			await page.touchscreen.tap( ...at );
			await page.touchscreen.tap( ...at );
			await expect( list ).toBeHidden();
			await expect( back ).toBeVisible();
			await expect( canvas.getByRole( 'menu' ) ).toHaveCount( 0 );
			await expect( page.getByRole( 'menu' ) ).toHaveCount( 0 );
			expect( page.url() ).toBe( url );
			expect( page.context().pages() ).toHaveLength( 1 );
		}

		for ( const post of [ id, row.id, collection.id ] ) {
			await requestUtils.rest( {
				method: 'DELETE',
				path: `${ REST }/${ post }`,
				params: { force: true },
			} );
		}
	} );

	test( 'has versions a finger can hit and an icon that fits the page', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ documentId }`
		);
		// Its box is what History outlines when the icon changed.
		const icon = page
			.frameLocator( 'iframe[name="editor-canvas"]' )
			.locator( '.cortext-document-icon-block' );
		await expect( icon ).toBeVisible();
		const { x, width } = await icon.boundingBox();
		expect( x + width ).toBeLessThanOrEqual( 390 );

		const id = await createWithVersions( requestUtils );
		await admin.visitAdminPage( 'admin.php', `page=cortext&p=/${ id }` );
		await page
			.getByRole( 'button', { name: 'History', exact: true } )
			.click();
		const restore = page.getByRole( 'button', {
			name: 'Restore',
			exact: true,
		} );
		const versions = page.locator( '.cortext-revision-history__button' );
		await expect( versions.first() ).toHaveAttribute(
			'aria-current',
			'true'
		);
		// Restoring the current version would change nothing.
		await expect( restore ).toHaveCount( 0 );
		await versions.last().tap();
		for ( const control of [
			page.locator( '.cortext-revision-history__button' ).first(),
			page.getByRole( 'button', { name: 'History, hide the list' } ),
			page.getByRole( 'button', { name: 'Exit', exact: true } ),
			restore,
		] ) {
			await expect( control ).toBeVisible();
			expect(
				( await control.boundingBox() ).height
			).toBeGreaterThanOrEqual( 44 );
		}
		await page
			.getByRole( 'button', { name: 'History, hide the list' } )
			.click();
		for ( const name of [
			'Back to History',
			'Older version',
			'Newer version',
			'Restore',
		] ) {
			const control = page.getByRole( 'button', { name } );
			await expect( control ).toBeVisible();
			expect(
				( await control.boundingBox() ).height
			).toBeGreaterThanOrEqual( 44 );
		}
	} );

	test( 'goes from one change of a version to the next', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const days = ( words = {} ) =>
			'<!-- wp:post-title /-->' +
			Array.from(
				{ length: 12 },
				( _, day ) =>
					`<!-- wp:heading --><h2 class="wp-block-heading">Day ${
						day + 1
					}</h2><!-- /wp:heading --><!-- wp:paragraph --><p>${
						words[ day + 1 ] ?? 'We walked all day.'
					}</p><!-- /wp:paragraph -->`
			).join( '' );
		const { id } = await requestUtils.rest( {
			method: 'POST',
			path: REST,
			data: { title: 'Trip', status: 'private', content: days() },
		} );
		await requestUtils.rest( {
			method: 'POST',
			path: `${ REST }/${ id }`,
			data: {
				title: 'Trip diary',
				content: days( {
					9: 'We swam all day.',
					// Taller than the screen.
					11: 'We swam all day. '.repeat( 90 ),
				} ),
			},
		} );
		await restoreFirst( requestUtils, id );
		await admin.visitAdminPage( 'admin.php', `page=cortext&p=/${ id }` );
		const canvas = page.frameLocator( 'iframe[name="editor-canvas"]' );
		await page
			.getByRole( 'button', { name: 'History', exact: true } )
			.click();
		await page
			.locator( '.cortext-revision-history__button' )
			.filter( { hasText: 'Before the restore' } )
			.click();
		await page
			.getByRole( 'button', { name: 'History, hide the list' } )
			.click();

		const arrows = page.getByRole( 'group', {
			name: 'Changes in this version',
		} );
		const next = arrows.getByRole( 'button', { name: 'Next change' } );
		const spoken = page.locator( '#a11y-speak-polite' );
		await expect( canvas.locator( 'h1 ins' ) ).toHaveText( ' diary' );
		await expect(
			arrows.getByRole( 'button', { name: 'Previous change' } )
		).toBeDisabled();
		await expect( spoken ).toHaveText( /, 3 changes$/ );

		await next.tap();
		await expect( spoken ).toHaveText( /^Day 9, change 2 of 3$/ );
		await expect( canvas.getByText( 'swam' ).first() ).toBeInViewport( {
			ratio: 1,
		} );

		await next.tap();
		await expect( spoken ).toHaveText( /^Day 11, change 3 of 3$/ );
		const long = canvas.locator( '[data-cortext-change="current"]' );
		await expect
			.poll( async () => Math.round( ( await long.boundingBox() ).y ) )
			.toBe( 52 + 24 );
		await expect( next ).toBeDisabled();

		const { height } = await next.boundingBox();
		expect( height ).toBeGreaterThanOrEqual( 44 );
		const { y, height: size } = await arrows.boundingBox();
		const bar = page.getByRole( 'group', { name: 'Versions' } );
		expect( y + size ).toBeLessThanOrEqual( ( await bar.boundingBox() ).y );

		await page.getByRole( 'button', { name: 'Hide changes' } ).tap();
		await expect( spoken ).toHaveText( 'Changes hidden' );
		await expect( arrows ).toBeHidden();
		await requestUtils.rest( {
			method: 'DELETE',
			path: `${ REST }/${ id }`,
			params: { force: true },
		} );
	} );

	test( "opens from a document's menu in the sidebar, wherever the user is", async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const title = `Packing ${ uniqueSuffix() }`;
		const create = ( data ) =>
			requestUtils.rest( {
				method: 'POST',
				path: REST,
				data: { status: 'private', ...data },
			} );
		const target = await create( { title } );
		const collection = await create( { title: 'Places' } );
		await requestUtils.rest( {
			method: 'POST',
			path: `/cortext/v1/collections/${ collection.id }/fields`,
			data: { title: 'City', type: 'text' },
		} );
		const name = page.locator( '.cortext-breadcrumbs' );
		const list = page.locator( '.cortext-revision-history' );
		const versions = list.locator( '.cortext-revision-history__button' );
		const sidebar = page.locator( '#cortext-sidebar' );

		for ( const from of [ 'traits', collection.id, documentId ] ) {
			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ from }`
			);
			await page
				.getByRole( 'button', { name: 'Open sidebar', exact: true } )
				.click();
			await sidebar
				.getByRole( 'button', {
					name: `Actions for ${ title }`,
					exact: true,
				} )
				.click();
			await page
				.getByRole( 'menuitem', { name: 'History', exact: true } )
				.click();

			await expect( name ).toContainText( title );
			await expect( versions.first() ).toHaveAttribute(
				'aria-current',
				'true'
			);
			// It could still close with the document before.
			await page.waitForTimeout( 600 );
			await expect( versions.first() ).toBeInViewport( { ratio: 1 } );

			await page
				.getByRole( 'button', { name: 'Exit', exact: true } )
				.click();
			await expect( list ).toBeHidden();
			await expect( name ).toContainText( title );
		}

		for ( const { id } of [ target, collection ] ) {
			await requestUtils.rest( {
				method: 'DELETE',
				path: `${ REST }/${ id }`,
				params: { force: true },
			} );
		}
	} );
} );
