/**
 * E2E coverage for dragging blocks in the canvas: a copy of them shows where
 * they will land, and the document only changes on drop.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

function paragraph( text ) {
	return `<!-- wp:paragraph --><p>${ text }</p><!-- /wp:paragraph -->`;
}

const CONTENT = [
	paragraph( 'Stay first' ),
	`<!-- wp:columns --><div class="wp-block-columns"><!-- wp:column --><div class="wp-block-column">${ paragraph(
		'Left A'
	) }${ paragraph(
		'Left B'
	) }</div><!-- /wp:column --></div><!-- /wp:columns -->`,
	paragraph( 'Drag one' ),
	paragraph( 'Drag two' ),
	paragraph( 'Stay last' ),
].join( '\n\n' );

function canvas( page ) {
	return page.frameLocator( 'iframe[name="editor-canvas"]' );
}

function dropCopy( page ) {
	return canvas( page ).locator( '.cortext-drop-ghost' );
}

function block( page, text ) {
	return canvas( page ).locator( '[data-type="core/paragraph"]', {
		hasText: text,
	} );
}

// The document's paragraphs, nested ones inside brackets.
function documentText( page ) {
	return page.evaluate( () => {
		const walk = ( blocks ) =>
			blocks
				.filter(
					( { name, innerBlocks } ) =>
						name === 'core/paragraph' || innerBlocks.length
				)
				.map( ( { attributes, innerBlocks } ) =>
					innerBlocks.length
						? `[${ walk( innerBlocks ) }]`
						: String( attributes.content )
				)
				.join( ', ' );
		return walk( window.wp.data.select( 'core/block-editor' ).getBlocks() );
	} );
}

const BEFORE = 'Stay first, [[Left A, Left B]], Drag one, Drag two, Stay last';

// Moves the held pointer over a block, at `ratio` of its height. A still
// pointer keeps sending dragover in a real browser, and not here.
async function dragOver( page, target, ratio ) {
	const { x, y, height } = await target.boundingBox();
	await page.mouse.move( x + 100, y + height * ratio, { steps: 10 } );
	for ( let i = 0; i < 20; i++ ) {
		await page.waitForTimeout( 50 );
		await page.mouse.move( x + 100, y + height * ratio );
	}
}

async function grabHandle( page, text ) {
	await block( page, text ).click();
	const handle = page.getByRole( 'button', { name: 'Drag', exact: true } );
	const { x, y, width, height } = await handle.boundingBox();
	await page.mouse.move( x + width / 2, y + height / 2 );
	await page.mouse.down();
	// Give the browser a moment to take the press as the start of a drag.
	await page.waitForTimeout( 100 );
}

// Pressed within some 100ms of a drop, sooner than anyone would, the editor uses
// up the undo step without moving the blocks back.
async function undo( page, pageUtils ) {
	await page.waitForTimeout( 300 );
	await pageUtils.pressKeys( 'primary+z' );
}

// Notes, right before each paint, how many times a text shows and how solid. A
// ResizeObserver runs once everything else in the frame has: animation frames
// alone would also see states nobody gets to see.
async function watchFrames( page, text ) {
	await page.evaluate( ( watched ) => {
		const { contentDocument } = document.querySelector(
			'iframe[name="editor-canvas"]'
		);
		const { getComputedStyle } = contentDocument.defaultView;
		const opacityOf = ( element ) => {
			if ( getComputedStyle( element ).visibility === 'hidden' ) {
				return 0;
			}
			let opacity = 1;
			for ( let node = element; node; node = node.parentElement ) {
				const style = getComputedStyle( node );
				opacity *= style.display === 'none' ? 0 : style.opacity;
			}
			return opacity;
		};
		const probe = document.createElement( 'div' );
		probe.style.cssText = 'position:fixed;top:0;height:1px;width:1px';
		document.body.append( probe );
		window.paintedFrames = [];
		new window.ResizeObserver( () => {
			window.paintedFrames.push(
				Array.from( contentDocument.querySelectorAll( 'p' ) )
					.filter( ( { textContent } ) => textContent === watched )
					.map( opacityOf )
					.filter( Boolean )
					.join()
			);
		} ).observe( probe );
		const tick = () => {
			probe.style.width = probe.style.width === '1px' ? '2px' : '1px';
			window.requestAnimationFrame( tick );
		};
		tick();
	}, text );
}

test.describe( 'Dragging blocks in the canvas', () => {
	let doc;

	test.beforeEach( async ( { admin, page, requestUtils } ) => {
		doc = await requestUtils.rest( {
			method: 'POST',
			path: '/wp/v2/crtxt_documents',
			data: { title: 'E2E Drag', status: 'private', content: CONTENT },
		} );
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ doc.id }`
		);
		await expect( block( page, 'Drag one' ) ).toBeVisible();
	} );

	test.afterEach( async ( { requestUtils } ) => {
		await requestUtils.rest( {
			method: 'DELETE',
			path: `/wp/v2/crtxt_documents/${ doc.id }`,
			params: { force: true },
		} );
	} );

	test( 'shows a block where it will land, and one undo takes the move back', async ( {
		page,
		pageUtils,
	} ) => {
		await grabHandle( page, 'Drag one' );
		await dragOver( page, block( page, 'Left B' ), 0.2 );

		const copy = dropCopy( page );
		await expect( copy ).toContainText( 'Drag one' );
		await expect(
			copy.locator( 'xpath=preceding-sibling::*[1]' )
		).toHaveText( 'Left A' );
		// The copy is the only mark, and nothing changed yet.
		await expect(
			page.locator(
				'.block-editor-block-list__insertion-point-indicator'
			)
		).toBeHidden();
		expect( await documentText( page ) ).toBe( BEFORE );

		await page.mouse.up();
		await expect
			.poll( () => documentText( page ) )
			.toBe(
				'Stay first, [[Left A, Drag one, Left B]], Drag two, Stay last'
			);
		await expect( copy ).toHaveCount( 0 );

		await undo( page, pageUtils );
		await expect.poll( () => documentText( page ) ).toBe( BEFORE );
	} );

	test( 'shows the block solid and only once in every frame, from grabbing it to dropping it', async ( {
		page,
	} ) => {
		await page.emulateMedia( { reducedMotion: 'no-preference' } );
		await watchFrames( page, 'Drag one' );
		await grabHandle( page, 'Drag one' );
		await dragOver( page, block( page, 'Stay first' ), 0.8 );
		await expect( dropCopy( page ) ).toBeVisible();
		await dragOver( page, block( page, 'Left B' ), 0.2 );
		await page.mouse.up();
		await expect.poll( () => documentText( page ) ).not.toBe( BEFORE );
		await page.waitForTimeout( 300 );

		const frames = await page.evaluate( () => window.paintedFrames );
		expect( frames.length ).toBeGreaterThan( 30 );
		expect( frames.filter( ( frame ) => frame !== '1' ) ).toEqual( [] );
	} );

	test( 'keeps the copy still over an empty last line, which the drop replaces', async ( {
		page,
	} ) => {
		await page.evaluate( () =>
			window.wp.data
				.dispatch( 'core/block-editor' )
				.insertBlock(
					window.wp.blocks.createBlock( 'core/paragraph' ),
					undefined,
					'',
					false
				)
		);
		await grabHandle( page, 'Drag one' );
		const line = canvas( page )
			.locator( '[data-type="core/paragraph"]' )
			.last();
		const { x, y, height } = await line.boundingBox();
		await dragOver( page, line, 0.5 );

		await expect( dropCopy( page ) ).toBeVisible();
		await dropCopy( page ).evaluate( ( copy ) => {
			copy.ownerDocument.defaultView.copyRemovals = 0;
			new copy.ownerDocument.defaultView.MutationObserver(
				( records ) => {
					copy.ownerDocument.defaultView.copyRemovals +=
						records.filter( ( { removedNodes } ) =>
							Array.from( removedNodes ).includes( copy )
						).length;
				}
			).observe( copy.parentNode, { childList: true } );
		} );
		for ( let i = 0; i < 24; i++ ) {
			await page.waitForTimeout( 50 );
			await page.mouse.move( x + 100, y + height / 2 );
		}
		expect(
			await dropCopy( page ).evaluate(
				( copy ) => copy.ownerDocument.defaultView.copyRemovals
			)
		).toBe( 0 );

		await page.keyboard.press( 'Escape' );
		await page.mouse.up();
	} );

	test( 'puts everything back when the drag is cancelled', async ( {
		page,
	} ) => {
		await grabHandle( page, 'Drag one' );
		await dragOver( page, block( page, 'Stay first' ), 0.8 );
		await expect( dropCopy( page ) ).toBeVisible();

		await page.keyboard.press( 'Escape' );
		await page.mouse.up();

		await expect( dropCopy( page ) ).toHaveCount( 0 );
		await expect( block( page, 'Drag one' ) ).toBeVisible();
		// The editor handles the last dragover up to 200ms late, which used to
		// bring the line back.
		await page.waitForTimeout( 400 );
		await expect(
			page.locator(
				'.block-editor-block-list__insertion-point-indicator'
			)
		).toHaveCount( 0 );
		expect( await documentText( page ) ).toBe( BEFORE );
	} );

	test( 'makes room beside a block for a row, and stays open over that side', async ( {
		page,
		pageUtils,
	} ) => {
		await page.emulateMedia( { reducedMotion: 'no-preference' } );
		await watchFrames( page, 'Drag one' );
		await grabHandle( page, 'Drag one' );
		const { x, y, width, height } = await block(
			page,
			'Stay first'
		).boundingBox();
		const hoverAt = async ( left ) => {
			for ( let i = 0; i < 20; i++ ) {
				await page.mouse.move( left + ( i % 2 ), y + height / 2 );
				await page.waitForTimeout( 50 );
			}
		};
		await hoverAt( x + 2 );

		const beside = canvas( page ).locator( '.cortext-drop-ghost-beside' );
		await expect( beside.locator( '> p' ) ).toHaveText( [
			'Drag one',
			'Stay first',
		] );
		await expect(
			page.locator(
				'.block-editor-block-list__insertion-point-indicator'
			)
		).toBeHidden();
		// Further in than the edge the editor takes for a side.
		await hoverAt( x + width / 3 );
		await expect( beside ).toBeVisible();
		expect( await documentText( page ) ).toBe( BEFORE );

		const places = () =>
			canvas( page )
				.locator( 'p', { hasText: /^(Drag one|Stay first)$/ } )
				.filter( { visible: true } )
				.evaluateAll( ( items ) =>
					items.map( ( item ) => {
						const box = item.getBoundingClientRect();
						return [ box.left, box.width ].map( Math.round );
					} )
				);
		const shown = await places();
		await page.mouse.up();
		await expect
			.poll( () => documentText( page ) )
			.toBe(
				'[Drag one, Stay first], [[Left A, Left B]], Drag two, Stay last'
			);
		await expect( beside ).toHaveCount( 0 );
		await expect.poll( places ).toEqual( shown );
		const frames = await page.evaluate( () => window.paintedFrames );
		expect( frames.filter( ( frame ) => frame !== '1' ) ).toEqual( [] );

		await undo( page, pageUtils );
		await expect.poll( () => documentText( page ) ).toBe( BEFORE );
	} );

	test( 'closes the room beside a block when the drag is cancelled', async ( {
		page,
	} ) => {
		await grabHandle( page, 'Drag one' );
		const { x, y, height } = await block(
			page,
			'Stay first'
		).boundingBox();
		for ( let i = 0; i < 20; i++ ) {
			await page.mouse.move( x + 2 + ( i % 2 ), y + height / 2 );
			await page.waitForTimeout( 50 );
		}
		const beside = canvas( page ).locator( '.cortext-drop-ghost-beside' );
		await expect( beside ).toBeVisible();

		await page.keyboard.press( 'Escape' );
		await page.mouse.up();
		await expect( beside ).toHaveCount( 0 );
		await expect( block( page, 'Stay first' ) ).toBeVisible();
		await expect( block( page, 'Drag one' ) ).toBeVisible();
		expect( await documentText( page ) ).toBe( BEFORE );
	} );

	test( 'shows a wide block as wide as it is', async ( { page } ) => {
		// With room for a wide block to stand out from the text.
		await page.setViewportSize( { width: 1600, height: 900 } );
		await page.evaluate( () => {
			const { createBlock } = window.wp.blocks;
			window.wp.data
				.dispatch( 'core/block-editor' )
				.insertBlock(
					createBlock( 'core/group', { align: 'wide' }, [
						createBlock( 'core/paragraph', { content: 'Wide' } ),
					] ),
					undefined,
					'',
					true
				);
		} );
		const wide = canvas( page ).locator( '[data-type="core/group"]' );
		const { width } = await wide.boundingBox();
		expect( width ).toBeGreaterThan(
			( await block( page, 'Stay last' ).boundingBox() ).width + 100
		);
		const handle = page.getByRole( 'button', {
			name: 'Drag',
			exact: true,
		} );
		const box = await handle.boundingBox();
		await page.mouse.move( box.x + box.width / 2, box.y + box.height / 2 );
		await page.mouse.down();
		await page.waitForTimeout( 100 );
		await dragOver( page, block( page, 'Stay first' ), 0.8 );

		expect( ( await dropCopy( page ).boundingBox() ).width ).toBe( width );
		expect(
			(
				await dropCopy( page )
					.locator( '.wp-block-group' )
					.boundingBox()
			).width
		).toBe( width );

		await page.keyboard.press( 'Escape' );
		await page.mouse.up();
	} );

	test( 'shows several blocks grabbed in the canvas together', async ( {
		page,
	} ) => {
		await page.evaluate( () => {
			const { getBlocks } = window.wp.data.select( 'core/block-editor' );
			const ids = getBlocks()
				.filter( ( { attributes } ) =>
					String( attributes.content ?? '' ).startsWith( 'Drag' )
				)
				.map( ( { clientId } ) => clientId );
			window.wp.data
				.dispatch( 'core/block-editor' )
				.multiSelect( ids[ 0 ], ids[ 1 ] );
		} );
		await block( page, 'Drag one' ).hover();
		await page.mouse.down();
		await page.waitForTimeout( 100 );
		await dragOver( page, block( page, 'Stay first' ), 0.8 );

		await expect( dropCopy( page ) ).toContainText( 'Drag one' );
		await expect( dropCopy( page ) ).toContainText( 'Drag two' );

		await page.mouse.up();
		await expect
			.poll( () => documentText( page ) )
			.toBe(
				'Stay first, Drag one, Drag two, [[Left A, Left B]], Stay last'
			);
	} );

	test( 'lands a block dropped on the title right under it, in one undo step', async ( {
		page,
		pageUtils,
	} ) => {
		await grabHandle( page, 'Drag one' );
		await dragOver(
			page,
			canvas( page ).locator( '[data-type="core/post-title"]' ),
			0.2
		);
		await expect(
			dropCopy( page ).locator( 'xpath=following-sibling::*[1]' )
		).toHaveText( 'Stay first' );

		await page.mouse.up();
		await expect
			.poll( () => documentText( page ) )
			.toBe(
				'Drag one, Stay first, [[Left A, Left B]], Drag two, Stay last'
			);

		await undo( page, pageUtils );
		await expect.poll( () => documentText( page ) ).toBe( BEFORE );
	} );
} );
