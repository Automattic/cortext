/**
 * E2E coverage for the `@` menu's place: it stays on one side of the caret,
 * with its edge by the caret still, while results arrive and the search
 * changes.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const SUFFIX = Date.now().toString( 36 ).slice( -4 );
// A word only these documents have, so the search finds exactly them.
const WORD = `Mq${ SUFFIX }`;

test.describe( 'Mention menu', () => {
	test( 'keeps its edge by the caret still while results arrive and the search changes', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		const created = [];
		let person;

		try {
			// More documents and people than the menu shows at once, so it
			// scrolls.
			person = await requestUtils.createUser( {
				username: WORD.toLowerCase(),
				email: `${ WORD.toLowerCase() }@example.test`,
				password: 'password',
				roles: [ 'editor' ],
			} );
			await requestUtils.rest( {
				method: 'POST',
				path: `/wp/v2/users/${ person.id }`,
				data: { name: `${ WORD } Person` },
			} );
			for ( let i = 1; i <= 10; i++ ) {
				created.push(
					await requestUtils.rest( {
						method: 'POST',
						path: '/wp/v2/crtxt_documents',
						data: {
							title: `${ WORD } note ${ i }`,
							status: 'private',
						},
					} )
				);
			}
			const doc = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `E2E Mention Menu ${ SUFFIX }`,
					status: 'private',
					content:
						'<!-- wp:paragraph --><p>See</p><!-- /wp:paragraph -->',
				},
			} );
			created.push( doc );

			// Documents arrive well after people, so a menu that grows as
			// each group lands would show people alone first.
			await page.route(
				( url ) => {
					const decoded = decodeURIComponent( url.toString() );
					return (
						decoded.includes( '/wp/v2/crtxt_documents' ) &&
						decoded.includes( 'search=' )
					);
				},
				async ( route ) => {
					await new Promise( ( resolve ) =>
						setTimeout( resolve, 1000 )
					);
					await route.continue();
				}
			);
			// No opening slide, so the menu only moves if its place does.
			await page.emulateMedia( { reducedMotion: 'reduce' } );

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
			await page.keyboard.type( ' ' );

			// Records, right before each paint, which side of the caret the
			// menu is on and how far its edge by the caret is from the
			// caret. A ResizeObserver callback runs after layout and every
			// animation frame callback, so it sees the painted state; a dummy
			// element resized each frame keeps it firing.
			await page.evaluate( () => {
				const frames = ( window.__menuFrames = [] );
				const caretTop = ( ownerDocument ) => {
					let offset = 0;
					let view = window;
					let active = ownerDocument.activeElement;
					while ( active?.tagName === 'IFRAME' ) {
						offset += active.getBoundingClientRect().top;
						view = active.contentWindow;
						active = view.document.activeElement;
					}
					const selection = view.getSelection();
					return selection.rangeCount
						? offset +
								selection
									.getRangeAt( 0 )
									.getBoundingClientRect().top
						: null;
				};
				const dummy = document.createElement( 'div' );
				dummy.style.cssText =
					'position:fixed;left:-10px;top:0;width:1px;height:1px';
				document.body.appendChild( dummy );
				new window.ResizeObserver( () => {
					const menu = document.querySelector(
						'.components-autocomplete__popover .components-popover__content'
					);
					const caret = caretTop( dummy.ownerDocument );
					if ( ! menu || caret === null ) {
						return;
					}
					const { top, bottom } = menu.getBoundingClientRect();
					const above = bottom <= caret;
					frames.push( {
						side: above ? 'above' : 'below',
						gap: Math.round( above ? caret - bottom : top - caret ),
					} );
				} ).observe( dummy );
				let frame = 0;
				const tick = () => {
					frame++;
					dummy.style.width = `${ ( frame % 2 ) + 1 }px`;
					window.requestAnimationFrame( tick );
				};
				tick();
			} );

			await page.keyboard.type( '@' );
			await expect(
				page.getByRole( 'option', { name: /^Document:/ } ).first()
			).toBeVisible();

			// Filtering letter by letter, then deleting letters.
			await page.keyboard.type( WORD, { delay: 150 } );
			const notes = page.getByRole( 'option', {
				name: new RegExp( `${ WORD } note` ),
			} );
			await expect( notes.first() ).toBeVisible();
			for ( let i = 0; i < 3; i++ ) {
				await page.keyboard.press( 'Backspace' );
				await page.waitForTimeout( 150 );
			}
			await page.waitForTimeout( 1500 );

			const frames = await page.evaluate( () => window.__menuFrames );
			expect( frames.length ).toBeGreaterThan( 0 );
			expect(
				new Set(
					frames.map( ( { side, gap } ) => `${ side } ${ gap }` )
				)
			).toEqual(
				new Set( [ `${ frames[ 0 ].side } ${ frames[ 0 ].gap }` ] )
			);

			// The list scrolls, and the arrow keys keep the picked option in
			// view: up from the first wraps around to the last one.
			await page.keyboard.type( WORD.slice( -3 ) );
			await expect( notes.first() ).toBeVisible();
			await expect(
				page.getByRole( 'option', { name: /^Person:/ } )
			).toBeVisible();
			const menu = page.locator(
				'.components-autocomplete__popover .components-popover__content'
			);
			expect(
				await menu.evaluate(
					( node ) => node.scrollHeight > node.clientHeight
				)
			).toBe( true );
			await page.keyboard.press( 'ArrowUp' );
			const last = page.getByRole( 'option' ).last();
			await expect( last ).toHaveAttribute( 'aria-selected', 'true' );
			await expect( last ).toBeInViewport();
		} finally {
			for ( const record of created ) {
				await requestUtils
					.rest( {
						method: 'DELETE',
						path: `/wp/v2/crtxt_documents/${ record.id }`,
						params: { force: true },
					} )
					.catch( () => {} );
			}
			if ( person?.id ) {
				await requestUtils
					.rest( {
						method: 'DELETE',
						path: `/wp/v2/users/${ person.id }`,
						params: { force: true, reassign: 1 },
					} )
					.catch( () => {} );
			}
		}
	} );
} );
