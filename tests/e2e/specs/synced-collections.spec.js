/**
 * E2E test for synced collections of GitHub issues. GitHub is the fake in
 * `tests/e2e/plugins/cortext-e2e-fake-github.php`, which answers requests
 * made with the token below.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const FAKE_TOKEN = 'cortext-e2e-fake-github';

test.describe( 'Synced collections', () => {
	const created = [];

	test.beforeAll( async ( { requestUtils } ) => {
		await requestUtils.rest( {
			method: 'PUT',
			path: '/cortext/v1/experiments',
			data: { enabled: { 'synced-collections': true } },
		} );
		await requestUtils.rest( {
			method: 'DELETE',
			path: '/cortext/v1/github/connection',
		} );
	} );

	test.afterAll( async ( { requestUtils } ) => {
		// The rows first, since deleting the collection leaves them.
		for ( const collectionId of [ ...created ] ) {
			const { rows = [] } = await requestUtils.rest( {
				path: `/cortext/v1/rows?trait=${ collectionId }&per_page=100`,
			} );
			created.unshift( ...rows.map( ( row ) => row.id ) );
		}
		for ( const id of created ) {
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
		await requestUtils.rest( {
			method: 'DELETE',
			path: '/cortext/v1/github/connection',
		} );
		await requestUtils.rest( {
			method: 'PUT',
			path: '/cortext/v1/experiments',
			data: { enabled: { 'synced-collections': false } },
		} );
	} );

	test( 'syncs GitHub issues into a collection whose rows come from GitHub', async ( {
		admin,
		page,
	} ) => {
		await admin.visitAdminPage( 'admin.php', 'page=cortext' );

		// The create menu shows on hovering the Documents section.
		const sidebar = page.locator( '.cortext-sidebar' );
		await sidebar.locator( '.cortext-sidebar__section--pages' ).hover();
		await sidebar
			.getByRole( 'button', { name: 'New document or collection' } )
			.click();
		await page
			.getByRole( 'menuitem', { name: 'Synced collection…' } )
			.click();
		// GitHub is the only source so far, so the dialog opens on it.
		const dialog = page.getByRole( 'dialog' );

		await dialog.getByLabel( 'GitHub token' ).fill( FAKE_TOKEN );
		await dialog.getByRole( 'button', { name: 'Connect GitHub' } ).click();
		await expect(
			dialog.getByText( 'Connected to GitHub as e2e-octocat.' )
		).toBeVisible();
		await dialog
			.getByLabel( 'Repository' )
			.fill( 'https://github.com/acme/widgets' );
		await dialog.getByRole( 'button', { name: 'Create' } ).click();

		await expect( page ).toHaveURL( /p=%2Facme-widgets/ );
		created.push(
			Number(
				/-(\d+)$/.exec(
					new URL( page.url() ).searchParams.get( 'p' )
				)[ 1 ]
			)
		);

		// The first sync runs on open.
		const canvas = page
			.frameLocator( 'iframe[name="editor-canvas"]' )
			.first();
		const table = canvas.locator( '.dataviews-view-table' );
		await expect(
			table.getByText( 'Flamingos wobble on the board view' )
		).toBeVisible();
		await expect( table.getByText( 'Merged' ) ).toBeVisible();
		await expect(
			canvas.getByRole( 'link', { name: /GitHub: acme\/widgets/ } )
		).toBeVisible();
		// Rows come from GitHub, so there's no way to add one here.
		await expect(
			canvas.getByRole( 'button', { name: 'New', exact: true } )
		).toHaveCount( 0 );

		// Opening a row shows its body and comments, which stay read-only.
		await table.getByText( 'Flamingos wobble on the board view' ).hover();
		await canvas.locator( '.cortext-title-cell__open' ).first().click();
		const peek = page
			.frameLocator( 'iframe[name="editor-canvas"]' )
			.nth( 1 );
		await expect(
			peek.getByText( 'Seen it with a pelican too.' )
		).toBeVisible();
		await expect(
			peek.locator( 'p', { hasText: 'Cards wobble when dragged.' } )
		).toHaveAttribute( 'inert', /.*/ );
	} );
} );
