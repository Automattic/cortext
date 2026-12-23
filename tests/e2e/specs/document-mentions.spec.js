/**
 * E2E coverage for document mentions picked from the `@` menu.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const SUFFIX = Date.now().toString( 36 ).slice( -4 );
const TARGET_TITLE = `Fox${ SUFFIX } notes`;
const EMOJI = '🦊';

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
		// Best-effort cleanup; the record may already be gone.
	}
}

test.describe( 'Document mentions', () => {
	test( 'draws a new mention with its document’s icon from its first frame', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		let target;
		let doc;

		try {
			target = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: TARGET_TITLE,
					status: 'private',
					meta: {
						cortext_document_icon: JSON.stringify( {
							type: 'emoji',
							value: EMOJI,
						} ),
					},
				},
			} );
			doc = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `E2E Document Mentions ${ SUFFIX }`,
					status: 'private',
					content:
						'<!-- wp:paragraph --><p>See</p><!-- /wp:paragraph -->',
				},
			} );

			// Slow down the request that looks up a mention's icon, so a
			// mention that waits for it shows the generic icon meanwhile.
			await page.route(
				( url ) => {
					const decoded = decodeURIComponent( url.toString() );
					return (
						decoded.includes( `crtxt_documents/${ target.id }` ) &&
						decoded.includes( 'cortext_linked_color' )
					);
				},
				async ( route ) => {
					await new Promise( ( resolve ) =>
						setTimeout( resolve, 500 )
					);
					await route.continue();
				}
			);

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ doc.id }`
			);
			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				doc.id,
				{ timeout: 15_000 }
			);

			await editor.canvas.locator( 'p', { hasText: 'See' } ).click();
			await page.keyboard.press( 'End' );
			await page.keyboard.type( ` @Fox${ SUFFIX }` );
			await expect(
				page.getByRole( 'option', {
					name: new RegExp( TARGET_TITLE ),
				} )
			).toBeVisible();

			// Records, right before each paint, whether the mention shows the
			// document's emoji. A ResizeObserver callback runs after layout
			// and every animation frame callback, so it sees the painted
			// state; a dummy element resized each frame keeps it firing.
			const canvasFrame = page.frame( { name: 'editor-canvas' } );
			await canvasFrame.evaluate( ( id ) => {
				const frames = ( window.__mentionFrames = [] );
				const dummy = document.createElement( 'div' );
				dummy.style.cssText =
					'position:fixed;left:-10px;top:0;width:1px;height:1px';
				document.body.appendChild( dummy );
				new window.ResizeObserver( () => {
					const mention = document.querySelector(
						`a.cortext-mention[data-crtxt-mention="${ id }"]`
					);
					if ( mention ) {
						frames.push(
							mention.getAttribute( 'data-crtxt-icon-emoji' )
						);
					}
				} ).observe( dummy );
				let frame = 0;
				const tick = () => {
					frame++;
					dummy.style.width = `${ ( frame % 2 ) + 1 }px`;
					window.requestAnimationFrame( tick );
				};
				tick();
			}, target.id );

			await page.keyboard.press( 'Enter' );
			const mention = editor.canvas.locator(
				`a.cortext-mention[data-crtxt-mention="${ target.id }"]`
			);
			await expect( mention ).toHaveText( TARGET_TITLE );
			await expect( mention ).toHaveAttribute(
				'data-crtxt-icon-emoji',
				EMOJI
			);
			// Longer than the slowed request, so a late icon would be seen.
			await page.waitForTimeout( 800 );

			const frames = await canvasFrame.evaluate(
				() => window.__mentionFrames
			);
			expect( frames.length ).toBeGreaterThan( 0 );
			expect( new Set( frames ) ).toEqual( new Set( [ EMOJI ] ) );
		} finally {
			await deleteIfCreated(
				requestUtils,
				doc && `/wp/v2/crtxt_documents/${ doc.id }`
			);
			await deleteIfCreated(
				requestUtils,
				target && `/wp/v2/crtxt_documents/${ target.id }`
			);
		}
	} );
} );
