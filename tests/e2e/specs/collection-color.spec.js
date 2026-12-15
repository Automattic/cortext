/**
 * External dependencies
 */
const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const { setColorScheme } = require( '../utils' );

const COVER_PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAGklEQVR42mP8z8BQz0AEYBxVSFUBAAAcZgP9vyv3NwAAAABJRU5ErkJggg==',
	'base64'
);

async function waitForEditorPost( page, postId ) {
	await page.waitForFunction(
		( expectedPostId ) =>
			window.wp?.data?.select( 'core/editor' )?.getCurrentPostId?.() ===
			expectedPostId,
		postId,
		{ timeout: 15_000 }
	);
}

test.describe( 'Collection color', () => {
	test( 'gives a new collection a color and lets you change it', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		let collection;
		let cover;
		try {
			await setColorScheme( requestUtils, 'light' );
			collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `E2E Colored Collection ${ Date.now().toString(
						36
					) }`,
					status: 'private',
					cortext_collection: true,
				},
			} );
			expect(
				collection.meta.cortext_collection_color
			).toBeGreaterThanOrEqual( 0 );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ collection.id }`
			);
			await waitForEditorPost( page, collection.id );

			// The band at the top takes its color.
			const band = page.locator( '.cortext-collection-band' );
			await expect( band ).toHaveCSS( 'height', '4px' );

			const saved = page.waitForResponse(
				( response ) =>
					response
						.url()
						.includes( `crtxt_documents/${ collection.id }` ) &&
					[ 'POST', 'PUT' ].includes( response.request().method() ) &&
					response.ok()
			);
			const other = ( collection.meta.cortext_collection_color + 1 ) % 6;
			const names = [
				'Pink',
				'Amber',
				'Green',
				'Cyan',
				'Blue',
				'Violet',
			];
			await page
				.locator( '.interface-complementary-area' )
				.getByRole( 'option', { name: names[ other ] } )
				.click();
			await expect( band ).toHaveCSS(
				'background-color',
				await page.evaluate( ( index ) => {
					const probe = document.createElement( 'span' );
					probe.style.color = `var(--cortext-collection-${ index })`;
					document.body.appendChild( probe );
					const color = window.getComputedStyle( probe ).color;
					probe.remove();
					return color;
				}, other )
			);
			await page.evaluate( () =>
				window.wp.data.dispatch( 'core/editor' ).savePost()
			);
			await saved;
			const stored = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ collection.id }`,
				params: { context: 'edit' },
			} );
			expect( stored.meta.cortext_collection_color ).toBe( other );

			// A cover takes the band's place.
			cover = await requestUtils.uploadMedia( {
				name: 'collection-cover.png',
				mimeType: 'image/png',
				buffer: COVER_PNG,
			} );
			await page.evaluate(
				( [ id, media ] ) =>
					window.wp.data
						.dispatch( 'core' )
						.editEntityRecord( 'postType', 'crtxt_document', id, {
							featured_media: media,
						} ),
				[ collection.id, cover.id ]
			);
			await expect( band ).toHaveCount( 0 );
		} finally {
			await setColorScheme( requestUtils, 'auto' );
			if ( cover ) {
				await requestUtils.rest( {
					method: 'DELETE',
					path: `/wp/v2/media/${ cover.id }`,
					params: { force: true },
				} );
			}
			if ( collection ) {
				await requestUtils.rest( {
					method: 'DELETE',
					path: `/wp/v2/crtxt_documents/${ collection.id }`,
					params: { force: true },
				} );
			}
		}
	} );
} );
