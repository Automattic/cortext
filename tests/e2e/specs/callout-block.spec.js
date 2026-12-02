/**
 * E2E coverage for the callout block: inserting and styling it in the editor,
 * and rendering it on the public page.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const { clearWordPressAuthCookies } = require( '../utils' );

const CALLOUT_BLOCK = 'cortext/callout';

async function deleteIfCreated( requestUtils, path ) {
	if ( ! path ) {
		return;
	}
	try {
		await requestUtils.rest( {
			method: 'DELETE',
			path,
			params: { force: true },
		} );
	} catch {
		// Best-effort cleanup.
	}
}

async function waitForEditorPost( page, postId ) {
	await page.waitForFunction(
		( expectedPostId ) =>
			window.wp?.data?.select( 'core/editor' )?.getCurrentPostId?.() ===
			expectedPostId,
		postId,
		{ timeout: 15_000 }
	);
}

function calloutBlocks( page ) {
	return page.evaluate(
		( name ) =>
			window.wp.data
				.select( 'core/block-editor' )
				.getBlocks()
				.filter( ( block ) => block.name === name )
				.map( ( block ) => ( {
					attributes: block.attributes,
					inner: block.innerBlocks.map( ( inner ) => inner.name ),
				} ) ),
		CALLOUT_BLOCK
	);
}

test.describe( 'Callout block', () => {
	test( 'inserts from the slash menu and takes a color from the toolbar', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		let createdPage;
		try {
			createdPage = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'E2E Callout Page',
					status: 'private',
					content:
						'<!-- wp:paragraph --><p>Before the callout</p><!-- /wp:paragraph -->',
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ createdPage.id }`
			);
			await waitForEditorPost( page, createdPage.id );

			await editor.canvas.getByText( 'Before the callout' ).click();
			await page.keyboard.press( 'End' );
			await page.keyboard.press( 'Enter' );
			await page.keyboard.type( '/callout' );
			await expect(
				page.getByRole( 'option', { name: 'Callout' } ).first()
			).toBeVisible();
			await page.keyboard.press( 'Enter' );
			await page.keyboard.type( 'Inside the callout' );

			await expect(
				editor.canvas.locator( '.wp-block-cortext-callout' )
			).toContainText( 'Inside the callout' );
			await expect(
				editor.canvas.locator( '.wp-block-cortext-callout' )
			).toHaveClass( /has-gray-tint-background-color/ );

			await editor.selectBlocks(
				editor.canvas.locator( '.wp-block-cortext-callout' )
			);
			await editor.showBlockToolbar();
			await page
				.getByRole( 'toolbar', { name: 'Block tools' } )
				.getByRole( 'button', { name: 'Color', exact: true } )
				.click();
			await page
				.getByRole( 'menuitemradio', { name: 'Blue background' } )
				.click();

			await expect(
				editor.canvas.locator( '.wp-block-cortext-callout' )
			).toHaveClass( /has-blue-tint-background-color/ );

			const [ callout ] = await calloutBlocks( page );
			expect( callout.attributes ).toMatchObject( {
				backgroundColor: 'blue-tint',
				icon: { type: 'emoji', value: '💡' },
			} );
			expect( callout.inner ).toEqual( [ 'core/paragraph' ] );
		} finally {
			await deleteIfCreated(
				requestUtils,
				createdPage && `/wp/v2/crtxt_documents/${ createdPage.id }`
			);
		}
	} );

	test( 'turns blocks into a callout without nesting containers, and ungroups back', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		let createdPage;
		try {
			createdPage = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'E2E Callout Transforms',
					status: 'private',
					content: [
						'<!-- wp:quote --><blockquote class="wp-block-quote"><!-- wp:paragraph --><p>Quoted</p><!-- /wp:paragraph --><cite>Someone</cite></blockquote><!-- /wp:quote -->',
						'<!-- wp:cortext/callout {"backgroundColor":"gray-tint"} --><!-- wp:paragraph --><p>Already a callout</p><!-- /wp:paragraph --><!-- /wp:cortext/callout -->',
					].join( '' ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ createdPage.id }`
			);
			await waitForEditorPost( page, createdPage.id );

			await expect(
				editor.canvas.locator( '.wp-block-cortext-callout' )
			).toBeVisible();

			// A callout can't be wrapped in another callout; its presets stay.
			const calloutTargets = await page.evaluate( () => {
				const { getBlocks } =
					window.wp.data.select( 'core/block-editor' );
				const callout = getBlocks().find(
					( block ) => block.name === 'cortext/callout'
				);
				return window.wp.blocks
					.getPossibleBlockTransformations( [ callout ] )
					.map( ( blockType ) => blockType.name );
			} );
			expect( calloutTargets ).not.toContain( CALLOUT_BLOCK );

			// A quote hands over its paragraphs and citation.
			await editor.selectBlocks(
				editor.canvas.locator( '.wp-block-quote' )
			);
			await editor.transformBlockTo( CALLOUT_BLOCK );
			const [ fromQuote ] = await calloutBlocks( page );
			expect( fromQuote.inner ).toEqual( [
				'core/paragraph',
				'core/paragraph',
			] );

			// Ungroup leaves the content and removes the box.
			await editor.selectBlocks(
				editor.canvas.locator( '.wp-block-cortext-callout' ).first()
			);
			await editor.showBlockToolbar();
			await page
				.getByRole( 'toolbar', { name: 'Block tools' } )
				.getByRole( 'button', { name: 'Options' } )
				.click();
			await page.getByRole( 'menuitem', { name: 'Ungroup' } ).click();

			const names = await page.evaluate( () =>
				window.wp.data
					.select( 'core/block-editor' )
					.getBlocks()
					.map( ( block ) => block.name )
			);
			expect(
				names.filter( ( name ) => name === CALLOUT_BLOCK )
			).toHaveLength( 1 );
			expect( names ).not.toContain( 'core/quote' );
		} finally {
			await deleteIfCreated(
				requestUtils,
				createdPage && `/wp/v2/crtxt_documents/${ createdPage.id }`
			);
		}
	} );

	test( 'renders the box, icon and inner blocks on the public page', async ( {
		page,
		requestUtils,
	} ) => {
		let createdPage;
		try {
			createdPage = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `Public callout ${ Date.now()
						.toString( 36 )
						.slice( -4 ) }`,
					status: 'publish',
					content: [
						'<!-- wp:cortext/callout {"icon":{"type":"wp","name":"info"},"backgroundColor":"green-tint"} -->',
						'<!-- wp:list --><ul class="wp-block-list"><!-- wp:list-item --><li>First</li><!-- /wp:list-item --><!-- wp:list-item --><li>Second</li><!-- /wp:list-item --></ul><!-- /wp:list -->',
						'<!-- /wp:cortext/callout -->',
					].join( '\n' ),
				},
			} );

			await clearWordPressAuthCookies( page.context() );
			await page.goto( `/cortext/${ createdPage.slug }/` );

			const callout = page.locator( '.wp-block-cortext-callout' );
			await expect( callout ).toHaveClass(
				/has-green-tint-background-color/
			);
			await expect(
				callout.locator( '.wp-block-cortext-callout__icon svg' )
			).toBeVisible();
			await expect(
				callout.locator( '.wp-block-cortext-callout__content li' )
			).toHaveText( [ 'First', 'Second' ] );

			const background = await callout.evaluate(
				( el ) => window.getComputedStyle( el ).backgroundColor
			);
			expect( background ).not.toBe( 'rgba(0, 0, 0, 0)' );
		} finally {
			await deleteIfCreated(
				requestUtils,
				createdPage && `/wp/v2/crtxt_documents/${ createdPage.id }`
			);
		}
	} );
} );
