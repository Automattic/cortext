/**
 * E2E coverage for the peek in the address (`?peek=<mode>:<uri>`).
 *
 * Opens rows of a collection in a peek and checks that a reload keeps it,
 * Back closes it and Forward opens it again, a link opens a centered peek,
 * a pinned peek follows you to another page, and edits are saved before
 * Back closes the peek.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const SUFFIX = Date.now().toString( 36 ).slice( -4 );
const COLLECTION_TITLE = `E2E Peek Address ${ SUFFIX }`;
const OTHER_PAGE_TITLE = `E2E Peek Elsewhere ${ SUFFIX }`;

test.describe( 'Peek in the address', () => {
	const created = [];
	let collection;
	let otherPage;
	let rows;

	const createDoc = async ( requestUtils, path, data ) => {
		const record = await requestUtils.rest( {
			method: 'POST',
			path,
			data: { status: 'private', ...data },
		} );
		created.push( { path, id: record.id } );
		return record;
	};

	test.beforeAll( async ( { requestUtils } ) => {
		collection = await createDoc( requestUtils, '/wp/v2/crtxt_documents', {
			title: COLLECTION_TITLE,
		} );
		const field = await requestUtils.rest( {
			method: 'POST',
			path: `/cortext/v1/collections/${ collection.id }/fields`,
			data: { title: 'Owner', type: 'text' },
		} );
		created.push( { path: '/wp/v2/crtxt_fields', id: field.id } );
		rows = [];
		for ( const title of [ 'Launch plan', 'Budget' ] ) {
			rows.push(
				await createDoc( requestUtils, '/wp/v2/crtxt_documents', {
					title,
					cortext_trait: collection.id,
					meta: { [ `field-${ field.id }` ]: 'Ada' },
				} )
			);
		}
		otherPage = await createDoc( requestUtils, '/wp/v2/crtxt_documents', {
			title: OTHER_PAGE_TITLE,
		} );
	} );

	test.afterAll( async ( { requestUtils } ) => {
		for ( const { path, id } of created.reverse() ) {
			await requestUtils
				.rest( {
					method: 'DELETE',
					path: `${ path }/${ id }`,
					params: { force: true },
				} )
				.catch( () => {} );
		}
	} );

	const peekParam = ( page ) =>
		new URL( page.url() ).searchParams.getAll( 'peek' );
	const pageParam = ( page ) => new URL( page.url() ).searchParams.get( 'p' );
	const peekShell = ( page ) =>
		page.locator(
			'.cortext-row-detail-sidebar-shell:not(.cortext-row-detail-sidebar-shell--closing)'
		);
	const peekToolbar = ( page ) =>
		peekShell( page ).locator( '.cortext-row-detail__toolbar' );
	// Addresses end in the document's id; the slug in front is cosmetic and
	// depends on where the document was opened from.
	const addressOf = ( id ) => new RegExp( `^(.+-)?${ id }$` );
	const peekOf = ( mode, row ) =>
		new RegExp( `^${ mode }:(.+-)?${ row.id }$` );
	const onePeek = ( page ) => {
		const peeks = peekParam( page );
		return peeks.length === 1 ? peeks[ 0 ] : peeks.join( ' & ' );
	};
	const pagePath = ( page ) => pageParam( page ).replace( /^\//, '' );

	async function visitCollection( admin, page, query = '' ) {
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ collection.id }${ query }`
		);
		await expect(
			page
				.getByRole( 'region', { name: 'Content' } )
				.frameLocator( 'iframe[name="editor-canvas"]' )
				.first()
				.locator( '.cortext-data-view tbody tr' )
				.first()
		).toBeVisible( { timeout: 15_000 } );
	}

	async function openRow( page, title ) {
		const row = page
			.getByRole( 'region', { name: 'Content' } )
			.frameLocator( 'iframe[name="editor-canvas"]' )
			.first()
			.locator( '.cortext-data-view tbody tr' )
			.filter( { hasText: title } );
		await row.hover();
		await row.locator( '.cortext-title-cell__open' ).click();
		await expect( peekToolbar( page ) ).toBeVisible();
	}

	test( 'reloading keeps the document in the side peek', async ( {
		admin,
		page,
	} ) => {
		await visitCollection( admin, page );
		await openRow( page, 'Launch plan' );
		await expect
			.poll( () => onePeek( page ) )
			.toMatch( peekOf( 'side', rows[ 0 ] ) );

		await page.reload();

		await expect( peekToolbar( page ) ).toBeVisible( { timeout: 15_000 } );
		await expect( peekShell( page ) ).not.toHaveClass( /--center/ );
		expect( pagePath( page ) ).toMatch( addressOf( collection.id ) );
		expect( onePeek( page ) ).toMatch( peekOf( 'side', rows[ 0 ] ) );
		// The page's table is behind the peek again, so next works.
		await expect(
			peekToolbar( page ).getByRole( 'button', { name: 'Next' } )
		).toBeEnabled();
	} );

	test( 'Back closes the peek and Forward opens it again', async ( {
		admin,
		page,
	} ) => {
		await visitCollection( admin, page );
		await openRow( page, 'Budget' );
		await expect.poll( () => peekParam( page ) ).toHaveLength( 1 );

		await page.goBack();
		await expect( peekToolbar( page ) ).toHaveCount( 0 );
		expect( peekParam( page ) ).toEqual( [] );
		expect( pagePath( page ) ).toMatch( addressOf( collection.id ) );

		await page.goForward();
		await expect( peekToolbar( page ) ).toBeVisible();
		expect( onePeek( page ) ).toMatch( peekOf( 'side', rows[ 1 ] ) );
	} );

	test( 'a link with a centered peek opens it centered', async ( {
		admin,
		page,
	} ) => {
		await visitCollection( admin, page, `&peek=center:${ rows[ 0 ].id }` );

		await expect( peekToolbar( page ) ).toBeVisible( { timeout: 15_000 } );
		await expect( peekShell( page ) ).toHaveClass( /--center/ );
	} );

	test( 'a pinned peek stays open on another page', async ( {
		admin,
		page,
	} ) => {
		await visitCollection( admin, page );
		await openRow( page, 'Launch plan' );
		await peekToolbar( page )
			.getByRole( 'button', { name: 'Pin' } )
			.click();

		await page
			.locator( '.cortext-sidebar' )
			.getByRole( 'button', { name: OTHER_PAGE_TITLE, exact: true } )
			.click();

		await expect
			.poll( () => pagePath( page ) )
			.toMatch( addressOf( otherPage.id ) );
		await expect( peekToolbar( page ) ).toBeVisible();
		expect( onePeek( page ) ).toMatch( peekOf( 'side', rows[ 0 ] ) );
	} );

	test( 'edits in the peek are saved before Back closes it', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const text = `Saved before Back ${ SUFFIX }`;
		await visitCollection( admin, page );
		await openRow( page, 'Budget' );

		// The page's editor canvas comes first, the peek's second.
		const peekCanvas = page
			.locator( 'iframe[name="editor-canvas"]' )
			.nth( 1 )
			.contentFrame();
		await peekCanvas
			.getByRole( 'document', { name: /^Empty block/ } )
			.click();
		await page.keyboard.type( text );

		await page.goBack();
		await expect( peekToolbar( page ) ).toHaveCount( 0 );

		const saved = await requestUtils.rest( {
			path: `/wp/v2/crtxt_documents/${ rows[ 1 ].id }`,
			params: { context: 'edit' },
		} );
		expect( saved.content.raw ).toContain( text );
	} );
} );
