/**
 * The sidebar's documents under a finger: a swipe scrolls them, a tap opens
 * one, and holding one picks it up or, let go in place, opens its menu.
 */
const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const REST = '/wp/v2/crtxt_documents';
const HOLD = 600;

test.use( {
	viewport: { width: 390, height: 600 },
	hasTouch: true,
	isMobile: true,
} );

test.describe( 'Sidebar documents on a touch screen', () => {
	const documents = [];

	test.beforeAll( async ( { requestUtils } ) => {
		// First in the tree, and more than fit.
		for ( let index = 0; index < 14; index++ ) {
			documents.push(
				await requestUtils.rest( {
					method: 'POST',
					path: REST,
					data: {
						title: `Touch ${ index }`,
						status: 'private',
						menu_order: -3000 + index,
					},
				} )
			);
		}
	} );

	test.afterAll( async ( { requestUtils } ) => {
		await requestUtils.resetPreferences();
		for ( const { id } of documents ) {
			await requestUtils.rest( {
				method: 'DELETE',
				path: `${ REST }/${ id }`,
				params: { force: true },
			} );
		}
	} );

	let finger;

	test.beforeEach( async ( { admin, page } ) => {
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ documents[ 0 ].id }`
		);
		await page.getByRole( 'button', { name: 'Open sidebar' } ).tap();
		await expect( rowOf( page, 1 ) ).toBeInViewport();
		const client = await page.context().newCDPSession( page );
		const touch = ( type, ...touchPoints ) =>
			client.send( 'Input.dispatchTouchEvent', { type, touchPoints } );
		finger = {
			down: ( point ) => touch( 'touchStart', point ),
			move: ( point ) => touch( 'touchMove', point ),
			up: () => touch( 'touchEnd' ),
			swipe: async ( { x, y }, yDistance ) => {
				await touch( 'touchStart', { x, y } );
				for ( let step = 1; step <= 10; step++ ) {
					await touch( 'touchMove', {
						x,
						y: y + ( yDistance * step ) / 10,
					} );
				}
				await touch( 'touchEnd' );
			},
		};
	} );

	function nodeOf( page, index ) {
		return page.locator(
			`#cortext-sidebar [data-cortext-document-id="${ documents[ index ].id }"]`
		);
	}

	function rowOf( page, index ) {
		return nodeOf( page, index ).locator(
			':scope > .cortext-sidebar__row-wrapper > .cortext-sidebar__row'
		);
	}

	async function middleOf( locator ) {
		const { x, y, height } = await locator.boundingBox();
		return { x: x + 100, y: y + height / 2 };
	}

	const copy = ( page ) =>
		page.locator( '#cortext-sidebar .cortext-drag-lift' );

	test( 'scrolls when a swipe starts on a document', async ( { page } ) => {
		const list = page.locator( '.cortext-sidebar__content' );
		// A row lifted for a moment is enough to stop the scroll.
		await page.evaluate( () => {
			window.liftedRows = 0;
			new window.MutationObserver( () => {
				if ( document.querySelector( '.cortext-drag-lift' ) ) {
					window.liftedRows++;
				}
			} ).observe( document.body, { childList: true, subtree: true } );
		} );
		for ( let swipe = 0; swipe < 3; swipe++ ) {
			await list.evaluate( ( element ) => element.scrollTo( 0, 0 ) );
			await finger.swipe( await middleOf( rowOf( page, 3 ) ), -100 );
			await expect
				.poll( () => list.evaluate( ( { scrollTop } ) => scrollTop ) )
				.toBeGreaterThan( 50 );
		}
		expect( await page.evaluate( () => window.liftedRows ) ).toBe( 0 );
	} );

	test( 'opens a document with a tap', async ( { page } ) => {
		await rowOf( page, 1 ).locator( '.cortext-sidebar__title' ).tap();
		await expect( page.locator( '#cortext-sidebar' ) ).toBeHidden();
		await expect( page ).toHaveURL(
			new RegExp( `${ documents[ 1 ].id }` )
		);
	} );

	test( 'moves a document held first', async ( { page, requestUtils } ) => {
		const from = await middleOf( rowOf( page, 3 ) );
		await finger.down( from );
		await page.waitForTimeout( HOLD );
		await expect( copy( page ) ).toBeVisible();
		// Up to the gap below the second document, then right to go inside it.
		const to = await middleOf( rowOf( page, 2 ) );
		for ( let step = 1; step <= 8; step++ ) {
			await finger.move( {
				x: from.x,
				y: from.y + ( ( to.y - 8 - from.y ) * step ) / 8,
			} );
		}
		for ( let step = 1; step <= 6; step++ ) {
			await finger.move( { x: from.x + step * 8, y: to.y - 8 } );
		}
		await expect(
			page.locator(
				'#cortext-sidebar .cortext-row-drop-placeholder--parent'
			)
		).toBeVisible();
		await finger.up();
		await expect
			.poll( async () => {
				const { parent } = await requestUtils.rest( {
					path: `${ REST }/${ documents[ 3 ].id }`,
					params: { context: 'edit', _fields: 'parent' },
				} );
				return parent;
			} )
			.toBe( documents[ 1 ].id );
		await expect( page.getByRole( 'menu' ) ).toHaveCount( 0 );
	} );

	test( 'opens the menu of a document held and let go', async ( {
		page,
	} ) => {
		const row = rowOf( page, 2 );
		await finger.down( await middleOf( row ) );
		await page.waitForTimeout( HOLD );
		// Android asks for the menu while the finger is still down.
		await row.evaluate( ( element ) =>
			element.dispatchEvent(
				new window.PointerEvent( 'contextmenu', {
					bubbles: true,
					cancelable: true,
					pointerType: 'touch',
				} )
			)
		);
		const rename = page.getByRole( 'menuitem', { name: 'Rename' } );
		await expect( copy( page ) ).toBeVisible();
		await expect( rename ).toHaveCount( 0 );
		await finger.up();
		await expect( rename ).toBeVisible();
		await expect( copy( page ) ).toHaveCount( 0 );
		// It stays after the drop settles, and works.
		await page.waitForTimeout( 500 );
		await rename.tap();
		await expect(
			page.getByRole( 'textbox', { name: 'Document title' } )
		).toBeVisible();
	} );
} );
