/**
 * E2E test for importing a Notion export file: upload it and its main page
 * imports. The fixture is a small HTML export of a page with a nested page
 * and a collection of two rows, one of them with a body.
 */

const path = require( 'path' );
const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const EXPORT_FILE = path.join(
	__dirname,
	'..',
	'fixtures',
	'notion-export.zip'
);

// Documents with a title, newest first.
async function documentsTitled( requestUtils, title ) {
	const documents = await requestUtils.rest( {
		path: '/wp/v2/crtxt_documents',
		params: {
			search: title,
			status: 'private',
			orderby: 'id',
			order: 'desc',
			context: 'edit',
		},
	} );
	return documents.filter( ( document ) => document.title.raw === title );
}

test.describe( 'Notion export import', () => {
	const created = [];

	test.afterAll( async ( { requestUtils } ) => {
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

	test( 'uploads an export and imports its main page right away', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		await admin.visitAdminPage(
			'admin.php',
			'page=cortext&p=/settings/import'
		);
		// The export has one main page, so it imports without picking.
		await page.locator( 'input[type="file"]' ).setInputFiles( EXPORT_FILE );

		const history = page.locator( '.cortext-import-history' );
		await expect(
			history.getByText( 'documents imported.', { exact: false } )
		).toBeVisible( { timeout: 30000 } );

		const [ root ] = await documentsTitled( requestUtils, 'E2E export' );
		const [ chapter ] = await documentsTitled(
			requestUtils,
			'E2E chapter'
		);
		const [ books ] = await documentsTitled( requestUtils, 'E2E books' );
		const [ dune ] = await documentsTitled( requestUtils, 'Dune' );
		const [ emma ] = await documentsTitled( requestUtils, 'Emma' );
		created.push(
			...[ root, chapter, books, dune, emma ]
				.filter( Boolean )
				.map( ( document ) => document.id )
		);

		expect( chapter.parent ).toBe( root.id );
		expect( books.parent ).toBe( root.id );
		expect( root.content.raw ).toContain(
			'Exported from <strong>Notion</strong>.'
		);
		expect( dune.content.raw ).toContain( 'Spice.' );
		expect( emma ).toBeTruthy();
	} );
} );
