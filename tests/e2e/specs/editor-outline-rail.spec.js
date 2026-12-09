/**
 * E2E coverage for the outline rail on the canvas's right edge.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const FILLER = `<!-- wp:paragraph --><p>${ 'Long enough to scroll. '.repeat(
	60
) }</p><!-- /wp:paragraph -->`;
const heading = ( text, level = 2 ) =>
	`<!-- wp:heading${
		level === 2 ? '' : ` {"level":${ level }}`
	} --><h${ level } class="wp-block-heading">${ text }</h${ level }><!-- /wp:heading -->`;

const LONG_CONTENT = [
	heading( 'Rail first' ),
	FILLER,
	heading( 'Rail second', 3 ),
	FILLER,
	heading( 'Rail last' ),
	FILLER,
].join( '\n\n' );

async function openDocument( { admin, page, requestUtils }, content ) {
	const doc = await requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: { title: 'E2E Outline rail', status: 'private', content },
	} );
	await admin.visitAdminPage( 'admin.php', `page=cortext&p=/${ doc.id }` );
	await page.waitForFunction(
		( id ) =>
			window.wp?.data?.select( 'core/editor' )?.getCurrentPostId?.() ===
			id,
		doc.id,
		{ timeout: 15_000 }
	);
	// An open inspector is a saved preference, and at the test viewport it
	// leaves no margin for the rail. Start every test with it closed.
	await page.evaluate( () =>
		window.wp.data
			.dispatch( 'core/interface' )
			.disableComplementaryArea( 'cortext' )
	);
	return doc;
}

function canvasScrollY( page ) {
	return page
		.frameLocator( 'iframe[name="editor-canvas"]' )
		.locator( 'body' )
		.evaluate( ( body ) => body.ownerDocument.defaultView.scrollY );
}

test.describe( 'Outline rail', () => {
	let doc;

	test.afterEach( async ( { requestUtils } ) => {
		if ( doc ) {
			await requestUtils.rest( {
				method: 'DELETE',
				path: `/wp/v2/crtxt_documents/${ doc.id }`,
				params: { force: true },
			} );
			doc = null;
		}
	} );

	test( 'opens on hover and scrolls the canvas to a heading', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		doc = await openDocument( { admin, page, requestUtils }, LONG_CONTENT );
		const rail = page.getByRole( 'button', {
			name: 'Outline',
			exact: true,
		} );
		await expect( rail ).toBeVisible();

		await rail.hover();
		const card = page.getByRole( 'menu', { name: 'Outline', exact: true } );
		await expect( card.getByRole( 'menuitem' ) ).toHaveText( [
			'Rail first',
			'Rail second',
			'Rail last',
		] );

		const urlBefore = page.url();
		await card.getByRole( 'menuitem', { name: 'Rail last' } ).click();
		await expect.poll( () => canvasScrollY( page ) ).toBeGreaterThan( 0 );
		await expect(
			card.getByRole( 'menuitem', { name: 'Rail last' } )
		).toHaveAttribute( 'aria-current', 'location' );
		// Only the canvas scrolls: the top bar stays in view and the URL
		// doesn't change.
		await expect( page.locator( '.cortext-topbar' ) ).toBeInViewport();
		expect( page.url() ).toBe( urlBefore );
	} );

	test( 'works from the keyboard', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		doc = await openDocument( { admin, page, requestUtils }, LONG_CONTENT );
		const rail = page.getByRole( 'button', {
			name: 'Outline',
			exact: true,
		} );
		await rail.focus();
		await page.keyboard.press( 'Enter' );

		const card = page.getByRole( 'menu', { name: 'Outline', exact: true } );
		await expect(
			card.getByRole( 'menuitem', { name: 'Rail first' } )
		).toBeFocused();
		await page.keyboard.press( 'ArrowDown' );
		await expect(
			card.getByRole( 'menuitem', { name: 'Rail second' } )
		).toBeFocused();

		await page.keyboard.press( 'Escape' );
		await expect( card ).toBeHidden();
		await expect( rail ).toBeFocused();
	} );

	test( 'stays away with fewer than two headings', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		doc = await openDocument(
			{ admin, page, requestUtils },
			[ heading( 'Only one' ), FILLER ].join( '\n\n' )
		);
		await expect(
			page.locator( '.cortext-document-actions' ).getByRole( 'button', {
				name: 'Settings',
			} )
		).toBeVisible();
		await expect(
			page.getByRole( 'button', { name: 'Outline', exact: true } )
		).toHaveCount( 0 );
	} );
} );
