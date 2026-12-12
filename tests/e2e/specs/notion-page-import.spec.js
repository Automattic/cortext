/**
 * E2E test for importing a Notion page with the pages nested in it. Notion
 * is the fake in `tests/e2e/plugins/cortext-e2e-fake-notion.php`, which
 * answers requests made with the token below.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const FAKE_TOKEN = 'cortext-e2e-fake-notion';

function sidebarNodeByTitle( page, title ) {
	return page
		.locator( '.cortext-sidebar__node', {
			has: page.getByRole( 'button', { name: title, exact: true } ),
		} )
		.first();
}

// Documents under `parentId`, oldest first.
async function childIds( requestUtils, parentId ) {
	const children = await requestUtils.rest( {
		path: '/wp/v2/crtxt_documents',
		params: {
			parent: parentId,
			status: 'private',
			orderby: 'id',
			order: 'asc',
			context: 'edit',
		},
	} );
	return children.map( ( child ) => child.id );
}

test.describe( 'Notion page import', () => {
	const created = [];

	test.afterAll( async ( { requestUtils } ) => {
		// Deepest first, so no page outlives its parent.
		for ( const id of created.reverse() ) {
			try {
				await requestUtils.rest( {
					method: 'DELETE',
					path: `/wp/v2/crtxt_documents/${ id }`,
					params: { force: true },
				} );
			} catch {
				// Best-effort cleanup; the record may already be gone.
			}
		}
	} );

	test( 'brings a page tree across and links between its pages', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		// Start disconnected, whatever an earlier run left behind.
		await requestUtils.rest( {
			method: 'DELETE',
			path: '/cortext/v1/notion/connection',
		} );
		await admin.visitAdminPage(
			'admin.php',
			'page=cortext&p=/settings/import'
		);

		// A token an older release left in the browser is cleared on load.
		await page.evaluate( () =>
			window.localStorage.setItem( 'cortext.notionKey', 'old-token' )
		);
		await page.reload();
		await page
			.getByRole( 'button', { name: 'Connect', exact: true } )
			.click();
		await expect( page.getByLabel( 'Integration secret' ) ).toBeVisible();
		expect(
			await page.evaluate( () =>
				window.localStorage.getItem( 'cortext.notionKey' )
			)
		).toBeNull();

		await page.getByLabel( 'Integration secret' ).fill( FAKE_TOKEN );
		await page.getByRole( 'button', { name: 'Connect to Notion' } ).click();
		await expect(
			page.getByText( 'Connected to E2E workspace' )
		).toBeVisible();

		const picker = page.locator( '.cortext-import-picker' );
		const row = ( title ) =>
			picker
				.locator( '.cortext-import-tree__row' )
				.filter( {
					has: page.getByRole( 'checkbox', {
						name: title,
						exact: true,
					} ),
				} )
				.first();
		const handbook = row( 'E2E handbook' );
		await expect( handbook ).toBeVisible();

		// What's inside a page waits behind it until it's opened.
		await expect( picker.getByText( 'E2E onboarding' ) ).toBeHidden();
		await handbook
			.getByRole( 'button', { name: 'Show what’s inside' } )
			.click();
		await expect( picker.getByText( 'E2E onboarding' ) ).toBeVisible();

		// A collection picked without the one it links to gets a nudge.
		await row( 'E2E engineering' )
			.getByRole( 'button', { name: 'Show what’s inside' } )
			.click();
		await picker.getByRole( 'checkbox', { name: 'E2E tasks' } ).check();
		await expect(
			picker.getByRole( 'button', { name: 'Add “E2E projects”' } )
		).toBeVisible();
		await picker.getByRole( 'checkbox', { name: 'E2E tasks' } ).uncheck();

		// Picking a page imports everything inside it.
		await picker.getByRole( 'checkbox', { name: 'E2E handbook' } ).check();
		await expect( row( 'E2E onboarding' ) ).toContainText( 'Included' );
		await page.getByRole( 'button', { name: 'Import 1' } ).click();
		const imports = page.locator( '.cortext-import-history' );
		// The newest import comes first; the site may list earlier ones.
		await expect(
			imports.getByText( '4 documents imported.' ).first()
		).toBeVisible( { timeout: 30000 } );
		await expect( handbook ).toContainText( 'Imported' );

		await handbook
			.getByRole( 'button', { name: 'Open', exact: true } )
			.click();

		const canvas = page.frameLocator( '[name="editor-canvas"]' );
		await expect(
			canvas.locator( '[data-type="core/post-title"]' )
		).toHaveText( 'E2E handbook' );

		const path = new URL( page.url() ).searchParams.get( 'p' ) ?? '';
		const rootId = Number( path.match( /(\d+)$/ )?.[ 1 ] );
		expect( rootId ).toBeGreaterThan( 0 );
		created.push( rootId );
		const [ onboardingId, engineeringId ] = await childIds(
			requestUtils,
			rootId
		);
		created.push( onboardingId, engineeringId );
		created.push( ...( await childIds( requestUtils, onboardingId ) ) );
		expect( created ).toHaveLength( 4 );

		// The sidebar keeps Notion's order.
		await sidebarNodeByTitle( page, 'E2E handbook' )
			.locator( '.cortext-sidebar__chevron' )
			.first()
			.click();
		const rootNode = sidebarNodeByTitle( page, 'E2E handbook' );
		await expect(
			rootNode.getByRole( 'button', {
				name: /^E2E (onboarding|engineering)$/,
			} )
		).toHaveText( [ 'E2E onboarding', 'E2E engineering' ] );

		// The mention of a page two levels down opens the imported page.
		await canvas
			.locator( 'a.cortext-mention', { hasText: 'E2E checklist' } )
			.click();
		await expect(
			canvas.locator( '[data-type="core/post-title"]' )
		).toHaveText( 'E2E checklist' );
		await expect(
			canvas.getByText( 'Everything is ready.' )
		).toBeVisible();

		// Back on Import, the page shows as imported before.
		await admin.visitAdminPage(
			'admin.php',
			'page=cortext&p=/settings/import'
		);
		await expect( row( 'E2E handbook' ) ).toContainText( 'Imported' );
	} );
} );
