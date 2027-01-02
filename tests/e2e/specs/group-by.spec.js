/**
 * E2E coverage for grouping a collection's table from its Group panel:
 * dates gather by month, and the grouping is kept with the view.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

async function deleteIfCreated( requestUtils, id ) {
	if ( ! id ) {
		return;
	}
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

test.describe( 'Group panel', () => {
	test( 'groups a table by month and keeps it', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		let collection;
		const rows = [];
		try {
			collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'E2E Group by month',
					status: 'private',
					cortext_collection: true,
				},
			} );
			const due = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ collection.id }/fields`,
				data: { title: 'Due', type: 'date' },
			} );
			for ( const [ title, date ] of [
				[ 'Late January', '2026-01-28' ],
				[ 'Early February', '2026-02-02' ],
				[ 'Mid February', '2026-02-14' ],
			] ) {
				rows.push(
					await requestUtils.rest( {
						method: 'POST',
						path: '/wp/v2/crtxt_documents',
						data: {
							title,
							status: 'private',
							cortext_trait: collection.id,
							meta: { [ `field-${ due.id }` ]: date },
						},
					} )
				);
			}

			await openCollection( { admin, page }, collection.id );
			const group = editor.canvas.getByRole( 'button', {
				name: /^Group/,
			} );
			await group.click();
			// The panel opens outside the canvas.
			await page
				.getByRole( 'combobox', { name: 'Group by' } )
				.selectOption( { label: 'Due' } );
			await page
				.getByRole( 'combobox', { name: 'One group per' } )
				.selectOption( { label: 'Month' } );

			const headers = editor.canvas.locator( 'tbody tr td[colspan]' );
			await expect( headers ).toHaveText( [
				'Due: January 2026',
				'Due: February 2026',
			] );

			// The grouping was saved with the view.
			await page.waitForTimeout( 1500 );
			await openCollection( { admin, page }, collection.id );
			await expect( headers ).toHaveText( [
				'Due: January 2026',
				'Due: February 2026',
			] );
		} finally {
			for ( const row of rows ) {
				await deleteIfCreated( requestUtils, row.id );
			}
			await deleteIfCreated( requestUtils, collection?.id );
		}
	} );
} );
