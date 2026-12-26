/**
 * The details panel's saved state, across screen sizes: opening a document on
 * a phone doesn't close the panel on the same user's desktop.
 */
const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const REST = '/wp/v2/crtxt_documents';
const DESKTOP = { width: 1280, height: 800 };
// Below the 782 px breakpoint, with room for the whole top bar.
const PHONE = { width: 600, height: 844 };

test.describe( 'Details panel across screen sizes', () => {
	let documentId;

	test.beforeEach( async ( { requestUtils } ) => {
		await requestUtils.resetPreferences();
		const created = await requestUtils.rest( {
			method: 'POST',
			path: REST,
			data: { title: 'Packing list', status: 'private' },
		} );
		documentId = created.id;
	} );

	test.afterEach( async ( { requestUtils } ) => {
		await requestUtils.resetPreferences();
		await requestUtils.rest( {
			method: 'DELETE',
			path: `${ REST }/${ documentId }`,
			params: { force: true },
		} );
	} );

	const visit = async ( { admin, page }, viewport ) => {
		await page.setViewportSize( viewport );
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ documentId }`
		);
		await expect(
			page
				.frameLocator( 'iframe[name="editor-canvas"]' )
				.getByText( 'Packing list' )
		).toBeVisible( { timeout: 15_000 } );
	};
	const toggle = ( page ) =>
		page.locator( '.cortext-document-actions__settings' );
	const savedPreferences = ( page ) =>
		page.waitForResponse(
			( response ) =>
				response.request().method() !== 'GET' &&
				/users(\/|%2F)me/.test( response.url() ) &&
				( response.request().postData() ?? '' ).includes(
					'isComplementaryAreaVisible'
				),
			{ timeout: 30_000 }
		);

	test( 'stays open on the desktop after a visit from a phone', async ( {
		admin,
		page,
	} ) => {
		const saved = savedPreferences( page );
		await visit( { admin, page }, DESKTOP );
		await expect( toggle( page ) ).toHaveAttribute(
			'aria-pressed',
			'true'
		);
		await saved;

		await visit( { admin, page }, PHONE );
		await expect( toggle( page ) ).toHaveAttribute(
			'aria-pressed',
			'false'
		);
		// Preferences save a moment after they change.
		// eslint-disable-next-line playwright/no-wait-for-timeout
		await page.waitForTimeout( 3000 );

		await visit( { admin, page }, DESKTOP );
		await expect( toggle( page ) ).toHaveAttribute(
			'aria-pressed',
			'true'
		);
	} );

	test( 'follows its own state on each size as the window changes', async ( {
		admin,
		page,
	} ) => {
		const panel = page.locator( '.cortext-document-inspector' ).first();
		const expectOpen = async ( isOpen ) => {
			await expect( toggle( page ) ).toHaveAttribute(
				'aria-pressed',
				String( isOpen )
			);
			await expect( panel ).toBeVisible( { visible: isOpen } );
		};

		await visit( { admin, page }, PHONE );
		await expectOpen( false );
		await page.setViewportSize( DESKTOP );
		await expectOpen( true );

		// Closed on the desktop, opened on the phone.
		await toggle( page ).click();
		await page.setViewportSize( PHONE );
		await toggle( page ).click();
		await expectOpen( true );

		await page.setViewportSize( DESKTOP );
		await expectOpen( false );
		await page.setViewportSize( PHONE );
		await expectOpen( false );
		await page.setViewportSize( DESKTOP );
		await expectOpen( false );
	} );

	test( 'opens and closes History on a phone', async ( { admin, page } ) => {
		await visit( { admin, page }, PHONE );
		const history = page
			.locator( '.cortext-document-actions' )
			.getByRole( 'button', { name: 'History', exact: true } );

		await history.click();
		await expect(
			page.locator( '.cortext-revision-history' )
		).toBeVisible();
		await page.getByRole( 'button', { name: 'Exit', exact: true } ).click();
		await expect(
			page.locator( '.cortext-revision-history' )
		).toBeHidden();
	} );
} );
