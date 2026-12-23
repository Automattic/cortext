const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const COVER_PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAGklEQVR42mP8z8BQz0AEYBxVSFUBAAAcZgP9vyv3NwAAAABJRU5ErkJggg==',
	'base64'
);

const WIDE_COVER_PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAECAYAAACzzX7wAAAAWklEQVR4nBXKoRVEIQwAwSsnRaSISCQiAolEIiltu9p7f/T8qJARMkNWyA45ITfkhT8qZaTMlJWyU07KTXn5hZJRMktWyS45Jbfk1RdaRstsWS275bTcltf+AePRTyH0zsGVAAAAAElFTkSuQmCC',
	'base64'
);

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
		// Best-effort cleanup; failures here should not mask the test result.
	}
}

async function deleteCollectionFields( requestUtils, collectionId ) {
	if ( ! collectionId ) {
		return;
	}
	let collection;
	try {
		collection = await requestUtils.rest( {
			path: `/wp/v2/crtxt_documents/${ collectionId }`,
			params: { context: 'edit' },
		} );
	} catch {
		return;
	}
	for ( const fieldId of collection.meta?.cortext_fields ?? [] ) {
		await deleteIfCreated(
			requestUtils,
			`/wp/v2/crtxt_fields/${ fieldId }`
		);
	}
}

async function uploadCoverMedia( requestUtils, name, buffer = COVER_PNG ) {
	return requestUtils.uploadMedia( {
		name,
		mimeType: 'image/png',
		buffer,
	} );
}

async function expectColumnRevealed(
	columnHeader,
	{ requireScroll = false } = {}
) {
	await expect
		.poll( () =>
			columnHeader.evaluate( ( element, mustScroll ) => {
				const scroller =
					element.closest( '.dataviews-layout__container' ) ??
					element.closest( '.dataviews-wrapper' );
				if ( ! scroller ) {
					return false;
				}
				const rect = element.getBoundingClientRect();
				const ownerWindow = element.ownerDocument.defaultView;
				const scrollerRect = scroller.getBoundingClientRect();
				const maxScroll = scroller.scrollWidth - scroller.clientWidth;
				const isRtl =
					ownerWindow.getComputedStyle( scroller ).direction ===
					'rtl';
				const target = isRtl ? -maxScroll : maxScroll;

				return (
					( ! mustScroll || maxScroll > 0 ) &&
					( maxScroll <= 0 ||
						Math.abs( scroller.scrollLeft - target ) <= 2 ) &&
					rect.left >= scrollerRect.left - 1 &&
					rect.right <= scrollerRect.right + 1
				);
			}, requireScroll )
		)
		.toBe( true );
}

function dataViewScroller( canvas ) {
	return canvas
		.locator( '.cortext-data-view .dataviews-layout__container' )
		.first();
}

const TABLE_DATA_HEADER_SELECTOR =
	'thead > tr > th:not(.dataviews-view-table__checkbox-column):not(.dataviews-view-table__actions-column)';
const TABLE_DATA_CELL_SELECTOR =
	'td:not(.dataviews-view-table__checkbox-column):not(.dataviews-view-table__actions-column)';
const TABLE_FOOTER_DATA_CELL_SELECTOR =
	'td:not(.cortext-table-calculations__selection-spacer)';

function tableDataHeaders( table ) {
	return table.locator( TABLE_DATA_HEADER_SELECTOR );
}

function tableDataCells( row ) {
	return row.locator( TABLE_DATA_CELL_SELECTOR );
}

function tableFooterDataCells( footer ) {
	return footer.locator( TABLE_FOOTER_DATA_CELL_SELECTOR );
}

function dataViewTableRow( canvas, title ) {
	return canvas.locator( '.dataviews-view-table tbody tr' ).filter( {
		hasText: title,
	} );
}

function rectanglesOverlap( first, second ) {
	return (
		first.x < second.x + second.width &&
		first.x + first.width > second.x &&
		first.y < second.y + second.height &&
		first.y + first.height > second.y
	);
}

async function toolbarMenuGeometry( parentToolbar, openMenu ) {
	// Floating UI may adjust the portal after it mounts. Wait until its box is
	// unchanged for two frames before comparing positions.
	await openMenu.evaluate(
		( menu ) =>
			new Promise( ( resolve ) => {
				let previousBox;
				let sampledFrames = 0;
				const sample = () => {
					const rect = menu.getBoundingClientRect();
					const box = [ rect.x, rect.y, rect.width, rect.height ]
						.map( ( value ) => value.toFixed( 2 ) )
						.join( ':' );
					sampledFrames += 1;
					if ( box === previousBox || sampledFrames === 10 ) {
						resolve();
						return;
					}
					previousBox = box;
					menu.ownerDocument.defaultView.requestAnimationFrame(
						sample
					);
				};
				menu.ownerDocument.defaultView.requestAnimationFrame( sample );
			} )
	);

	const [ toolbarBox, menuBox ] = await Promise.all( [
		parentToolbar.boundingBox(),
		openMenu.boundingBox(),
	] );
	expect( toolbarBox ).toBeTruthy();
	expect( menuBox ).toBeTruthy();

	return {
		menuBox,
		overlaps: rectanglesOverlap( toolbarBox, menuBox ),
		toolbarBox,
	};
}

async function startSidePeekShellStabilityLog( page ) {
	await page.evaluate( () => {
		window.__cortextSidePeekShellEvents = [];
		window.__cortextSidePeekShellCleanup?.();

		const shell = document.querySelector(
			'.cortext-row-detail-sidebar-shell'
		);
		const logEvent = ( eventName ) => {
			window.__cortextSidePeekShellEvents.push( eventName );
		};

		if ( ! shell ) {
			logEvent( 'missing' );
			return;
		}

		const onAnimationStart = ( event ) => {
			if (
				event.target === shell &&
				[
					'cortext-row-detail-sidebar-open',
					'cortext-row-detail-sidebar-close',
				].includes( event.animationName )
			) {
				logEvent( event.animationName );
			}
		};
		const observer = new window.MutationObserver( ( records ) => {
			for ( const record of records ) {
				if (
					record.type === 'attributes' &&
					shell.classList.contains(
						'cortext-row-detail-sidebar-shell--closing'
					) &&
					! window.__cortextSidePeekShellEvents.includes(
						'closing-class'
					)
				) {
					logEvent( 'closing-class' );
				}
				for ( const node of record.removedNodes ) {
					if ( node === shell || node.contains?.( shell ) ) {
						logEvent( 'removed' );
					}
				}
			}
		} );

		shell.addEventListener( 'animationstart', onAnimationStart );
		observer.observe( shell, {
			attributes: true,
			attributeFilter: [ 'class' ],
		} );
		observer.observe( document.body, {
			childList: true,
			subtree: true,
		} );

		window.__cortextSidePeekShellCleanup = () => {
			shell.removeEventListener( 'animationstart', onAnimationStart );
			observer.disconnect();
		};
	} );
}

async function expectSidePeekShellStayedOpen( page ) {
	await page.waitForTimeout( 450 );
	expect(
		await page.evaluate( () => window.__cortextSidePeekShellEvents ?? [] )
	).toEqual( [] );
}

async function selectParentDataViewBlock( page ) {
	await page.evaluate( () => {
		const dataViewBlock = window.wp.data
			.select( 'core/block-editor' )
			.getBlocks()
			.find( ( block ) => block.name === 'cortext/data-view' );
		if ( ! dataViewBlock ) {
			throw new Error( "Couldn't find the DataView block." );
		}
		window.wp.data
			.dispatch( 'core/block-editor' )
			.selectBlock( dataViewBlock.clientId );
	} );
}

async function getParentDataViewAttributes( page ) {
	return page.evaluate( () => {
		const dataViewBlock = window.wp.data
			.select( 'core/block-editor' )
			.getBlocks()
			.find( ( block ) => block.name === 'cortext/data-view' );
		if ( ! dataViewBlock ) {
			throw new Error( "Couldn't find the DataView block." );
		}
		return JSON.parse( JSON.stringify( dataViewBlock.attributes ) );
	} );
}

// Picks Rename in the open view's menu and returns the field that takes the
// tab's place.
async function startViewRename( page, canvas ) {
	await page
		.locator( '.cortext-collection-view-actions' )
		.getByRole( 'menuitem', { name: 'Rename' } )
		.click();
	return canvas.getByLabel( 'View name' );
}

function firstNamedView( attributes ) {
	return attributes.view_list?.[ 0 ]?.view;
}

function activeRowDetailCanvas( detail ) {
	return detail
		.locator( '.cortext-row-detail__pane[data-interactive="true"]' )
		.frameLocator( 'iframe[name="editor-canvas"]' );
}

async function expectRowToolbarIsolated( page, detail, blockText ) {
	const rowCanvas = activeRowDetailCanvas( detail );
	const rowBlock = rowCanvas.getByText( blockText, { exact: true } ).first();
	await expect( rowBlock ).toBeVisible();
	await rowBlock.click();
	await rowBlock.press( 'Alt+F10' );

	const rowToolbar = detail.locator(
		'.block-editor-block-contextual-toolbar'
	);
	await expect( rowToolbar ).toBeVisible();
	await expect(
		page.locator( '.cortext-shell__canvas .block-editor-block-popover' )
	).toBeHidden();
	await expect(
		page.getByRole( 'button', { name: 'Change collection' } )
	).toHaveCount( 0 );
	await expect(
		page.getByRole( 'button', { name: 'Add property', exact: true } )
	).toHaveCount( 0 );
	await expect(
		page.getByRole( 'button', { name: 'View settings' } )
	).toHaveCount( 0 );

	const optionsButton = rowToolbar.getByRole( 'button', {
		name: 'Options',
	} );
	await expect( optionsButton ).toBeVisible();
	await optionsButton.click();
	const copyMenuItem = page
		.locator( '.components-popover .components-menu-item__button' )
		.filter( { hasText: 'Copy' } )
		.first();
	await expect( copyMenuItem ).toBeVisible();
	await expect( copyMenuItem ).toContainText( 'Copy' );
	await page.keyboard.press( 'Escape' );
}

async function createCollectionFixture( requestUtils ) {
	const suffix = Date.now().toString( 36 ).slice( -4 );

	const collection = await requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: {
			title: `E2E Books ${ suffix }`,
			status: 'private',
		},
	} );

	const field = await requestUtils.rest( {
		method: 'POST',
		path: `/cortext/v1/collections/${ collection.id }/fields`,
		data: {
			title: 'Author',
			type: 'text',
		},
	} );

	const entry = await requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: {
			title: 'The Left Hand of Darkness',
			status: 'private',
			cortext_trait: collection.id,
			meta: {
				[ `field-${ field.id }` ]: 'Ursula K. Le Guin',
			},
		},
	} );

	return { collection, field, entry };
}

async function createCalculationFixture( requestUtils ) {
	const suffix = Date.now().toString( 36 ).slice( -4 );

	const collection = await requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: {
			title: `E2E Calculations ${ suffix }`,
			status: 'private',
		},
	} );

	const fields = {};
	for ( const [ key, config ] of Object.entries( {
		pages: { title: 'Pages', type: 'number' },
		status: { title: 'Status', type: 'text' },
		due: { title: 'Due', type: 'date' },
		done: { title: 'Done', type: 'checkbox' },
	} ) ) {
		fields[ key ] = await requestUtils.rest( {
			method: 'POST',
			path: `/cortext/v1/collections/${ collection.id }/fields`,
			data: {
				title: config.title,
				type: config.type,
			},
		} );
	}

	const rows = [];
	for ( const row of [
		{
			title: 'Alpha Book',
			pages: 10,
			status: 'Alpha',
			due: '2026-01-01',
			done: false,
		},
		{
			title: 'Beta Book',
			pages: 20,
			status: 'Beta',
			due: '2026-02-01',
			done: true,
		},
		{
			title: 'Gamma Book',
			pages: 30,
			status: 'Gamma',
			due: '2026-03-01',
			done: false,
		},
	] ) {
		rows.push(
			await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: row.title,
					status: 'private',
					cortext_trait: collection.id,
					meta: {
						[ `field-${ fields.pages.id }` ]: row.pages,
						[ `field-${ fields.status.id }` ]: row.status,
						[ `field-${ fields.due.id }` ]: row.due,
						[ `field-${ fields.done.id }` ]: row.done,
					},
				},
			} )
		);
	}

	return { collection, fields, rows };
}

async function createManualOrderFixture( requestUtils ) {
	const suffix = Date.now().toString( 36 ).slice( -4 );

	const collection = await requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: {
			title: `E2E Order ${ suffix }`,
			status: 'private',
		},
	} );

	// Attach at least one field so the document is promoted to a collection
	// (the `cortext_fields` meta change is what creates the mirror trait term;
	// without it, `cortext_trait` on row inserts is a silent no-op).
	const field = await requestUtils.rest( {
		method: 'POST',
		path: `/cortext/v1/collections/${ collection.id }/fields`,
		data: {
			title: 'Title',
			type: 'text',
		},
	} );

	const rows = [];
	for ( const title of [ 'Alpha Manual', 'Beta Manual', 'Gamma Manual' ] ) {
		rows.push(
			await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title,
					status: 'private',
					cortext_trait: collection.id,
				},
			} )
		);
	}

	return { collection, field, rows };
}

function createDataViewBlockMarkup( collectionId, viewOverrides = {} ) {
	return createNamedDataViewBlockMarkup( collectionId, {
		view_list: [
			{
				slug: 'default',
				title: 'Table',
				view: {
					type: 'table',
					fields: [],
					sort: null,
					filters: [],
					calculations: {},
					perPage: 25,
					search: '',
					layout: {},
					...viewOverrides,
				},
			},
		],
	} );
}

function createNamedDataViewBlockMarkup( collectionId, viewConfig ) {
	const attributes = {
		collectionId,
		default_view: viewConfig.default_view,
		default_layouts: viewConfig.default_layouts,
		view_list: viewConfig.view_list,
	};

	return `<!-- wp:cortext/data-view ${ JSON.stringify( attributes ) } /-->`;
}

function columnHeaderLabel( scope, label ) {
	return scope
		.locator( '.cortext-column-header-label' )
		.filter( { hasText: new RegExp( `^${ label }$` ) } );
}

function createEmptyDataViewBlockMarkup() {
	return '<!-- wp:cortext/data-view /-->';
}

function parseCollectionIdFromContent( content ) {
	const match = content.match( /"collectionId":(\d+)/ );
	return match ? Number( match[ 1 ] ) : 0;
}

async function dragRenderedRow(
	page,
	canvas,
	fromIndex,
	toIndex,
	zone = 'before',
	layout = 'table',
	titles = [ 'Alpha Manual', 'Beta Manual', 'Gamma Manual' ],
	expectedPreviewText = null
) {
	const orderedTitles = await renderedManualTitles( canvas, titles );
	const sourceTitle = orderedTitles[ fromIndex ];
	const targetTitle = orderedTitles[ toIndex ];
	const source =
		layout === 'grid'
			? canvas
					.locator( '.dataviews-view-grid__card' )
					.filter( { hasText: sourceTitle } )
					.first()
			: canvas.getByRole( 'button', {
					name: `Reorder: ${ sourceTitle }`,
			  } );
	const target =
		layout === 'grid'
			? canvas
					.locator( '.dataviews-view-grid__card' )
					.filter( { hasText: targetTitle } )
					.first()
			: canvas.getByText( targetTitle, { exact: true } ).first();

	await source.waitFor( { state: 'attached' } );
	const sourceBox = await source.boundingBox();
	// Measured before the drag hides the source row.
	const sourceRowBox =
		layout === 'table'
			? await source.locator( 'xpath=ancestor::tr[1]' ).boundingBox()
			: null;
	const targetBox = await target.boundingBox();
	expect( sourceBox ).toBeTruthy();
	expect( targetBox ).toBeTruthy();

	const beforeOffset = layout === 'list' ? 48 : 16;
	const targetX = targetBox.x + targetBox.width / 2;
	let targetY;
	if ( layout === 'grid' ) {
		targetY = targetBox.y + targetBox.height / 2;
	} else if ( zone === 'before' ) {
		targetY = targetBox.y - beforeOffset;
	} else {
		targetY = targetBox.y + targetBox.height + 16;
	}

	await page.mouse.move(
		sourceBox.x + sourceBox.width / 2,
		sourceBox.y + sourceBox.height / 2
	);
	await page.mouse.down();
	await page.mouse.move(
		sourceBox.x + sourceBox.width / 2 + 8,
		sourceBox.y + sourceBox.height / 2 + 8,
		{ steps: 2 }
	);
	const preview = canvas.locator( '.cortext-row-drag-preview' );
	await expect( preview ).toContainText( sourceTitle );
	if ( expectedPreviewText ) {
		await expect( preview ).toContainText( expectedPreviewText );
	}
	if ( layout === 'table' ) {
		// The preview lands on the placed row and is swapped for it, so it has
		// to be the row's height.
		const previewBox = await preview.boundingBox();
		expect(
			Math.abs( previewBox.height - sourceRowBox.height )
		).toBeLessThan( 1 );
	}
	if ( layout === 'grid' ) {
		await expect( preview.locator( 'img' ).first() ).toBeVisible();
		await expect(
			preview.locator(
				'.dataviews-selection-checkbox, .dataviews-view-grid__media-actions, .cortext-row-drag-handle'
			)
		).toHaveCount( 0 );
		const previewBox = await preview.boundingBox();
		expect( previewBox ).toBeTruthy();
		expect( previewBox.width ).toBeGreaterThanOrEqual(
			sourceBox.width - 4
		);
		expect( previewBox.height ).toBeGreaterThanOrEqual(
			sourceBox.height - 4
		);
	}
	if ( layout === 'list' ) {
		if ( expectedPreviewText ) {
			await expect( preview.locator( 'img' ).first() ).toBeVisible();
		}
		await expect(
			preview.locator(
				'.dataviews-view-list__item-actions, .dataviews-view-list__item, .cortext-row-drag-handle'
			)
		).toHaveCount( 0 );
	}
	if ( expectedPreviewText && [ 'grid', 'list' ].includes( layout ) ) {
		const previewChip = preview
			.locator( '.cortext-chip', {
				hasText: expectedPreviewText,
			} )
			.first();
		await expect( previewChip ).toBeVisible();
		const visiblePreviewBox = await preview.boundingBox();
		const chipBox = await previewChip.boundingBox();
		expect( visiblePreviewBox ).toBeTruthy();
		expect( chipBox ).toBeTruthy();
		expect( chipBox.width ).toBeGreaterThan( 24 );
		expect( chipBox.height ).toBeGreaterThan( 16 );
		expect( chipBox.x ).toBeGreaterThanOrEqual( visiblePreviewBox.x - 1 );
		expect( chipBox.x + chipBox.width ).toBeLessThanOrEqual(
			visiblePreviewBox.x + visiblePreviewBox.width + 1
		);
		expect( chipBox.y ).toBeGreaterThanOrEqual( visiblePreviewBox.y - 1 );
		expect( chipBox.y + chipBox.height ).toBeLessThanOrEqual(
			visiblePreviewBox.y + visiblePreviewBox.height + 1
		);
	}
	await page.mouse.move( targetX, targetY, {
		steps: 12,
	} );
	await page.mouse.up();
}

async function renderedManualTitles(
	canvas,
	titles = [ 'Alpha Manual', 'Beta Manual', 'Gamma Manual' ]
) {
	const rendered = [];

	for ( const title of titles ) {
		const locator = canvas.getByText( title, { exact: true } ).first();
		await locator.waitFor( { state: 'visible' } );
		const box = await locator.boundingBox();
		expect( box ).toBeTruthy();
		rendered.push( {
			title,
			x: Math.round( box.x ),
			y: Math.round( box.y ),
		} );
	}

	return rendered
		.sort( ( a, b ) => a.y - b.y || a.x - b.x )
		.map( ( item ) => item.title );
}

async function listCollectionRows( requestUtils, collectionId ) {
	return requestUtils.rest( {
		path: `/cortext/v1/rows?trait=${ collectionId }&per_page=100`,
	} );
}

test.describe( 'Collection view block', () => {
	test( 'renders a selected collection and persists block attributes', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createCollectionFixture( requestUtils )
			);

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'DataView block test page',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			await expect(
				canvas.getByRole( 'columnheader', { name: /Title/ } )
			).toBeVisible();
			await expect( canvas.getByText( 'Author' ) ).toBeVisible();
			await expect(
				canvas.getByText( 'The Left Hand of Darkness' )
			).toBeVisible();
			await expect(
				canvas.getByText( 'Ursula K. Le Guin' )
			).toBeVisible();

			await page.evaluate( async () => {
				await window.wp.data.dispatch( 'core/editor' ).savePost();
			} );
			await page.waitForFunction(
				() => ! window.wp.data.select( 'core/editor' ).isSavingPost()
			);

			const saved = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ fixture.page.id }`,
				params: { context: 'edit' },
			} );
			expect( saved.content.raw ).toContain( 'wp:cortext/data-view' );
			expect( saved.content.raw ).toContain(
				`"collectionId":${ fixture.collection.id }`
			);
			expect( saved.content.raw ).toContain( '"view_list"' );
			expect( saved.content.raw ).toContain(
				`"field-${ fixture.field.id }"`
			);

			await page.reload();
			await expect(
				dataViewTableRow( canvas, 'The Left Hand of Darkness' )
			).toBeVisible();
			await expect(
				canvas.getByText( 'Ursula K. Le Guin' )
			).toBeVisible();
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'opens a block saved with a single view as its first named view', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createCollectionFixture( requestUtils )
			);

			const fieldKey = `field-${ fixture.field.id }`;
			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Single view page',
					status: 'private',
					content: `<!-- wp:cortext/data-view ${ JSON.stringify( {
						collectionId: fixture.collection.id,
						view: {
							type: 'table',
							fields: [ 'title', fieldKey ],
							sort: null,
							filters: [],
							perPage: 25,
							search: '',
							layout: {},
						},
					} ) } /-->`,
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			await expect(
				canvas.getByRole( 'tab', { name: 'Table', exact: true } )
			).toHaveAttribute( 'aria-selected', 'true', { timeout: 15_000 } );
			await expect( columnHeaderLabel( canvas, 'Author' ) ).toBeVisible();

			await canvas.getByRole( 'button', { name: 'New view' } ).click();
			await page
				.locator( '.cortext-collection-view-new' )
				.getByRole( 'button', { name: 'Table', exact: true } )
				.click();
			await expect(
				canvas.getByRole( 'tab', { name: 'Table 2', exact: true } )
			).toHaveAttribute( 'aria-selected', 'true' );

			const attributes = await getParentDataViewAttributes( page );
			expect(
				attributes.view_list.map( ( entry ) => entry.title )
			).toEqual( [ 'Table', 'Table 2' ] );
			expect( attributes.view_list[ 0 ].view.fields ).toEqual( [
				'title',
				fieldKey,
			] );

			// Wait for Cortext's own autosave of the block change.
			await expect
				.poll(
					async () => {
						const saved = await requestUtils.rest( {
							path: `/wp/v2/crtxt_documents/${ fixture.page.id }`,
							params: { context: 'edit' },
						} );
						const match = saved.content.raw.match(
							/<!-- wp:cortext\/data-view (\{.*\}) \/-->/
						);
						const savedAttributes = JSON.parse( match[ 1 ] );
						return {
							views: savedAttributes.view_list?.length ?? 0,
							hasSingleView: 'view' in savedAttributes,
						};
					},
					{ timeout: 15_000 }
				)
				.toEqual( { views: 2, hasSingleView: false } );
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'switches and persists independent named views in inline blocks', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createCollectionFixture( requestUtils )
			);

			const fieldKey = `field-${ fixture.field.id }`;
			const viewConfig = {
				default_view: {
					type: 'table',
					fields: [],
					sort: null,
					filters: [],
					calculations: {},
					perPage: 25,
					layout: { density: 'compact' },
					rowDetailMode: 'side',
				},
				default_layouts: {
					table: { layout: { density: 'compact' } },
					grid: { layout: { previewSize: 230 } },
					list: {},
				},
				view_list: [
					{
						slug: 'default',
						title: 'Authors',
						view: {
							type: 'table',
							fields: [ 'title', fieldKey ],
							sort: { field: fieldKey, direction: 'asc' },
							filters: [],
							calculations: {},
							perPage: 25,
							search: 'Le Guin',
							layout: {
								density: 'compact',
								styles: {
									[ fieldKey ]: { width: 260 },
								},
							},
							rowDetailMode: 'side',
						},
					},
					{
						slug: 'view-1',
						title: 'Titles',
						view: {
							type: 'table',
							fields: [ 'title' ],
							sort: null,
							filters: [],
							calculations: {},
							perPage: 25,
							layout: { density: 'compact' },
							rowDetailMode: 'modal',
						},
					},
				],
			};

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Named inline views page',
					status: 'private',
					content: createNamedDataViewBlockMarkup(
						fixture.collection.id,
						viewConfig
					),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			await expect(
				canvas.getByRole( 'tab', { name: 'Authors', exact: true } )
			).toHaveAttribute( 'aria-selected', 'true' );
			await expect( columnHeaderLabel( canvas, 'Author' ) ).toBeVisible();
			await expect(
				canvas.getByText( 'Ursula K. Le Guin' )
			).toBeVisible();

			await canvas
				.getByRole( 'tab', { name: 'Titles', exact: true } )
				.click();
			await expect(
				canvas.getByRole( 'tab', { name: 'Titles', exact: true } )
			).toHaveAttribute( 'aria-selected', 'true' );
			await expect(
				columnHeaderLabel( canvas, 'Author' )
			).not.toBeVisible();

			// The open view's tab opens its menu, and Rename edits the tab.
			await canvas
				.getByRole( 'tab', { name: 'Titles', exact: true } )
				.click();
			const viewName = await startViewRename( page, canvas );
			await viewName.fill( 'Short list' );
			await viewName.press( 'Enter' );
			await expect(
				canvas.getByRole( 'tab', {
					name: 'Short list',
					exact: true,
				} )
			).toHaveAttribute( 'aria-selected', 'true' );

			await canvas
				.getByRole( 'tab', { name: 'Short list', exact: true } )
				.click();
			await page.getByRole( 'menuitem', { name: 'Duplicate' } ).click();
			await expect(
				canvas.getByRole( 'tab', {
					name: 'Copy of Short list',
					exact: true,
				} )
			).toHaveAttribute( 'aria-selected', 'true' );

			// Right-clicking a view opens its menu too.
			await canvas
				.getByRole( 'tab', { name: 'Copy of Short list', exact: true } )
				.click( { button: 'right' } );
			await page.getByRole( 'menuitem', { name: 'Delete' } ).click();
			await expect(
				canvas.getByRole( 'tab', {
					name: 'Copy of Short list',
					exact: true,
				} )
			).toHaveCount( 0 );

			await expect(
				canvas.getByRole( 'tab', { name: 'Short list', exact: true } )
			).toHaveAttribute( 'aria-selected', 'true' );
			await canvas
				.getByRole( 'tab', { name: 'Short list', exact: true } )
				.click();
			await page.getByRole( 'menuitem', { name: 'Move left' } ).click();
			const tabs = canvas.locator( '.cortext-collection-view-bar__tab' );
			await expect( tabs.nth( 0 ) ).toContainText( 'Short list' );
			await expect( tabs.nth( 1 ) ).toContainText( 'Authors' );

			// Cortext autosaves block changes. Wait for that save instead of
			// starting a second one that can race it with an older view list.
			await expect
				.poll(
					async () => {
						const saved = await requestUtils.rest( {
							path: `/wp/v2/crtxt_documents/${ fixture.page.id }`,
							params: { context: 'edit' },
						} );
						const raw = saved.content.raw;
						return {
							active: ! raw.includes( '"active_view"' ),
							order:
								raw.indexOf( '"Short list"' ) <
								raw.indexOf( '"Authors"' ),
							field: raw.includes( fieldKey ),
						};
					},
					{ timeout: 15_000 }
				)
				.toEqual( { active: true, order: true, field: true } );

			await page.reload();
			await expect(
				canvas.getByRole( 'tab', {
					name: 'Short list',
					exact: true,
				} )
			).toHaveAttribute( 'aria-selected', 'true', { timeout: 15_000 } );
			await expect(
				columnHeaderLabel( canvas, 'Author' )
			).not.toBeVisible();

			await canvas
				.getByRole( 'tab', { name: 'Authors', exact: true } )
				.click();
			await expect( columnHeaderLabel( canvas, 'Author' ) ).toBeVisible();
			await expect(
				canvas.getByText( 'Ursula K. Le Guin' )
			).toBeVisible();
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'opens rows with the row detail mode of the active named view', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createCollectionFixture( requestUtils )
			);

			const fieldKey = `field-${ fixture.field.id }`;
			const namedView = ( slug, title, rowDetailMode ) => ( {
				slug,
				title,
				view: {
					type: 'table',
					fields: [ 'title', fieldKey ],
					sort: null,
					filters: [],
					perPage: 25,
					layout: { density: 'compact' },
					rowDetailMode,
				},
			} );
			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Named views row detail page',
					status: 'private',
					content: createNamedDataViewBlockMarkup(
						fixture.collection.id,
						{
							view_list: [
								namedView( 'default', 'Peek', 'side' ),
								namedView( 'view-1', 'Focus', 'modal' ),
							],
						}
					),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			const row = dataViewTableRow( canvas, 'The Left Hand of Darkness' );
			const modalDetail = page.locator( '.cortext-row-detail--modal' );
			const openRow = async () => {
				await expect( row ).toBeVisible( { timeout: 15_000 } );
				await row.hover();
				await row.locator( '.cortext-title-cell__open' ).click();
			};

			await openRow();
			const sideDetail = page.getByRole( 'dialog', { name: 'Detail' } );
			await expect( sideDetail ).toBeVisible();
			await expect( modalDetail ).toHaveCount( 0 );
			await sideDetail
				.getByRole( 'button', { name: 'Close' } )
				.first()
				.click();
			await expect( sideDetail ).toBeHidden();

			await canvas
				.getByRole( 'tab', { name: 'Focus', exact: true } )
				.click();
			await expect(
				canvas.getByRole( 'tab', { name: 'Focus', exact: true } )
			).toHaveAttribute( 'aria-selected', 'true' );
			await openRow();
			await expect( modalDetail ).toBeVisible();
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'persists full-page named views through the collection views endpoint', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createCollectionFixture( requestUtils )
			);

			const fieldKey = `field-${ fixture.field.id }`;
			await requestUtils.rest( {
				method: 'PUT',
				path: `/cortext/v1/collections/${ fixture.collection.id }/views`,
				data: {
					view_list: [
						{
							slug: 'default',
							title: 'Full authors',
							view: {
								type: 'table',
								fields: [ 'title', fieldKey ],
								sort: null,
								filters: [],
								calculations: {},
								perPage: 25,
								layout: { density: 'compact' },
								rowDetailMode: 'side',
							},
						},
						{
							slug: 'view-1',
							title: 'Full titles',
							view: {
								type: 'table',
								fields: [ 'title' ],
								sort: null,
								filters: [],
								calculations: {},
								perPage: 25,
								layout: { density: 'compact' },
								rowDetailMode: 'modal',
							},
						},
					],
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.collection.slug }-${ fixture.collection.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.collection.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			await expect(
				canvas.getByRole( 'tab', {
					name: 'Full authors',
					exact: true,
				} )
			).toHaveAttribute( 'aria-selected', 'true', { timeout: 15_000 } );
			await expect( columnHeaderLabel( canvas, 'Author' ) ).toBeVisible();

			await canvas
				.getByRole( 'tab', { name: 'Full titles', exact: true } )
				.click();
			await expect(
				canvas.getByRole( 'tab', {
					name: 'Full titles',
					exact: true,
				} )
			).toHaveAttribute( 'aria-selected', 'true' );
			await expect(
				columnHeaderLabel( canvas, 'Author' )
			).not.toBeVisible();

			await canvas
				.getByRole( 'tab', { name: 'Full titles', exact: true } )
				.click();
			const viewName = await startViewRename( page, canvas );
			await viewName.fill( 'Short full list' );
			await page.keyboard.press( 'Tab' );
			await expect(
				canvas.getByRole( 'tab', {
					name: 'Short full list',
					exact: true,
				} )
			).toHaveAttribute( 'aria-selected', 'true' );
			// The rename is saved; which view is on screen isn't. It lives in
			// the address and in this browser.
			await expect
				.poll( async () => {
					const stored = await requestUtils.rest( {
						path: `/cortext/v1/collections/${ fixture.collection.id }/views`,
					} );
					return {
						hasActiveView: 'active_view' in stored,
						titles: stored.view_list.map( ( view ) => view.title ),
					};
				} )
				.toEqual( {
					hasActiveView: false,
					titles: [ 'Full authors', 'Short full list' ],
				} );
			expect( new URL( page.url() ).searchParams.get( 'view' ) ).toBe(
				'view-1'
			);

			await page.reload();
			await expect(
				canvas.getByRole( 'tab', {
					name: 'Short full list',
					exact: true,
				} )
			).toHaveAttribute( 'aria-selected', 'true', { timeout: 15_000 } );
			await expect(
				columnHeaderLabel( canvas, 'Author' )
			).not.toBeVisible();

			// Opening the collection again, without the view in the address,
			// shows the view this browser showed last.
			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.collection.slug }-${ fixture.collection.id }`
			);
			await expect(
				canvas.getByRole( 'tab', {
					name: 'Short full list',
					exact: true,
				} )
			).toHaveAttribute( 'aria-selected', 'true', { timeout: 15_000 } );
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'reorders full-page named views by dragging their tabs', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createCollectionFixture( requestUtils )
			);
			await requestUtils.rest( {
				method: 'PUT',
				path: `/cortext/v1/collections/${ fixture.collection.id }/views`,
				data: {
					view_list: [ 'One', 'Two', 'Three' ].map(
						( title, index ) => ( {
							slug: index === 0 ? 'default' : `view-${ index }`,
							title,
							view: { type: 'table', fields: [ 'title' ] },
						} )
					),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.collection.slug }-${ fixture.collection.id }`
			);
			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.collection.id,
				{ timeout: 15_000 }
			);
			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			await expect(
				canvas.getByText( 'The Left Hand of Darkness' )
			).toBeVisible( { timeout: 15_000 } );
			const tabs = canvas.locator(
				'.cortext-collection-view-bar__tabs [role="tab"]'
			);
			await expect( tabs ).toHaveText( [ 'One', 'Two', 'Three' ] );

			const dragTab = async ( from, to, finish ) => {
				const start = await tabs.nth( from ).boundingBox();
				const end = await tabs.nth( to ).boundingBox();
				await page.mouse.move( start.x + 10, start.y + 10 );
				await page.mouse.down();
				for ( let step = 1; step <= 10; step++ ) {
					await page.mouse.move(
						start.x + 10 + ( ( end.x - start.x ) * step ) / 10,
						start.y + 10
					);
				}
				await finish();
			};
			const storedTitles = async () => {
				const stored = await requestUtils.rest( {
					path: `/cortext/v1/collections/${ fixture.collection.id }/views`,
				} );
				return stored.view_list.map( ( view ) => view.title );
			};

			await dragTab( 2, 0, async () => {
				// The tab's place shows the drop outline under its lifted
				// copy, at full strength.
				const place = canvas.locator(
					'.cortext-collection-view-bar__tab.cortext-drop-placeholder'
				);
				await expect( place ).toHaveCount( 1 );
				await expect( place ).toHaveCSS( 'opacity', '1' );
				await expect(
					canvas.locator(
						'.cortext-collection-view-bar__tab-copy.cortext-drag-lift'
					)
				).toHaveText( 'Three' );
				await page.mouse.up();
			} );
			await expect( tabs ).toHaveText( [ 'Three', 'One', 'Two' ] );
			await expect(
				canvas.locator( '.cortext-drop-placeholder' )
			).toHaveCount( 0 );
			// The view on screen stays the one that was, now second.
			await expect( tabs.nth( 1 ) ).toHaveAttribute(
				'aria-selected',
				'true'
			);
			await expect
				.poll( storedTitles, { timeout: 15_000 } )
				.toEqual( [ 'Three', 'One', 'Two' ] );

			// Escape cancels a drag and leaves the order as it was.
			await dragTab( 0, 2, () => page.keyboard.press( 'Escape' ) );
			await page.mouse.up();
			await expect( tabs ).toHaveText( [ 'Three', 'One', 'Two' ] );
			expect( await storedTitles() ).toEqual( [ 'Three', 'One', 'Two' ] );

			// Without a mouse, the open view's menu moves it.
			await tabs.nth( 1 ).focus();
			await page.keyboard.press( 'Shift+F10' );
			const moveRight = page.getByRole( 'menuitem', {
				name: 'Move right',
			} );
			await expect( moveRight ).toBeVisible();
			await moveRight.focus();
			await page.keyboard.press( 'Enter' );
			await expect( tabs ).toHaveText( [ 'Three', 'Two', 'One' ] );
			await expect( tabs.nth( 2 ) ).toHaveAttribute(
				'aria-selected',
				'true'
			);
			await expect
				.poll( storedTitles, { timeout: 15_000 } )
				.toEqual( [ 'Three', 'Two', 'One' ] );
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'keeps a collection page intact when the editor loads after the page record', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createCollectionFixture( requestUtils )
			);
			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Late editor page',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id ),
				},
			} );

			// Hold the editor chunk so the shell resolves the page record
			// before the block types are registered.
			await page.route( '**/build/editor.js*', async ( route ) => {
				await new Promise( ( resolve ) => setTimeout( resolve, 2500 ) );
				await route.continue();
			} );
			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			await expect(
				dataViewTableRow( canvas, 'The Left Hand of Darkness' )
			).toBeVisible( { timeout: 15_000 } );

			const saved = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ fixture.page.id }`,
				params: { context: 'edit' },
			} );
			expect( saved.content.raw ).toContain( 'wp:cortext/data-view' );
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'keeps an embedded collection view after visiting another collection', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};
		const suffix = Date.now().toString( 36 ).slice( -4 );

		try {
			Object.assign(
				fixture,
				await createCollectionFixture( requestUtils )
			);
			fixture.otherCollection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: { title: `E2E Shelves ${ suffix }`, status: 'private' },
			} );
			fixture.otherField = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ fixture.otherCollection.id }/fields`,
				data: { title: 'Room', type: 'text' },
			} );
			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `E2E Reading plan ${ suffix }`,
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id ),
				},
			} );

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			const sidebar = page.locator( '.cortext-sidebar' );
			const waitForEditorPost = ( postId ) =>
				page.waitForFunction(
					( id ) =>
						window.wp?.data
							?.select( 'core/editor' )
							?.getCurrentPostId?.() === id,
					postId,
					{ timeout: 15_000 }
				);

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);
			await expect(
				dataViewTableRow( canvas, 'The Left Hand of Darkness' )
			).toBeVisible( { timeout: 15_000 } );

			await sidebar
				.getByRole( 'button', {
					name: fixture.otherCollection.title.rendered,
					exact: true,
				} )
				.click();
			await waitForEditorPost( fixture.otherCollection.id );

			await sidebar
				.getByRole( 'button', {
					name: fixture.page.title.rendered,
					exact: true,
				} )
				.click();
			await waitForEditorPost( fixture.page.id );
			await expect(
				dataViewTableRow( canvas, 'The Left Hand of Darkness' )
			).toBeVisible();

			// Let any pending autosave finish before reading the saved page.
			await page.waitForFunction( () => {
				const editor = window.wp.data.select( 'core/editor' );
				return ! editor.isEditedPostDirty() && ! editor.isSavingPost();
			} );
			const saved = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ fixture.page.id }`,
				params: { context: 'edit' },
			} );
			expect( saved.content.raw ).toContain(
				`"collectionId":${ fixture.collection.id }`
			);
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.otherField &&
					`/wp/v2/crtxt_fields/${ fixture.otherField.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.otherCollection &&
					`/wp/v2/crtxt_documents/${ fixture.otherCollection.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'paints a property menu above the parent block toolbar', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			await page.setViewportSize( { width: 1100, height: 1200 } );
			Object.assign(
				fixture,
				await createCollectionFixture( requestUtils )
			);

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'DataView menu toolbar test page',
					status: 'private',
					content: [
						// A narrow Title column puts Author's menu over the lower
						// block's toolbar.
						createDataViewBlockMarkup( fixture.collection.id, {
							layout: {
								styles: {
									title: { width: 80, minWidth: 80 },
								},
							},
						} ),
						createDataViewBlockMarkup( fixture.collection.id ),
					].join( '\n' ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			const dataViews = canvas.locator( '.cortext-data-view' );
			await expect( dataViews ).toHaveCount( 2 );
			await expect(
				dataViews.nth( 1 ).getByText( 'The Left Hand of Darkness' )
			).toBeVisible();
			const parentToolbar = page.locator(
				'.cortext-canvas__block-canvas .block-editor-block-contextual-toolbar'
			);
			const selectDataViewBlock = ( blockIndex ) =>
				page.evaluate( ( index ) => {
					const dataViewBlocks = window.wp.data
						.select( 'core/block-editor' )
						.getBlocks()
						.filter(
							( block ) => block.name === 'cortext/data-view'
						);
					if ( dataViewBlocks.length !== 2 ) {
						throw new Error(
							'Expected exactly two DataView blocks.'
						);
					}
					window.wp.data
						.dispatch( 'core/block-editor' )
						.selectBlock( dataViewBlocks[ index ].clientId );
				}, blockIndex );
			// Property menus portal to the parent document's overlay slot, like
			// DataViews' own menus, so they paint above the block toolbar.
			const fieldMenu = page
				.locator(
					'[data-wp-compat-overlay-slot] [role="menu"][data-open]'
				)
				.first();
			await expect(
				canvas.locator( '[role="menu"][data-open]' )
			).toHaveCount( 0 );

			// Select the lower block, then open the upper property menu with a
			// synthetic click so the selection stays put. The lower block's
			// toolbar sits under the menu.
			await selectDataViewBlock( 1 );
			await expect( parentToolbar ).toBeVisible();
			await dataViews
				.first()
				.getByRole( 'columnheader', { name: /Author/ } )
				.locator( '.cortext-column-header-trigger' )
				.dispatchEvent( 'click' );
			await expect(
				fieldMenu.getByRole( 'menuitem', { name: 'Rename' } )
			).toBeVisible();
			const geometry = await toolbarMenuGeometry(
				parentToolbar,
				fieldMenu
			);
			expect( geometry ).toMatchObject( { overlaps: true } );
			await expect( parentToolbar ).toBeVisible();
			expect(
				await page.evaluate( ( { menuBox, toolbarBox } ) => {
					const left = Math.max( menuBox.x, toolbarBox.x );
					const right = Math.min(
						menuBox.x + menuBox.width,
						toolbarBox.x + toolbarBox.width
					);
					const top = Math.max( menuBox.y, toolbarBox.y );
					const bottom = Math.min(
						menuBox.y + menuBox.height,
						toolbarBox.y + toolbarBox.height
					);
					return Boolean(
						document
							.elementFromPoint(
								( left + right ) / 2,
								( top + bottom ) / 2
							)
							?.closest( '[role="menu"]' )
					);
				}, geometry )
			).toBe( true );

			await fieldMenu.press( 'Escape' );
			await expect( fieldMenu ).toHaveCount( 0 );
			await expect( parentToolbar ).toBeVisible();
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'keeps a popover opened from a column menu open', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createCollectionFixture( requestUtils )
			);
			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Column menu popover test page',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			await canvas
				.getByRole( 'columnheader', { name: /Author/ } )
				.locator( '.cortext-column-header-trigger' )
				.dispatchEvent( 'click' );
			await page
				.getByRole( 'menuitem', { name: 'Property settings…' } )
				.click();

			// The menu closes without pulling focus back to the column header,
			// which would close the popover it just opened.
			const settings = page.locator( '.cortext-field-settings-popover' );
			await expect( settings ).toBeVisible();
			// Focus used to come back a frame after the menu closed.
			await page.waitForTimeout( 500 );
			await expect( settings ).toBeVisible();
			await expect( settings.locator( ':focus' ) ).toHaveCount( 1 );
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'inserts a hidden property beside a column from its menu', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createCollectionFixture( requestUtils )
			);
			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Insert column test page',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			const headers = canvas.locator( '.cortext-data-view thead th' );
			const authorHeader = canvas.getByRole( 'columnheader', {
				name: /Author/,
			} );
			await expect( authorHeader ).toBeVisible();
			await expect(
				canvas.getByRole( 'columnheader', { name: /^Created$/ } )
			).toHaveCount( 0 );

			await authorHeader
				.locator( '.cortext-column-header-trigger' )
				.dispatchEvent( 'click' );
			await page.getByRole( 'menuitem', { name: 'Column' } ).hover();
			await page.getByRole( 'menuitem', { name: 'Insert left' } ).hover();
			await page
				.getByRole( 'menuitem', { name: 'Created', exact: true } )
				.click();

			await expect(
				page.locator(
					'[data-wp-compat-overlay-slot] [role="menu"][data-open]'
				)
			).toHaveCount( 0 );
			const labels = ( await headers.allInnerTexts() )
				.map( ( text ) => text.trim().toLowerCase() )
				.filter( Boolean );
			expect( labels.indexOf( 'created' ) ).toBe(
				labels.indexOf( 'author' ) - 1
			);
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'gives every column the same menu, with Add filter', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createCollectionFixture( requestUtils )
			);
			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Column menu test page',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			const menu = page.locator(
				'[data-wp-compat-overlay-slot] [role="menu"][data-open]'
			);
			const titleHeader = canvas.getByRole( 'columnheader', {
				name: /Title/,
			} );
			await expect( titleHeader ).toBeVisible();
			// DataViews' own trigger is hidden; Cortext's takes its place.
			await expect(
				titleHeader.locator(
					'.dataviews-view-table-header-button:not(.cortext-column-header-trigger)'
				)
			).toBeHidden();

			await titleHeader
				.locator( '.cortext-column-header-trigger' )
				.dispatchEvent( 'click' );
			await expect(
				menu.getByRole( 'menuitem', { name: 'Add filter' } )
			).toBeVisible();
			await expect(
				menu.getByRole( 'menuitem', { name: 'Rename' } )
			).toHaveCount( 0 );
			await expect(
				menu.getByRole( 'menuitem', { name: 'Hide in view' } )
			).toHaveCount( 0 );
			await page.keyboard.press( 'Escape' );
			await expect( menu ).toHaveCount( 0 );

			await canvas
				.getByRole( 'columnheader', { name: /Author/ } )
				.locator( '.cortext-column-header-trigger' )
				.dispatchEvent( 'click' );
			await menu.getByRole( 'menuitem', { name: 'Add filter' } ).click();

			await expect( menu ).toHaveCount( 0 );
			await expect(
				canvas.locator( '.dataviews-filters__summary-chip', {
					hasText: 'Author',
				} )
			).toBeVisible();
			// The filter's panel opens, ready for a value.
			await expect(
				page.locator( '.dataviews-filters__user-input-widget' )
			).toBeVisible();
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'keeps grid cards and the New card aligned without overlap', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			await page.setViewportSize( { width: 1440, height: 900 } );
			Object.assign(
				fixture,
				await createManualOrderFixture( requestUtils )
			);

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Grid layout columns',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						type: 'grid',
						showTitle: false,
						fields: [ 'title' ],
					} ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			await expect( canvas.getByText( 'Alpha Manual' ) ).toBeVisible();
			await expect(
				canvas.locator( '.dataviews-view-grid__card' )
			).toHaveCount( 3 );
			await expect(
				canvas
					.locator( '.cortext-data-view__new-row-card-wrapper' )
					.getByRole( 'button', { name: 'New', exact: true } )
			).toBeVisible();

			const getGridMetrics = () =>
				canvas
					.locator( '.cortext-data-view' )
					.first()
					.evaluate( ( root ) => {
						const cardRects = Array.from(
							root.querySelectorAll(
								'.dataviews-view-grid__card'
							)
						).map( ( element ) => element.getBoundingClientRect() );
						const newRect = root
							.querySelector(
								'.cortext-data-view__new-row-card-wrapper'
							)
							?.getBoundingClientRect();
						const firstCardRect = cardRects[ 0 ];
						const columnStep =
							cardRects.length > 1
								? cardRects[ 1 ].left - firstCardRect.left
								: 0;
						const newCardTrackIndex =
							newRect && columnStep > 0
								? Math.round(
										( newRect.left - firstCardRect.left ) /
											columnStep
								  )
								: null;
						const allRects = [ ...cardRects, newRect ].filter(
							Boolean
						);

						return {
							cardsShareRow:
								cardRects.length === 3 &&
								cardRects.every(
									( rect ) =>
										Math.abs(
											rect.top - firstCardRect.top
										) <= 2
								),
							newCardAlignsToGridTrack:
								Boolean( newRect && firstCardRect ) &&
								newCardTrackIndex !== null &&
								Math.abs(
									newRect.left -
										( firstCardRect.left +
											newCardTrackIndex * columnStep )
								) <= 2,
							newCardMatchesWidth:
								Boolean( newRect && firstCardRect ) &&
								Math.abs(
									newRect.width - firstCardRect.width
								) <= 2,
							itemsDoNotOverlap:
								allRects.length === 4 &&
								allRects.every( ( rect, index ) =>
									allRects
										.slice( index + 1 )
										.every(
											( other ) =>
												rect.right <= other.left + 1 ||
												other.right <= rect.left + 1 ||
												rect.bottom <= other.top + 1 ||
												other.bottom <= rect.top + 1
										)
								),
						};
					} );

			await expect.poll( getGridMetrics ).toEqual( {
				cardsShareRow: true,
				newCardAlignsToGridTrack: true,
				newCardMatchesWidth: true,
				itemsDoNotOverlap: true,
			} );
		} finally {
			if ( fixture.rows ) {
				for ( const row of fixture.rows ) {
					await deleteIfCreated(
						requestUtils,
						`/wp/v2/crtxt_documents/${ row.id }`
					);
				}
			}
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'supports grid density in view options and the block inspector', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createManualOrderFixture( requestUtils )
			);

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Grid inspector controls',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						type: 'grid',
						fields: [ 'title' ],
					} ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			await expect( canvas.getByText( 'Alpha Manual' ) ).toBeVisible();

			const dataViewToolbar = canvas.locator(
				'.dataviews__view-actions'
			);
			const viewOptionsButton = dataViewToolbar.getByRole( 'button', {
				name: 'View options',
			} );
			await viewOptionsButton.hover();
			expect(
				await viewOptionsButton.evaluate(
					( button ) =>
						button.ownerDocument.defaultView.getComputedStyle(
							button
						).boxShadow
				)
			).toBe( 'none' );
			await viewOptionsButton.focus();
			await page.keyboard.press( 'Tab' );
			await page.keyboard.press( 'Shift+Tab' );
			await expect( viewOptionsButton ).toBeFocused();
			await expect
				.poll( () =>
					viewOptionsButton.evaluate( ( button ) => {
						const style =
							button.ownerDocument.defaultView.getComputedStyle(
								button
							);
						return (
							style.boxShadow !== 'none' ||
							( style.outlineStyle !== 'none' &&
								Number.parseFloat( style.outlineWidth ) > 0 )
						);
					} )
				)
				.toBe( true );
			await viewOptionsButton.click();
			const viewOptionsPopover = page.locator(
				'.dataviews-config__popover:visible'
			);
			await expect(
				viewOptionsPopover.getByText( 'Density' )
			).toBeVisible();
			await viewOptionsPopover
				.getByText( 'Compact', { exact: true } )
				.click();
			await expect(
				canvas.locator( '.dataviews-view-grid.has-compact-density' )
			).toBeVisible();
			await expect
				.poll( () =>
					canvas
						.locator( '.dataviews-view-grid__row' )
						.first()
						.evaluate(
							( row ) =>
								row.ownerDocument.defaultView.getComputedStyle(
									row
								).gap
						)
				)
				.toBe( '16px' );
			await page.keyboard.press( 'Escape' );

			await selectParentDataViewBlock( page );
			const blockTab = page.getByRole( 'tab', { name: 'Block' } );
			if ( ! ( await blockTab.isVisible() ) ) {
				await page
					.locator( '.cortext-document-actions__settings' )
					.click();
			}
			await blockTab.click();

			const viewPanel = page.getByRole( 'button', {
				name: 'View',
				exact: true,
			} );
			await expect( viewPanel ).toBeVisible();
			if (
				( await viewPanel.getAttribute( 'aria-expanded' ) ) !== 'true'
			) {
				await viewPanel.click();
			}

			await expect(
				page.getByRole( 'combobox', { name: 'Per page' } )
			).toBeVisible();
			const density = page.getByRole( 'combobox', { name: 'Density' } );
			await expect( density ).toHaveValue( 'compact' );
			await density.selectOption( 'comfortable' );
			await expect(
				canvas.locator( '.dataviews-view-grid.has-comfortable-density' )
			).toBeVisible();
			await expect
				.poll( () =>
					canvas
						.locator( '.dataviews-view-grid__row' )
						.first()
						.evaluate(
							( row ) =>
								row.ownerDocument.defaultView.getComputedStyle(
									row
								).gap
						)
				)
				.toBe( '32px' );

			// Cortext already schedules an autosave for this block update. Wait for
			// it instead of starting a second save that can restore an older view.
			await expect
				.poll( async () => {
					const attributes =
						await getParentDataViewAttributes( page );
					return {
						active: firstNamedView( attributes )?.layout?.density,
						stored: firstNamedView( attributes )?.layoutByType?.grid
							?.density,
					};
				} )
				.toEqual( { active: 'comfortable', stored: 'comfortable' } );
			await expect
				.poll(
					async () => {
						const saved = await requestUtils.rest( {
							path: `/wp/v2/crtxt_documents/${ fixture.page.id }`,
							params: { context: 'edit' },
						} );
						return saved.content.raw.includes(
							'"density":"comfortable"'
						);
					},
					{ timeout: 15_000 }
				)
				.toBe( true );
			await page.reload();
			await expect( canvas.getByText( 'Alpha Manual' ) ).toBeVisible();
			await expect(
				canvas.locator( '.dataviews-view-grid.has-comfortable-density' )
			).toBeVisible();
			await expect
				.poll( () =>
					canvas
						.locator( '.dataviews-view-grid__row' )
						.first()
						.evaluate(
							( row ) =>
								row.ownerDocument.defaultView.getComputedStyle(
									row
								).gap
						)
				)
				.toBe( '32px' );
			await expect
				.poll( async () => {
					const attributes =
						await getParentDataViewAttributes( page );
					return {
						active: firstNamedView( attributes )?.layout?.density,
						stored: firstNamedView( attributes )?.layoutByType?.grid
							?.density,
					};
				} )
				.toEqual( { active: 'comfortable', stored: 'comfortable' } );
		} finally {
			if ( fixture.rows ) {
				for ( const row of fixture.rows ) {
					await deleteIfCreated(
						requestUtils,
						`/wp/v2/crtxt_documents/${ row.id }`
					);
				}
			}
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
		}
	} );

	test( 'selects multiple grid cards without showing drag handles', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			await page.setViewportSize( { width: 1440, height: 900 } );
			Object.assign(
				fixture,
				await createManualOrderFixture( requestUtils )
			);

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Grid card selection',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						type: 'grid',
						fields: [ 'title' ],
						sort: {
							field: 'title',
							direction: 'asc',
						},
					} ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			const card = ( title ) =>
				canvas
					.locator( '.dataviews-view-grid__card' )
					.filter( { hasText: title } )
					.first();
			const alphaCard = card( 'Alpha Manual' );
			const betaCard = card( 'Beta Manual' );

			await expect( alphaCard ).toBeVisible();
			await expect( betaCard ).toBeVisible();
			await expect(
				canvas.locator( '.cortext-row-drag-handle' )
			).toHaveCount( 0 );

			await alphaCard.hover();
			const alphaCheckbox = alphaCard.locator(
				'> .dataviews-selection-checkbox'
			);
			await expect( alphaCheckbox ).toBeVisible();
			await alphaCheckbox.check();
			await expect( alphaCheckbox ).toBeChecked();
			await expect(
				canvas.getByText( '1 document selected' )
			).toBeVisible();

			await betaCard.hover();
			const betaCheckbox = betaCard.locator(
				'> .dataviews-selection-checkbox'
			);
			await expect( betaCheckbox ).toBeVisible();
			await betaCheckbox.check();
			await expect( betaCheckbox ).toBeChecked();
			await expect(
				canvas.getByText( '2 documents selected' )
			).toBeVisible();

			await canvas
				.getByRole( 'button', { name: 'Clear selection' } )
				.click();
			await expect(
				canvas.getByText( '2 documents selected' )
			).toBeHidden();
			await expect( alphaCheckbox ).not.toBeChecked();
			await expect( betaCheckbox ).not.toBeChecked();
		} finally {
			if ( fixture.rows ) {
				for ( const row of fixture.rows ) {
					await deleteIfCreated(
						requestUtils,
						`/wp/v2/crtxt_documents/${ row.id }`
					);
				}
			}
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test.describe( 'selection controls without hover', () => {
		test.use( { hasTouch: true } );

		test( 'keeps table and grid checkboxes, and Open, visible and usable', async ( {
			admin,
			page,
			requestUtils,
		} ) => {
			const fixture = {};

			try {
				Object.assign(
					fixture,
					await createManualOrderFixture( requestUtils )
				);

				fixture.page = await requestUtils.rest( {
					method: 'POST',
					path: '/wp/v2/crtxt_documents',
					data: {
						title: 'Hoverless DataView selection',
						status: 'private',
						content: [
							createDataViewBlockMarkup( fixture.collection.id, {
								type: 'table',
							} ),
							createDataViewBlockMarkup( fixture.collection.id, {
								type: 'grid',
							} ),
						].join( '\n' ),
					},
				} );

				await admin.visitAdminPage(
					'admin.php',
					`page=cortext&p=/${ fixture.page.id }`
				);

				await page.waitForFunction(
					( postId ) =>
						window.wp?.data
							?.select( 'core/editor' )
							?.getCurrentPostId?.() === postId,
					fixture.page.id,
					{ timeout: 15_000 }
				);

				const canvas = page.frameLocator( '[name="editor-canvas"]' );
				const tableView = canvas
					.locator( '.cortext-data-view:has(.dataviews-view-table)' )
					.first();
				const gridView = canvas
					.locator( '.cortext-data-view:has(.dataviews-view-grid)' )
					.first();
				await expect( tableView ).toBeVisible();
				await expect( gridView ).toBeVisible();
				await expect
					.poll( () =>
						tableView.evaluate(
							( element ) =>
								element.ownerDocument.defaultView.matchMedia(
									'(hover: none)'
								).matches
						)
					)
					.toBe( true );

				const selectionControls = [
					tableView
						.locator(
							'thead .dataviews-view-table__checkbox-column [role="checkbox"]'
						)
						.first(),
					tableView
						.locator( 'tbody .dataviews-selection-checkbox' )
						.first(),
					gridView
						.locator(
							'.dataviews-view-grid__card > .dataviews-selection-checkbox'
						)
						.first(),
				];

				// Open has no hover to show it either.
				const rowControls = [
					...selectionControls,
					tableView
						.locator( 'tbody .cortext-title-cell__open' )
						.first(),
				];
				for ( const control of rowControls ) {
					await expect( control ).toHaveCSS( 'opacity', '1' );
					await expect( control ).toHaveCSS(
						'pointer-events',
						'auto'
					);
					await expect( control ).toBeVisible();
				}

				const tableRowCheckbox = selectionControls[ 1 ];
				const gridCardCheckbox = selectionControls[ 2 ];
				await tableRowCheckbox.check();
				await gridCardCheckbox.check();
				await expect( tableRowCheckbox ).toBeChecked();
				await expect( gridCardCheckbox ).toBeChecked();
			} finally {
				if ( fixture.rows ) {
					for ( const row of fixture.rows ) {
						await deleteIfCreated(
							requestUtils,
							`/wp/v2/crtxt_documents/${ row.id }`
						);
					}
				}
				await deleteIfCreated(
					requestUtils,
					fixture.page &&
						`/wp/v2/crtxt_documents/${ fixture.page.id }`
				);
				await deleteIfCreated(
					requestUtils,
					fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
				);
				await deleteIfCreated(
					requestUtils,
					fixture.collection &&
						`/wp/v2/crtxt_documents/${ fixture.collection.id }`
				);
			}
		} );
	} );

	test( 'renders grouped list rows without reorder controls', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createCollectionFixture( requestUtils )
			);
			const fieldKey = `field-${ fixture.field.id }`;
			fixture.secondEntry = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Dune',
					status: 'private',
					cortext_trait: fixture.collection.id,
					meta: {
						[ fieldKey ]: 'Frank Herbert',
					},
				},
			} );

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'DataView list label page',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						type: 'list',
						showTitle: false,
						mediaField: 'cover',
						fields: [ 'title', fieldKey ],
						fieldsByType: { list: [ fieldKey ] },
						groupBy: {
							field: fieldKey,
							direction: 'asc',
						},
					} ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			const row = canvas
				.locator( '.dataviews-view-list [role="row"]' )
				.filter( { hasText: 'The Left Hand of Darkness' } )
				.first();
			await expect( row ).toBeVisible();
			await expect(
				canvas.locator( '.cortext-row-drag-handle' )
			).toHaveCount( 0 );
			await expect(
				canvas.locator( '.cortext-row-reorder-target' )
			).toHaveCount( 0 );
			await expect(
				canvas.locator( '.dataviews-view-list__group-header' )
			).toHaveCount( 2 );
			const titleCell = row.locator( '.dataviews-title-field' ).first();
			await expect( titleCell ).toBeVisible();
			await expect(
				titleCell.getByText( 'The Left Hand of Darkness' )
			).toBeVisible();
			await expect( row.getByText( 'Ursula K. Le Guin' ) ).toBeVisible();
			const secondRow = canvas
				.locator( '.dataviews-view-list [role="row"]' )
				.filter( { hasText: 'Dune' } )
				.first();
			await expect( secondRow ).toBeVisible();
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.secondEntry &&
					`/wp/v2/crtxt_documents/${ fixture.secondEntry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'keeps an open list row highlighted while hovered', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createCollectionFixture( requestUtils )
			);
			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Open list row highlight',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						type: 'list',
						fields: [ 'title' ],
						fieldsByType: { list: [] },
					} ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);
			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page
				.getByRole( 'region', { name: 'Content' } )
				.frameLocator( 'iframe[name="editor-canvas"]' );
			const row = canvas
				.locator( '.dataviews-view-list [role="row"]' )
				.filter( { hasText: 'The Left Hand of Darkness' } )
				.first();
			await expect( row ).toBeVisible();
			await row.hover();
			await row.dispatchEvent( 'click' );
			await expect(
				row.locator( '.cortext-title-cell--is-open' )
			).toBeVisible();
			await expect( canvas.locator( 'body' ) ).not.toHaveClass(
				/cortext-row-reorder-suppress-hover/
			);

			await row.hover();
			await expect( row ).toHaveCSS(
				'background-color',
				'rgb(243, 244, 244)'
			);
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'keeps list media after the drag handle without duplicating the title icon', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createCollectionFixture( requestUtils )
			);
			const fieldKey = `field-${ fixture.field.id }`;
			fixture.coverMedia = await uploadCoverMedia(
				requestUtils,
				`list-cover-${ fixture.entry.id }.png`,
				WIDE_COVER_PNG
			);
			fixture.iconMedia = await uploadCoverMedia(
				requestUtils,
				`list-icon-${ fixture.entry.id }.png`
			);
			await requestUtils.rest( {
				method: 'POST',
				path: `/wp/v2/crtxt_documents/${ fixture.entry.id }`,
				data: {
					featured_media: fixture.coverMedia.id,
					meta: {
						cortext_document_icon: JSON.stringify( {
							type: 'image',
							id: fixture.iconMedia.id,
						} ),
						[ fieldKey ]: 'Ursula K. Le Guin',
					},
				},
			} );

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'DataView list media page',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						type: 'list',
						mediaField: 'cover',
						fields: [ 'title', fieldKey ],
						fieldsByType: { list: [ fieldKey ] },
					} ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			const row = canvas
				.locator( '.dataviews-view-list > [role="row"]' )
				.filter( { hasText: 'The Left Hand of Darkness' } )
				.first();
			await expect( row ).toBeVisible();
			await expect(
				row.locator( '.dataviews-view-list__media-wrapper img' )
			).toBeVisible();

			const mediaMetrics = await row.evaluate( ( element ) => {
				const media = element.querySelector(
					'.dataviews-view-list__media-wrapper'
				);
				const title = element.querySelector( '.dataviews-title-field' );
				const titleIcon = element.querySelector(
					'.cortext-title-cell__icon'
				);
				const dragHandle = element.querySelector(
					'.cortext-row-drag-handle'
				);
				const mediaRect = media?.getBoundingClientRect();
				const titleRect = title?.getBoundingClientRect();
				const handleRect = dragHandle?.getBoundingClientRect();
				const titleIconStyle = titleIcon
					? titleIcon.ownerDocument.defaultView.getComputedStyle(
							titleIcon
					  )
					: null;

				return {
					mediaAfterHandle:
						Boolean( mediaRect && handleRect ) &&
						mediaRect.left >= handleRect.right,
					centerGap:
						mediaRect && titleRect
							? Math.abs(
									mediaRect.top +
										mediaRect.height / 2 -
										( titleRect.top + titleRect.height / 2 )
							  )
							: null,
					titleGap:
						mediaRect && titleRect
							? Math.round( titleRect.left - mediaRect.right )
							: null,
					titleIconHidden: titleIconStyle?.display === 'none',
					visibleImages: Array.from(
						element.querySelectorAll( 'img' )
					).filter( ( image ) => {
						const rect = image.getBoundingClientRect();
						const style =
							image.ownerDocument.defaultView.getComputedStyle(
								image
							);
						return (
							style.display !== 'none' &&
							style.visibility !== 'hidden' &&
							rect.width > 0 &&
							rect.height > 0
						);
					} ).length,
				};
			} );
			expect( mediaMetrics ).toEqual( {
				mediaAfterHandle: true,
				centerGap: expect.any( Number ),
				titleGap: expect.any( Number ),
				titleIconHidden: true,
				visibleImages: 1,
			} );
			expect( mediaMetrics.centerGap ).toBeLessThanOrEqual( 8 );
			expect( mediaMetrics.titleGap ).toBeGreaterThanOrEqual( 8 );
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.iconMedia && `/wp/v2/media/${ fixture.iconMedia.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.coverMedia && `/wp/v2/media/${ fixture.coverMedia.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'keeps list rows on one line when many properties are visible', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createCollectionFixture( requestUtils )
			);
			const fieldKeys = [ `field-${ fixture.field.id }` ];
			const meta = { [ fieldKeys[ 0 ] ]: 'Ursula K. Le Guin' };
			for ( let index = 1; index <= 10; index++ ) {
				const field = await requestUtils.rest( {
					method: 'POST',
					path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
					data: { title: `Note ${ index }`, type: 'text' },
				} );
				const key = `field-${ field.id }`;
				fieldKeys.push( key );
				meta[ key ] = `A fairly long note number ${ index }`;
			}
			await requestUtils.rest( {
				method: 'POST',
				path: `/wp/v2/crtxt_documents/${ fixture.entry.id }`,
				data: { meta },
			} );

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'DataView list with many properties',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						type: 'list',
						fields: [ 'title', ...fieldKeys ],
						fieldsByType: { list: fieldKeys },
					} ),
				},
			} );

			await page.setViewportSize( { width: 1440, height: 900 } );
			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			const row = canvas
				.locator( '.dataviews-view-list > [role="row"]' )
				.filter( { hasText: 'The Left Hand of Darkness' } )
				.first();
			await expect( row ).toBeVisible();

			const layout = await row.evaluate( ( element ) => {
				const wrapper = element.querySelector(
					'.dataviews-view-list__field-wrapper'
				);
				const fields = element.querySelector(
					'.dataviews-view-list__fields'
				);
				return {
					rowHeight: wrapper.getBoundingClientRect().height,
					overflows: fields.scrollWidth > fields.clientWidth,
					tallestField: Math.max(
						...Array.from(
							fields.querySelectorAll(
								'.dataviews-view-list__field'
							),
							( field ) => field.getBoundingClientRect().height
						)
					),
				};
			} );
			expect( layout.overflows ).toBe( true );
			expect( layout.rowHeight ).toBeLessThanOrEqual( 32 );
			expect( layout.tallestField ).toBeLessThanOrEqual( 32 );

			// The last property is cut off; opening it brings its editor
			// into view. A DOM click skips Playwright's own scrolling.
			const lastShell = row.getByRole( 'button', {
				name: 'Note 10',
				exact: true,
			} );
			const shellCutOff = await lastShell.evaluate( ( element ) => {
				const fields = element
					.closest( '.dataviews-view-list__fields' )
					.getBoundingClientRect();
				return element.getBoundingClientRect().left >= fields.right;
			} );
			expect( shellCutOff ).toBe( true );
			await lastShell.evaluate( ( element ) => element.click() );
			const input = canvas.getByRole( 'textbox', {
				name: 'Note 10',
				exact: true,
			} );
			await expect( input ).toBeFocused();
			const inputInView = await input.evaluate( ( element ) => {
				const fields = element
					.closest( '.dataviews-view-list__fields' )
					.getBoundingClientRect();
				const rect = element.getBoundingClientRect();
				// One pixel of slack for subpixel rounding.
				return (
					rect.left >= fields.left - 1 &&
					rect.right <= fields.right + 1
				);
			} );
			expect( inputInView ).toBe( true );
			await input.press( 'Escape' );
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteCollectionFields(
				requestUtils,
				fixture.collection?.id
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	for ( const layout of [ 'table', 'list', 'grid' ] ) {
		test( `manually reorders rows in ${ layout } layout`, async ( {
			admin,
			page,
			requestUtils,
		} ) => {
			const fixture = {};

			try {
				Object.assign(
					fixture,
					await createManualOrderFixture( requestUtils )
				);
				if ( layout === 'grid' ) {
					fixture.media = [];
					for ( const row of fixture.rows ) {
						const media = await uploadCoverMedia(
							requestUtils,
							`grid-order-cover-${ row.id }.png`,
							WIDE_COVER_PNG
						);
						fixture.media.push( media );
						await requestUtils.rest( {
							method: 'POST',
							path: `/wp/v2/crtxt_documents/${ row.id }`,
							data: { featured_media: media.id },
						} );
					}
				}

				fixture.page = await requestUtils.rest( {
					method: 'POST',
					path: '/wp/v2/crtxt_documents',
					data: {
						title: `Manual row order ${ layout }`,
						status: 'private',
						content: createDataViewBlockMarkup(
							fixture.collection.id,
							{
								type: layout,
								fields: [ 'title' ],
								sort: {
									field: 'title',
									direction: 'asc',
								},
							}
						),
					},
				} );

				await admin.visitAdminPage(
					'admin.php',
					`page=cortext&p=/${ fixture.page.id }`
				);

				await page.waitForFunction(
					( postId ) =>
						window.wp?.data
							?.select( 'core/editor' )
							?.getCurrentPostId?.() === postId,
					fixture.page.id,
					{ timeout: 15_000 }
				);

				const canvas = page.frameLocator( '[name="editor-canvas"]' );
				await expect(
					canvas.getByText( 'Alpha Manual', { exact: true } ).first()
				).toBeVisible();
				if ( layout === 'grid' ) {
					await expect(
						canvas.locator( '.cortext-row-drag-handle' )
					).toHaveCount( 0 );
				} else {
					await expect(
						canvas.locator( '.cortext-row-drag-handle' )
					).toHaveCount( 3 );
				}

				const sourceRowIndex = layout === 'grid' ? 1 : 2;
				const expectedOrder =
					layout === 'grid'
						? [
								expect.stringContaining( 'Beta Manual' ),
								expect.stringContaining( 'Alpha Manual' ),
								expect.stringContaining( 'Gamma Manual' ),
						  ]
						: [
								expect.stringContaining( 'Gamma Manual' ),
								expect.stringContaining( 'Alpha Manual' ),
								expect.stringContaining( 'Beta Manual' ),
						  ];
				await dragRenderedRow(
					page,
					canvas,
					sourceRowIndex,
					0,
					'before',
					layout
				);
				await expect(
					page.getByText(
						'Documents will stay where you dropped them, and the current sort will be cleared.'
					)
				).toBeVisible();
				await page
					.getByRole( 'button', { name: 'Keep this order' } )
					.click();
				await expect(
					page.getByText(
						'Documents will stay where you dropped them, and the current sort will be cleared.'
					)
				).not.toBeVisible();
				await expect
					.poll( () => renderedManualTitles( canvas ) )
					.toEqual( expectedOrder );

				await page.evaluate( async () => {
					await window.wp.data.dispatch( 'core/editor' ).savePost();
				} );
				await page.waitForFunction(
					() =>
						! window.wp.data.select( 'core/editor' ).isSavingPost()
				);

				await page.reload();
				await expect
					.poll( () => renderedManualTitles( canvas ) )
					.toEqual( expectedOrder );

				const expectedOrderWithDelta = [
					...expectedOrder,
					expect.stringContaining( 'Delta Manual' ),
				];
				fixture.rows.push(
					await requestUtils.rest( {
						method: 'POST',
						path: '/wp/v2/crtxt_documents',
						data: {
							title: 'Delta Manual',
							status: 'private',
							cortext_trait: fixture.collection.id,
						},
					} )
				);

				await page.reload();
				await expect(
					canvas.getByText( 'Delta Manual' )
				).toBeVisible();
				await expect
					.poll( () =>
						renderedManualTitles( canvas, [
							'Alpha Manual',
							'Beta Manual',
							'Gamma Manual',
							'Delta Manual',
						] )
					)
					.toEqual( expectedOrderWithDelta );

				if ( layout === 'table' ) {
					await page.evaluate( () => {
						const block = window.wp.data
							.select( 'core/block-editor' )
							.getBlocks()
							.find(
								( item ) => item.name === 'cortext/data-view'
							);
						window.wp.data
							.dispatch( 'core/block-editor' )
							.updateBlockAttributes( block.clientId, {
								view_list: block.attributes.view_list.map(
									( entry, index ) =>
										index === 0
											? {
													...entry,
													view: {
														...entry.view,
														sort: {
															field: 'title',
															direction: 'asc',
														},
													},
											  }
											: entry
								),
							} );
					} );
					await expect
						.poll( () =>
							renderedManualTitles( canvas, [
								'Alpha Manual',
								'Beta Manual',
								'Gamma Manual',
								'Delta Manual',
							] )
						)
						.toEqual( [
							expect.stringContaining( 'Alpha Manual' ),
							expect.stringContaining( 'Beta Manual' ),
							expect.stringContaining( 'Delta Manual' ),
							expect.stringContaining( 'Gamma Manual' ),
						] );

					await dragRenderedRow(
						page,
						canvas,
						3,
						0,
						'before',
						layout,
						[
							'Alpha Manual',
							'Beta Manual',
							'Gamma Manual',
							'Delta Manual',
						]
					);
					await expect(
						page.getByText(
							'Documents will stay where you dropped them, and the current sort will be cleared.'
						)
					).toBeVisible();
					await page
						.getByRole( 'button', { name: 'Cancel' } )
						.click();
					await expect(
						page.getByText(
							'Documents will stay where you dropped them, and the current sort will be cleared.'
						)
					).not.toBeVisible();
					await expect
						.poll( () =>
							renderedManualTitles( canvas, [
								'Alpha Manual',
								'Beta Manual',
								'Gamma Manual',
								'Delta Manual',
							] )
						)
						.toEqual( [
							expect.stringContaining( 'Alpha Manual' ),
							expect.stringContaining( 'Beta Manual' ),
							expect.stringContaining( 'Delta Manual' ),
							expect.stringContaining( 'Gamma Manual' ),
						] );
				}
			} finally {
				if ( fixture.rows ) {
					for ( const row of fixture.rows ) {
						await deleteIfCreated(
							requestUtils,
							`/wp/v2/crtxt_documents/${ row.id }`
						);
					}
				}
				if ( fixture.media ) {
					for ( const media of fixture.media ) {
						await deleteIfCreated(
							requestUtils,
							`/wp/v2/media/${ media.id }`
						);
					}
				}
				await deleteIfCreated(
					requestUtils,
					fixture.page &&
						`/wp/v2/crtxt_documents/${ fixture.page.id }`
				);
				await deleteIfCreated(
					requestUtils,
					fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
				);
				await deleteIfCreated(
					requestUtils,
					fixture.collection &&
						`/wp/v2/crtxt_documents/${ fixture.collection.id }`
				);
			}
		} );
	}

	test( 'keeps relation chips inside rich grid cards and drag previews', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createManualOrderFixture( requestUtils )
			);
			fixture.relatedCollection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'E2E Bands',
					status: 'private',
				},
			} );
			fixture.relatedField = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ fixture.relatedCollection.id }/fields`,
				data: {
					title: 'Name',
					type: 'text',
				},
			} );
			fixture.statusField = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
				data: {
					title: 'Status',
					type: 'select',
					options: [
						{
							value: 'finished',
							label: 'Finished',
							color: 'green',
						},
					],
				},
			} );
			fixture.relationField = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
				data: {
					title: 'Artist',
					type: 'relation',
					related_collection_id: fixture.relatedCollection.id,
					relation_multiple: true,
					reverse_title: 'Songs',
					reverse_multiple: true,
				},
			} );
			const relationFieldRecord = await requestUtils.rest( {
				path: `/wp/v2/crtxt_fields/${ fixture.relationField.id }?context=edit`,
			} );
			fixture.reverseRelationFieldId =
				relationFieldRecord?.meta?.relation_reverse_field_id;
			fixture.relatedRow = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Los Angeles Azules Extended Relation Label',
					status: 'private',
					cortext_trait: fixture.relatedCollection.id,
				},
			} );
			const statusFieldKey = `field-${ fixture.statusField.id }`;
			const relationFieldKey = `field-${ fixture.relationField.id }`;
			fixture.media = [];

			for ( const row of fixture.rows ) {
				const media = await uploadCoverMedia(
					requestUtils,
					`grid-preview-cover-${ row.id }.png`,
					WIDE_COVER_PNG
				);
				fixture.media.push( media );
				await requestUtils.rest( {
					method: 'POST',
					path: `/wp/v2/crtxt_documents/${ row.id }`,
					data: {
						featured_media: media.id,
						meta: {
							[ statusFieldKey ]: 'finished',
							[ relationFieldKey ]: [ fixture.relatedRow.id ],
						},
					},
				} );
			}

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Rich grid card preview',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						type: 'grid',
						mediaField: 'cover',
						fields: [ 'title', relationFieldKey, statusFieldKey ],
						fieldsByType: {
							grid: [ relationFieldKey, statusFieldKey ],
						},
						sort: {
							field: 'title',
							direction: 'asc',
						},
					} ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			await expect(
				canvas
					.locator( '.cortext-chip', { hasText: 'Finished' } )
					.first()
			).toBeVisible();
			const relationChip = canvas
				.locator( '.cortext-relation-ref', {
					hasText: 'Los Angeles Azules Extended Relation Label',
				} )
				.first();
			await expect( relationChip ).toBeVisible();
			await expect
				.poll( () =>
					relationChip.evaluate( ( chip ) => {
						const fields = chip.closest(
							'.dataviews-view-grid__fields, .dataviews-view-grid__badge-fields'
						);
						const title = chip.querySelector(
							'.cortext-relation-ref__title'
						);
						if ( ! fields || ! title ) {
							return false;
						}
						const chipRect = chip.getBoundingClientRect();
						const fieldsRect = fields.getBoundingClientRect();
						const titleRect = title.getBoundingClientRect();
						return (
							titleRect.width > 80 &&
							chipRect.left >= fieldsRect.left - 1 &&
							chipRect.right <= fieldsRect.right + 1
						);
					} )
				)
				.toBe( true );

			await dragRenderedRow(
				page,
				canvas,
				1,
				0,
				'before',
				'grid',
				[ 'Alpha Manual', 'Beta Manual', 'Gamma Manual' ],
				'Finished'
			);

			await page.getByRole( 'button', { name: 'Cancel' } ).click();
		} finally {
			if ( fixture.rows ) {
				for ( const row of fixture.rows ) {
					await deleteIfCreated(
						requestUtils,
						`/wp/v2/crtxt_documents/${ row.id }`
					);
				}
			}
			if ( fixture.media ) {
				for ( const media of fixture.media ) {
					await deleteIfCreated(
						requestUtils,
						`/wp/v2/media/${ media.id }`
					);
				}
			}
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.statusField &&
					`/wp/v2/crtxt_fields/${ fixture.statusField.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.relationField &&
					`/wp/v2/crtxt_fields/${ fixture.relationField.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.reverseRelationFieldId &&
					`/wp/v2/crtxt_fields/${ fixture.reverseRelationFieldId }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.relatedRow &&
					`/wp/v2/crtxt_documents/${ fixture.relatedRow.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.relatedField &&
					`/wp/v2/crtxt_fields/${ fixture.relatedField.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.relatedCollection &&
					`/wp/v2/crtxt_documents/${ fixture.relatedCollection.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'renders rich list drag previews without row controls', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createManualOrderFixture( requestUtils )
			);
			fixture.statusField = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
				data: {
					title: 'Status',
					type: 'select',
					options: [
						{
							value: 'finished',
							label: 'Finished',
							color: 'green',
						},
					],
				},
			} );
			const fieldKey = `field-${ fixture.statusField.id }`;
			fixture.media = [];

			for ( const row of fixture.rows ) {
				const media = await uploadCoverMedia(
					requestUtils,
					`list-preview-cover-${ row.id }.png`,
					WIDE_COVER_PNG
				);
				fixture.media.push( media );
				await requestUtils.rest( {
					method: 'POST',
					path: `/wp/v2/crtxt_documents/${ row.id }`,
					data: {
						featured_media: media.id,
						meta: {
							[ fieldKey ]: 'finished',
						},
					},
				} );
			}

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Rich list row preview',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						type: 'list',
						mediaField: 'cover',
						fields: [ 'title', fieldKey ],
						fieldsByType: { list: [ fieldKey ] },
						sort: {
							field: 'title',
							direction: 'asc',
						},
					} ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			await expect(
				canvas
					.locator( '.cortext-chip', { hasText: 'Finished' } )
					.first()
			).toBeVisible();

			await dragRenderedRow(
				page,
				canvas,
				1,
				0,
				'before',
				'list',
				[ 'Alpha Manual', 'Beta Manual', 'Gamma Manual' ],
				'Finished'
			);

			await page.getByRole( 'button', { name: 'Cancel' } ).click();
		} finally {
			if ( fixture.rows ) {
				for ( const row of fixture.rows ) {
					await deleteIfCreated(
						requestUtils,
						`/wp/v2/crtxt_documents/${ row.id }`
					);
				}
			}
			if ( fixture.media ) {
				for ( const media of fixture.media ) {
					await deleteIfCreated(
						requestUtils,
						`/wp/v2/media/${ media.id }`
					);
				}
			}
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.statusField &&
					`/wp/v2/crtxt_fields/${ fixture.statusField.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'shows row drag handles in the full-screen collection table', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			await page.setViewportSize( { width: 1600, height: 900 } );

			Object.assign(
				fixture,
				await createManualOrderFixture( requestUtils )
			);

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.collection.slug }-${ fixture.collection.id }`
			);

			// Full-page collections render through Canvas, so the table sits
			// inside the BlockCanvas iframe; scope locators accordingly.
			const canvas = page.frameLocator( '[name="editor-canvas"]' );

			await expect( canvas.getByText( 'Alpha Manual' ) ).toBeVisible( {
				timeout: 15_000,
			} );
			await expect(
				canvas.locator( '.cortext-row-drag-handle' )
			).toHaveCount( 3 );
			const dataViewBox = await canvas
				.locator( '.cortext-data-view' )
				.boundingBox();
			const handleBox = await canvas
				.getByRole( 'button', {
					name: 'Reorder: Alpha Manual',
				} )
				.boundingBox();
			expect( dataViewBox ).toBeTruthy();
			expect( handleBox ).toBeTruthy();
			expect( handleBox.x ).toBeGreaterThanOrEqual( dataViewBox.x );
			await expect
				.poll( async () =>
					Number(
						await canvas
							.getByRole( 'button', {
								name: 'Reorder: Alpha Manual',
							} )
							.evaluate(
								( node ) =>
									node.ownerDocument.defaultView.getComputedStyle(
										node
									).opacity
							)
					)
				)
				.toBeGreaterThan( 0 );
		} finally {
			if ( fixture.rows ) {
				for ( const row of fixture.rows ) {
					await deleteIfCreated(
						requestUtils,
						`/wp/v2/crtxt_documents/${ row.id }`
					);
				}
			}
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'trashes a row from the DataViews menu and undoes it from the snackbar', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createCollectionFixture( requestUtils )
			);

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Row trash test page',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			const rowTitle = canvas.getByText( 'The Left Hand of Darkness' );
			await expect( rowTitle ).toBeVisible();

			const tableRow = canvas
				.locator( '.dataviews-view-table tbody tr' )
				.filter( { hasText: 'The Left Hand of Darkness' } );
			await tableRow.hover();
			await tableRow
				.getByRole( 'button', { name: 'Actions' } )
				.click( { force: true } );
			// DataViews menus render in the parent document's overlay slot.
			const actionsMenu = page
				.locator(
					'[data-wp-compat-overlay-slot] [role="menu"][data-open]'
				)
				.first();
			const trashMenuItem = actionsMenu.getByRole( 'menuitem', {
				name: 'Trash',
			} );
			await expect( actionsMenu ).toBeVisible();
			const actionMenuStyles = await actionsMenu.evaluate( ( node ) => {
				const styles =
					node.ownerDocument.defaultView.getComputedStyle( node );
				const { width } = node.getBoundingClientRect();
				return {
					backgroundColor: styles.backgroundColor,
					boxShadow: styles.boxShadow,
					width,
				};
			} );
			expect( actionMenuStyles.backgroundColor ).toBe(
				'rgb(255, 255, 255)'
			);
			expect( actionMenuStyles.boxShadow ).not.toBe( 'none' );
			expect( actionMenuStyles.width ).toBeGreaterThanOrEqual( 160 );
			await expect( trashMenuItem ).toHaveCSS( 'font-size', '13px' );

			await trashMenuItem.click();

			await expect( rowTitle ).toHaveCount( 0 );

			// The snackbar offers to undo it, which brings the row back
			// without leaving the collection.
			const snackbar = page
				.locator( '.components-snackbar' )
				.filter( { hasText: 'Document moved to Trash.' } );
			await snackbar.getByRole( 'button', { name: 'Undo' } ).click();

			await expect( rowTitle ).toBeVisible();
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'duplicates a row and keeps its field values after reload', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};
		const duplicateTitle = 'Copy of The Left Hand of Darkness';

		try {
			Object.assign(
				fixture,
				await createCollectionFixture( requestUtils )
			);

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Row duplicate test page',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			const table = canvas.locator( '.dataviews-view-table' );
			const originalRow = table
				.locator( 'tbody > tr' )
				.filter( { hasText: 'The Left Hand of Darkness' } );

			await expect( originalRow ).toBeVisible();
			await originalRow.hover();
			await originalRow
				.getByRole( 'button', { name: 'Actions' } )
				.click( { force: true } );
			const duplicateResponsePromise = page.waitForResponse(
				( response ) =>
					response.request().method() === 'POST' &&
					new URL( response.url() ).pathname.endsWith(
						`/wp-json/cortext/v1/documents/${ fixture.entry.id }/duplicate`
					)
			);
			await page
				.locator(
					'[data-wp-compat-overlay-slot] [role="menu"][data-open]'
				)
				.getByRole( 'menuitem', { name: 'Duplicate' } )
				.click();
			const duplicateResponse = await duplicateResponsePromise;
			expect( duplicateResponse.ok() ).toBe( true );
			const duplicateEnvelope = await duplicateResponse.json();
			fixture.duplicateId = Number( duplicateEnvelope.id );
			expect( fixture.duplicateId ).toBeGreaterThan( 0 );

			const duplicateRow = table
				.locator( 'tbody > tr' )
				.filter( { hasText: duplicateTitle } );
			await expect( duplicateRow ).toBeVisible();
			await expect( duplicateRow ).toContainText( 'Ursula K. Le Guin' );

			const rows = await requestUtils.rest( {
				path: '/wp/v2/crtxt_documents',
				params: {
					context: 'edit',
					status: 'draft,private,publish',
					per_page: 100,
					cortext_trait: fixture.collection.id,
				},
			} );
			const duplicate = rows.find(
				( row ) => Number( row.id ) === fixture.duplicateId
			);
			expect( duplicate ).toBeTruthy();
			expect( duplicate.title.raw ).toBe( duplicateTitle );
			expect( duplicate.meta[ `field-${ fixture.field.id }` ] ).toBe(
				'Ursula K. Le Guin'
			);

			const cachedDuplicate = await page.evaluate(
				( { duplicateId, fieldKey } ) => {
					const record = window.wp.data
						.select( 'core' )
						.getEntityRecord(
							'postType',
							'crtxt_document',
							duplicateId
						);
					if ( ! record ) {
						return null;
					}
					return {
						id: record.id,
						title: record.title?.raw,
						fieldValue: record.meta?.[ fieldKey ],
					};
				},
				{
					duplicateId: fixture.duplicateId,
					fieldKey: `field-${ fixture.field.id }`,
				}
			);
			expect( cachedDuplicate ).toEqual( {
				id: fixture.duplicateId,
				title: duplicateTitle,
				fieldValue: 'Ursula K. Le Guin',
			} );

			await page.reload();
			await expect( duplicateRow ).toBeVisible();
			await expect( duplicateRow ).toContainText( 'Ursula K. Le Guin' );
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.duplicateId &&
					`/wp/v2/crtxt_documents/${ fixture.duplicateId }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'creates a collection from the placeholder and can switch collections', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createCollectionFixture( requestUtils )
			);

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Inline collection creation page',
					status: 'private',
					content: createEmptyDataViewBlockMarkup(),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			await canvas.getByLabel( 'Name' ).fill( 'Inline Books' );
			await canvas
				.getByRole( 'button', { name: 'Create collection' } )
				.click();

			await expect( canvas.getByText( 'No results' ) ).toBeVisible();
			await expect(
				canvas
					.locator( '.cortext-data-view__footer' )
					.getByRole( 'button', { name: 'New', exact: true } )
			).toBeVisible();

			// The placeholder creates the collection document immediately and
			// points the block at it, so capture its id from the block now.
			// Cleanup then deletes it even if a later assertion fails.
			fixture.createdCollectionId = await page.evaluate( () => {
				const dataViewBlock = window.wp.data
					.select( 'core/block-editor' )
					.getBlocks()
					.find( ( block ) => block.name === 'cortext/data-view' );
				return dataViewBlock?.attributes?.collectionId ?? 0;
			} );
			expect( fixture.createdCollectionId ).toBeGreaterThan( 0 );

			// The new collection is a full document nested under the current
			// page, so it shows in the sidebar tree beneath its parent.
			const inlineCollectionTreeButton = page
				.locator(
					'.cortext-sidebar [data-sidebar-section="pages"] .cortext-sidebar__list'
				)
				.getByRole( 'button', {
					name: 'Inline Books',
					exact: true,
				} );
			await expect( inlineCollectionTreeButton ).toHaveCount( 1 );
			await expect( inlineCollectionTreeButton ).toBeVisible();

			await page.evaluate( async () => {
				await window.wp.data.dispatch( 'core/editor' ).savePost();
			} );
			await page.waitForFunction(
				() => ! window.wp.data.select( 'core/editor' ).isSavingPost()
			);

			const saved = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ fixture.page.id }`,
				params: { context: 'edit' },
			} );

			expect( parseCollectionIdFromContent( saved.content.raw ) ).toBe(
				fixture.createdCollectionId
			);

			const createdCollection = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ fixture.createdCollectionId }`,
				params: { context: 'edit' },
			} );
			fixture.createdFieldIds =
				createdCollection.meta.cortext_fields || [];
			expect( fixture.createdFieldIds ).toEqual( [] );

			await page
				.locator(
					'[data-toolbar-item="true"][aria-label="Change collection"]'
				)
				.click();
			await page
				.locator( '.cortext-data-view-toolbar-popover' )
				.getByRole( 'button', { name: /E2E Books/ } )
				.click();

			await expect(
				dataViewTableRow( canvas, 'The Left Hand of Darkness' )
			).toBeVisible();

			await page.evaluate( async () => {
				await window.wp.data.dispatch( 'core/editor' ).savePost();
			} );
			await page.waitForFunction(
				() => ! window.wp.data.select( 'core/editor' ).isSavingPost()
			);

			const switched = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ fixture.page.id }`,
				params: { context: 'edit' },
			} );

			expect( switched.content.raw ).toContain(
				`"collectionId":${ fixture.collection.id }`
			);
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
			if ( fixture.createdFieldIds ) {
				for ( const fieldId of fixture.createdFieldIds ) {
					await deleteIfCreated(
						requestUtils,
						`/wp/v2/crtxt_fields/${ fieldId }`
					);
				}
			}
			await deleteIfCreated(
				requestUtils,
				fixture.createdCollectionId &&
					`/wp/v2/crtxt_documents/${ fixture.createdCollectionId }`
			);
		}
	} );

	test( 'drops dead field references from the view when a field is deleted', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			const suffix = Date.now().toString( 36 ).slice( -4 );

			fixture.collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `Cleanup ${ suffix }`,
					status: 'private',
				},
			} );

			fixture.fieldA = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
				data: {
					title: 'Author',
					type: 'text',
				},
			} );

			fixture.fieldB = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
				data: {
					title: 'Notes',
					type: 'text',
				},
			} );

			const fieldAKey = `field-${ fixture.fieldA.id }`;
			const fieldBKey = `field-${ fixture.fieldB.id }`;
			const staleView = {
				type: 'table',
				fields: [ 'title', fieldAKey, fieldBKey ],
				sort: { field: fieldAKey, direction: 'asc' },
				filters: [
					{
						field: fieldAKey,
						operator: 'is',
						value: 'X',
					},
					{
						field: fieldBKey,
						operator: 'is',
						value: 'Y',
					},
				],
				perPage: 25,
				page: 1,
				search: 'preserved',
				layout: { density: 'comfortable' },
			};
			const blockMarkup = createDataViewBlockMarkup(
				fixture.collection.id,
				staleView
			);

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'View cleanup test page',
					status: 'private',
					content: blockMarkup,
				},
			} );

			await requestUtils.rest( {
				method: 'DELETE',
				path: `/wp/v2/crtxt_fields/${ fixture.fieldA.id }`,
				params: { force: true },
			} );
			fixture.fieldADeleted = true;

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			await expect( canvas.getByText( 'No results' ) ).toBeVisible();

			await page.evaluate( async () => {
				await window.wp.data.dispatch( 'core/editor' ).savePost();
			} );
			await page.waitForFunction(
				() => ! window.wp.data.select( 'core/editor' ).isSavingPost()
			);

			const saved = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ fixture.page.id }`,
				params: { context: 'edit' },
			} );

			expect( saved.content.raw ).not.toContain( fieldAKey );
			expect( saved.content.raw ).toContain( fieldBKey );
			expect( saved.content.raw ).toContain( '"title"' );
			expect( saved.content.raw ).toContain( '"sort":null' );
			// A search is only for the moment, so the cleanup drops it too.
			expect( saved.content.raw ).not.toContain( '"search"' );
			expect( saved.content.raw ).toContain(
				'"layout":{"density":"comfortable"}'
			);
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			if ( ! fixture.fieldADeleted ) {
				await deleteIfCreated(
					requestUtils,
					fixture.fieldA &&
						`/wp/v2/crtxt_fields/${ fixture.fieldA.id }`
				);
			}
			await deleteIfCreated(
				requestUtils,
				fixture.fieldB && `/wp/v2/crtxt_fields/${ fixture.fieldB.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'creates a new row from the New button and prefills from a single-equality filter', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createCollectionFixture( requestUtils )
			);

			const filterValue = 'Ursula K. Le Guin';
			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'New row + prefill',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						filters: [
							{
								field: `field-${ fixture.field.id }`,
								operator: 'is',
								value: filterValue,
							},
						],
					} ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			await expect(
				canvas.getByText( 'The Left Hand of Darkness' )
			).toBeVisible();

			const beforeRows = await requestUtils.rest( {
				path: '/wp/v2/crtxt_documents',
				params: {
					context: 'edit',
					status: 'draft,private,publish',
					per_page: 100,
					cortext_trait: fixture.collection.id,
				},
			} );

			await canvas
				.locator( '.cortext-data-view__footer' )
				.getByRole( 'button', { name: 'New', exact: true } )
				.click();

			await expect
				.poll( async () => {
					const rows = await requestUtils.rest( {
						path: '/wp/v2/crtxt_documents',
						params: {
							context: 'edit',
							status: 'draft,private,publish',
							per_page: 100,
							cortext_trait: fixture.collection.id,
						},
					} );
					return rows.length;
				} )
				.toBe( beforeRows.length + 1 );

			const afterRows = await requestUtils.rest( {
				path: '/wp/v2/crtxt_documents',
				params: {
					context: 'edit',
					status: 'draft,private,publish',
					per_page: 100,
					cortext_trait: fixture.collection.id,
				},
			} );

			const beforeIds = new Set( beforeRows.map( ( r ) => r.id ) );
			const newRow = afterRows.find( ( r ) => ! beforeIds.has( r.id ) );
			expect( newRow ).toBeTruthy();
			expect( newRow.meta[ `field-${ fixture.field.id }` ] ).toBe(
				filterValue
			);

			fixture.createdRowId = newRow.id;
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.createdRowId &&
					`/wp/v2/crtxt_documents/${ fixture.createdRowId }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'selects rows across pages and trashes the selection', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			await page.setViewportSize( { width: 960, height: 900 } );
			Object.assign(
				fixture,
				await createCalculationFixture( requestUtils )
			);
			const pagesKey = `field-${ fixture.fields.pages.id }`;

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Bulk row trash page',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						fields: [ 'title', pagesKey ],
						perPage: 2,
						page: 1,
					} ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			const table = canvas.locator( '.dataviews-view-table' );
			const alphaRow = table
				.locator( 'tbody > tr' )
				.filter( { hasText: 'Alpha Book' } );
			const betaRow = table
				.locator( 'tbody > tr' )
				.filter( { hasText: 'Beta Book' } );

			await expect( alphaRow ).toBeVisible();

			const pagination = canvas.locator(
				'.dataviews-footer .dataviews-pagination'
			);

			await expect( pagination ).toBeVisible();

			const paginationLayout = await pagination.evaluate( ( element ) => {
				const selector = element.querySelector(
					'.dataviews-pagination__page-select'
				);
				const pageLabel = selector.firstElementChild;
				const totalLabel = selector.lastElementChild;
				const currentPage = selector.querySelector(
					'.dataviews-pagination__page-select-trigger'
				);
				const buttons = element.querySelector(
					'.dataviews-pagination__page-navigation'
				);
				const container = currentPage;
				const select = currentPage.querySelector( '[role="combobox"]' );
				const suffix = select.querySelector( 'svg' );
				const lineCount = ( node ) => {
					const range = node.ownerDocument.createRange();
					range.selectNodeContents( node );
					return range.getClientRects().length;
				};
				const bounds = ( node ) => {
					const rect = node.getBoundingClientRect();
					return {
						top: rect.top,
						right: rect.right,
						bottom: rect.bottom,
						left: rect.left,
						width: rect.width,
						centerY: rect.top + rect.height / 2,
					};
				};

				return {
					footer: bounds( element.closest( '.dataviews-footer' ) ),
					selector: bounds( selector ),
					pageLabel: bounds( pageLabel ),
					currentPage: bounds( currentPage ),
					totalLabel: bounds( totalLabel ),
					totalLabelLines: lineCount( totalLabel ),
					buttons: bounds( buttons ),
					select: bounds( select ),
					container: bounds( container ),
					suffix: bounds( suffix ),
				};
			} );

			const layoutTolerance = 1;
			expect( paginationLayout.footer.width ).toBeLessThan( 560 );
			expect(
				Math.abs(
					paginationLayout.selector.centerY -
						paginationLayout.buttons.centerY
				)
			).toBeLessThanOrEqual( layoutTolerance );
			expect(
				Math.abs(
					paginationLayout.pageLabel.centerY -
						paginationLayout.currentPage.centerY
				)
			).toBeLessThanOrEqual( layoutTolerance );
			expect(
				Math.abs(
					paginationLayout.currentPage.centerY -
						paginationLayout.totalLabel.centerY
				)
			).toBeLessThanOrEqual( layoutTolerance );
			expect( paginationLayout.totalLabelLines ).toBe( 1 );
			expect( paginationLayout.pageLabel.right ).toBeLessThanOrEqual(
				paginationLayout.currentPage.left + layoutTolerance
			);
			expect( paginationLayout.currentPage.right ).toBeLessThanOrEqual(
				paginationLayout.totalLabel.left + layoutTolerance
			);
			expect(
				Math.abs(
					paginationLayout.select.centerY -
						paginationLayout.suffix.centerY
				)
			).toBeLessThanOrEqual( layoutTolerance );
			expect( paginationLayout.select.top ).toBeGreaterThanOrEqual(
				paginationLayout.container.top - layoutTolerance
			);
			expect( paginationLayout.select.bottom ).toBeLessThanOrEqual(
				paginationLayout.container.bottom + layoutTolerance
			);
			expect( paginationLayout.suffix.left ).toBeGreaterThanOrEqual(
				paginationLayout.currentPage.left - layoutTolerance
			);
			expect( paginationLayout.suffix.right ).toBeLessThanOrEqual(
				paginationLayout.currentPage.right + layoutTolerance
			);
			expect( paginationLayout.suffix.top ).toBeGreaterThanOrEqual(
				paginationLayout.currentPage.top - layoutTolerance
			);
			expect( paginationLayout.suffix.bottom ).toBeLessThanOrEqual(
				paginationLayout.currentPage.bottom + layoutTolerance
			);

			await alphaRow.hover();
			await alphaRow.locator( '.dataviews-selection-checkbox' ).check();
			await expect(
				canvas.getByText( '1 document selected' )
			).toBeVisible();
			await betaRow.hover();
			await betaRow.locator( '.dataviews-selection-checkbox' ).check();
			await expect(
				canvas.getByText( '2 documents selected' )
			).toBeVisible();
			await canvas
				.getByRole( 'button', { name: 'Clear selection' } )
				.click();
			await expect(
				canvas.getByText( '2 documents selected' )
			).toBeHidden();

			await alphaRow.dispatchEvent( 'click' );
			await expect(
				canvas.getByText( '1 document selected' )
			).toHaveCount( 0 );
			await betaRow.dispatchEvent( 'click', { shiftKey: true } );
			await expect(
				canvas.getByText( '2 documents selected' )
			).toBeVisible();

			await canvas.getByRole( 'button', { name: 'Next page' } ).click();

			const gammaRow = table
				.locator( 'tbody > tr' )
				.filter( { hasText: 'Gamma Book' } );
			await expect( gammaRow ).toBeVisible();
			await expect(
				canvas.getByText( '2 documents selected' )
			).toBeVisible();
			await gammaRow.dispatchEvent( 'click', {
				[ process.platform === 'darwin' ? 'metaKey' : 'ctrlKey' ]: true,
			} );
			await expect(
				canvas.getByText( '3 documents selected' )
			).toBeVisible();

			await canvas
				.getByRole( 'button', { name: 'Move selected to Trash' } )
				.click();
			await expect(
				canvas.getByText( '3 documents selected' )
			).toBeHidden();

			await expect
				.poll( async () => {
					const response = await listCollectionRows(
						requestUtils,
						fixture.collection.id
					);
					return response.rows.map( ( row ) => row.title.raw );
				} )
				.toEqual( [] );

			await expect( canvas.getByText( 'Alpha Book' ) ).toBeHidden();
			await expect( canvas.getByText( 'Beta Book' ) ).toBeHidden();
			await expect( canvas.getByText( 'Gamma Book' ) ).toBeHidden();
		} finally {
			for ( const row of fixture.rows ?? [] ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_documents/${ row.id }`
				);
			}
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			for ( const field of Object.values( fixture.fields ?? {} ) ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_fields/${ field.id }`
				);
			}
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'inline edit on a text cell persists', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createCollectionFixture( requestUtils )
			);

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Inline edit text cell',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			const cell = canvas.getByText( 'Ursula K. Le Guin', {
				exact: true,
			} );
			await expect( cell ).toBeVisible();
			await cell.click();

			// `getByRole('textbox', ...)` rather than `getByLabel`: the
			// editable cell's display shell also carries `aria-label="Author"`
			// (so a screen reader names the cell when it's the focused
			// "button" in display mode), and strict mode matches both the
			// shell and the editor input. Filtering by role disambiguates.
			const input = canvas.getByRole( 'textbox', {
				name: 'Author',
				exact: true,
			} );
			await expect( input ).toBeVisible();
			await input.fill( 'U. K. Le Guin' );
			await input.press( 'Enter' );

			await expect
				.poll( async () => {
					const row = await requestUtils.rest( {
						path: `/wp/v2/crtxt_documents/${ fixture.entry.id }`,
						params: { context: 'edit' },
					} );
					return row.meta[ `field-${ fixture.field.id }` ];
				} )
				.toBe( 'U. K. Le Guin' );

			await expect( canvas.getByText( 'U. K. Le Guin' ) ).toBeVisible();
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'leaves edit mode when a relation cell closes from its own trigger', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createCollectionFixture( requestUtils )
			);
			fixture.relatedCollection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: { title: 'E2E Publishers', status: 'private' },
			} );
			fixture.relatedField = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ fixture.relatedCollection.id }/fields`,
				data: { title: 'Name', type: 'text' },
			} );
			fixture.relationField = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
				data: {
					title: 'Publisher',
					type: 'relation',
					related_collection_id: fixture.relatedCollection.id,
				},
			} );
			const relationFieldRecord = await requestUtils.rest( {
				path: `/wp/v2/crtxt_fields/${ fixture.relationField.id }?context=edit`,
			} );
			fixture.reverseRelationFieldId =
				relationFieldRecord?.meta?.relation_reverse_field_id;

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Relation cell toggle',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						fields: [
							'title',
							`field-${ fixture.relationField.id }`,
						],
					} ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			const editing = canvas.locator( '.cortext-editable-cell--editing' );
			await canvas
				.getByRole( 'gridcell' )
				.getByRole( 'button', { name: 'Publisher', exact: true } )
				.click();
			await expect( editing ).toHaveCount( 1 );

			await canvas.locator( '.cortext-relation-edit__toggle' ).click();

			await expect( editing ).toHaveCount( 0 );
		} finally {
			for ( const path of [
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`,
				fixture.reverseRelationFieldId &&
					`/wp/v2/crtxt_fields/${ fixture.reverseRelationFieldId }`,
				fixture.relationField &&
					`/wp/v2/crtxt_fields/${ fixture.relationField.id }`,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`,
				fixture.relatedField &&
					`/wp/v2/crtxt_fields/${ fixture.relatedField.id }`,
				fixture.relatedCollection &&
					`/wp/v2/crtxt_documents/${ fixture.relatedCollection.id }`,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`,
			] ) {
				await deleteIfCreated( requestUtils, path );
			}
		}
	} );

	test( 'queues inline saves while row details are open and shows save errors', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};
		const firstStatus = 'First queued value';
		const successfulStatus = 'Ready for review';
		const failedStatus = 'This must not persist';
		const failureMessage = 'Forced row save failure.';
		let delayedSaveHandler;
		let failedSaveHandler;
		let releaseFirstSave = () => {};
		let rowSavePattern;

		try {
			Object.assign(
				fixture,
				await createCalculationFixture( requestUtils )
			);
			const statusKey = `field-${ fixture.fields.status.id }`;

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Concurrent inline row saves',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						fields: [ 'title', statusKey ],
					} ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page
				.getByRole( 'region', { name: 'Content' } )
				.frameLocator( 'iframe[name="editor-canvas"]' );
			const table = canvas.locator( '.dataviews-view-table' );
			const alphaRow = table
				.locator( 'tbody > tr' )
				.filter( { hasText: 'Alpha Book' } );

			await expect( alphaRow ).toBeVisible();
			await alphaRow.hover();
			await alphaRow.locator( '.cortext-title-cell__open' ).click();

			const detail = page.getByRole( 'dialog', { name: 'Detail' } );
			await expect( detail ).toBeVisible();
			await expect(
				activeRowDetailCanvas( detail )
					.locator( '[data-type="core/post-title"]' )
					.first()
			).toHaveText( 'Alpha Book' );

			rowSavePattern = new RegExp(
				`/wp-json/wp/v2/crtxt_documents/${ fixture.rows[ 0 ].id }(?:\\?|$)`
			);
			const isExpectedMetaSave = ( request, fieldKey, expectedValue ) => {
				if (
					request.method() !== 'POST' ||
					! rowSavePattern.test( request.url() )
				) {
					return false;
				}
				try {
					return (
						request.postDataJSON()?.meta?.[ fieldKey ] ===
						expectedValue
					);
				} catch {
					return false;
				}
			};

			const firstSaveGate = new Promise( ( resolve ) => {
				releaseFirstSave = resolve;
			} );
			delayedSaveHandler = async ( route ) => {
				if (
					isExpectedMetaSave(
						route.request(),
						statusKey,
						firstStatus
					)
				) {
					await firstSaveGate;
				}
				await route.continue();
			};
			await page.route( rowSavePattern, delayedSaveHandler );

			const firstSaveRequest = page.waitForRequest( ( request ) =>
				isExpectedMetaSave( request, statusKey, firstStatus )
			);
			const statusCell = alphaRow.getByText( 'Alpha', {
				exact: true,
			} );
			// The open side peek intercepts pointer events over the canvas. Click
			// the hidden grid control directly so this test can focus on save
			// ordering.
			await statusCell.evaluate( ( cell ) => cell.click() );
			const statusInput = alphaRow.getByRole( 'textbox', {
				name: 'Status',
				exact: true,
			} );
			await statusInput.fill( firstStatus, { force: true } );
			await statusInput.press( 'Enter' );
			await firstSaveRequest;
			await expect( statusInput ).toHaveValue( firstStatus );

			await statusInput.fill( successfulStatus, { force: true } );
			const secondSaveRequest = page.waitForRequest( ( request ) =>
				isExpectedMetaSave( request, statusKey, successfulStatus )
			);
			await statusInput.press( 'Enter' );
			await expect( statusInput ).toHaveValue( successfulStatus );

			const secondSaveStartedWhileFirstWasPending = await Promise.race( [
				secondSaveRequest.then( () => true ),
				page.waitForTimeout( 250 ).then( () => false ),
			] );
			expect( secondSaveStartedWhileFirstWasPending ).toBe( false );

			releaseFirstSave();
			await secondSaveRequest;

			await expect
				.poll( async () => {
					const row = await requestUtils.rest( {
						path: `/wp/v2/crtxt_documents/${ fixture.rows[ 0 ].id }`,
						params: { context: 'edit' },
					} );
					return row.meta[ statusKey ];
				} )
				.toBe( successfulStatus );
			await expect( detail ).toBeVisible();

			await page.unroute( rowSavePattern, delayedSaveHandler );
			delayedSaveHandler = null;
			failedSaveHandler = async ( route ) => {
				if (
					isExpectedMetaSave(
						route.request(),
						statusKey,
						failedStatus
					)
				) {
					await route.fulfill( {
						status: 500,
						contentType: 'application/json',
						body: JSON.stringify( {
							code: 'cortext_test_save_failure',
							message: failureMessage,
							data: { status: 500 },
						} ),
					} );
					return;
				}
				await route.continue();
			};
			await page.route( rowSavePattern, failedSaveHandler );

			await expect(
				alphaRow.getByText( successfulStatus, { exact: true } )
			).toBeVisible();
			await alphaRow
				.getByText( successfulStatus, { exact: true } )
				.evaluate( ( cell ) => cell.click() );
			const failingInput = alphaRow.getByRole( 'textbox', {
				name: 'Status',
				exact: true,
			} );
			await failingInput.fill( failedStatus, { force: true } );
			const failedSaveRequest = page.waitForRequest( ( request ) =>
				isExpectedMetaSave( request, statusKey, failedStatus )
			);
			await failingInput.press( 'Enter' );
			await failedSaveRequest;

			// The error floats in a popover outside the editor canvas.
			await expect(
				page
					.locator( '.cortext-editable-cell__error-popover' )
					.getByText( failureMessage, { exact: true } )
			).toBeVisible();
			await expect( failingInput ).toHaveValue( failedStatus );
			await page.evaluate(
				() =>
					new Promise( ( resolve ) =>
						window.requestAnimationFrame( () =>
							window.requestAnimationFrame( resolve )
						)
					)
			);
			const hasAutosaveErrorNotice = await page.evaluate( () =>
				window.wp.data
					.select( 'core/notices' )
					.getNotices()
					.some(
						( notice ) => notice.id === 'cortext-autosave-error'
					)
			);
			expect( hasAutosaveErrorNotice ).toBe( false );

			// Leaving the editor takes its error with it.
			await failingInput.press( 'Escape' );
			await expect(
				page.locator( '.cortext-editable-cell__error-popover' )
			).toHaveCount( 0 );

			const persistedAfterFailure = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ fixture.rows[ 0 ].id }`,
				params: { context: 'edit' },
			} );
			expect( persistedAfterFailure.meta[ statusKey ] ).toBe(
				successfulStatus
			);

			await page.unroute( rowSavePattern, failedSaveHandler );
			failedSaveHandler = null;
			await page.reload();

			const reloadedCanvas = page
				.getByRole( 'region', { name: 'Content' } )
				.frameLocator( 'iframe[name="editor-canvas"]' );
			const reloadedRow = reloadedCanvas
				.locator( '.dataviews-view-table tbody > tr' )
				.filter( { hasText: 'Alpha Book' } );
			await expect( reloadedRow ).toContainText( successfulStatus );
		} finally {
			releaseFirstSave();
			if ( rowSavePattern && delayedSaveHandler ) {
				await page
					.unroute( rowSavePattern, delayedSaveHandler )
					.catch( () => {} );
			}
			if ( rowSavePattern && failedSaveHandler ) {
				await page
					.unroute( rowSavePattern, failedSaveHandler )
					.catch( () => {} );
			}
			for ( const row of fixture.rows ?? [] ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_documents/${ row.id }`
				);
			}
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			for ( const field of Object.values( fixture.fields ?? {} ) ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_fields/${ field.id }`
				);
			}
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'row detail toolbar stays separate from the parent DataView toolbar', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};
		const rowBodyText = 'Body text for the toolbar check';

		try {
			Object.assign(
				fixture,
				await createCollectionFixture( requestUtils )
			);

			fixture.entry = await requestUtils.rest( {
				method: 'POST',
				path: `/wp/v2/crtxt_documents/${ fixture.entry.id }`,
				data: {
					content: `<!-- wp:paragraph --><p>${ rowBodyText }</p><!-- /wp:paragraph -->`,
				},
			} );

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Row toolbar test page',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page
				.getByRole( 'region', { name: 'Content' } )
				.frameLocator( 'iframe[name="editor-canvas"]' );
			await expect(
				canvas.getByText( 'The Left Hand of Darkness' )
			).toBeVisible();

			await selectParentDataViewBlock( page );
			const beforeAttributes = await getParentDataViewAttributes( page );

			const firstRow = canvas
				.locator( '.cortext-data-view tbody tr' )
				.first();
			const titleCellOpenButton = canvas
				.locator( '.cortext-title-cell__open' )
				.first();
			await firstRow.hover();
			await titleCellOpenButton.click();

			const detail = page.getByRole( 'dialog', {
				name: 'Detail',
			} );
			await expect( detail ).toBeVisible();
			await selectParentDataViewBlock( page );
			await expectRowToolbarIsolated( page, detail, rowBodyText );
			const afterSideAttributes =
				await getParentDataViewAttributes( page );
			expect( afterSideAttributes ).toEqual( beforeAttributes );

			await detail.getByRole( 'button', { name: 'Center peek' } ).click();
			const modalDetail = page.locator( '.cortext-row-detail--modal' );
			await expect( modalDetail ).toBeVisible();
			// The chosen mode is saved to the view once the panel settles.
			await expect
				.poll(
					async () =>
						firstNamedView(
							await getParentDataViewAttributes( page )
						)?.rowDetailMode
				)
				.toBe( 'modal' );
			await selectParentDataViewBlock( page );
			const beforeModalAttributes =
				await getParentDataViewAttributes( page );
			await expectRowToolbarIsolated( page, modalDetail, rowBodyText );

			const afterAttributes = await getParentDataViewAttributes( page );
			expect( afterAttributes ).toEqual( beforeModalAttributes );
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'row detail saves properties and remembers the selected mode', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createCollectionFixture( requestUtils )
			);

			fixture.tagsField = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
				data: {
					title: 'Tags',
					type: 'multiselect',
					options: [
						{
							value: 'research',
							label: 'Research',
							color: 'blue',
						},
						{ value: 'data', label: 'Data', color: 'green' },
					],
				},
			} );

			fixture.yearField = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
				data: {
					title: 'Year',
					type: 'number',
				},
			} );

			fixture.entry = await requestUtils.rest( {
				method: 'POST',
				path: `/wp/v2/crtxt_documents/${ fixture.entry.id }`,
				data: {
					meta: {
						[ `field-${ fixture.field.id }` ]: 'Ursula K. Le Guin',
						[ `field-${ fixture.tagsField.id }` ]: [
							'research',
							'data',
						],
						[ `field-${ fixture.yearField.id }` ]: 1969,
					},
				},
			} );

			fixture.secondEntry = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Kindred',
					status: 'private',
					cortext_trait: fixture.collection.id,
					meta: {
						[ `field-${ fixture.field.id }` ]: 'Octavia Butler',
					},
				},
			} );

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Row detail page',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			// Scope to the parent page's editor iframe. After the row peek
			// opens, RowDetailView mounts its own EditorBody (another
			// `.cortext-canvas__visual iframe`), so the unqualified
			// frameLocator would resolve to two elements.
			const canvas = page
				.getByRole( 'region', { name: 'Content' } )
				.frameLocator( 'iframe[name="editor-canvas"]' );
			await expect(
				canvas.locator( '.dataviews-view-table__actions-column' )
			).toHaveCount( 0 );
			const firstRow = canvas
				.locator( '.cortext-data-view tbody tr' )
				.first();
			const titleCellOpenButton = canvas
				.locator( '.cortext-title-cell__open' )
				.first();
			await expect( titleCellOpenButton ).toHaveAttribute(
				'aria-label',
				'Open'
			);
			await expect( titleCellOpenButton ).toHaveCSS( 'opacity', '0' );
			await firstRow.hover();
			await expect( titleCellOpenButton ).toHaveCSS( 'opacity', '1' );
			await expect( titleCellOpenButton ).toContainText( 'Open' );
			await expect(
				firstRow.locator( '.cortext-editable-cell__display' ).first()
			).toHaveCSS( 'cursor', 'pointer' );
			await titleCellOpenButton.click();
			// Side and modal panes are local React state, not URL state.
			// Full mode is the only row view that lives in the URL.
			expect(
				new URL( page.url() ).searchParams.get( 'row' )
			).toBeNull();
			expect(
				new URL( page.url() ).searchParams.get( 'rowCollection' )
			).toBeNull();

			await expect(
				canvas.getByRole( 'dialog', {
					name: 'Detail',
				} )
			).toHaveCount( 0 );

			const detail = page.getByRole( 'dialog', {
				name: 'Detail',
			} );
			await expect( detail ).toBeVisible();
			await detail.hover();
			// The open row keeps the palette's hover surface.
			const hoverSurface = await firstRow.evaluate( ( row ) => {
				const probe = row.ownerDocument.createElement( 'div' );
				probe.style.backgroundColor = 'var(--cortext-surface-hover)';
				row.ownerDocument.body.append( probe );
				const color = getComputedStyle( probe ).backgroundColor;
				probe.remove();
				return color;
			} );
			await expect( firstRow ).toHaveCSS(
				'background-color',
				hoverSurface
			);
			await expect( titleCellOpenButton ).toHaveCSS( 'opacity', '1' );
			// The row title now lives in the locked `core/post-title` block
			// inside the editor iframe. Properties sit next to it in the
			// `cortext/document-properties` block.
			const detailCanvas = activeRowDetailCanvas( detail );
			const detailTitle = detailCanvas
				.locator( '[data-type="core/post-title"]' )
				.first();
			await expect( detailTitle ).toHaveText(
				'The Left Hand of Darkness'
			);
			const authorLabelButton = detailCanvas.getByRole( 'button', {
				name: 'Configure Author property',
			} );
			await expect( authorLabelButton ).toHaveCSS( 'cursor', 'pointer' );
			await authorLabelButton.click();
			await expect(
				page.getByRole( 'menuitem', {
					name: /Change type/,
				} )
			).toBeVisible();
			await page.keyboard.press( 'Escape' );
			const yearLabelButton = detailCanvas.getByRole( 'button', {
				name: 'Configure Year property',
			} );
			await expect( yearLabelButton ).toHaveCSS( 'cursor', 'pointer' );
			await yearLabelButton.click();
			const formatItem = page.getByRole( 'menuitem', {
				name: 'Format',
			} );
			await expect( formatItem ).toBeVisible();
			const formatItemBox = await formatItem.boundingBox();
			await formatItem.click();
			const formatPanel = page.locator( '.cortext-format-submenu' );
			await expect( formatPanel ).toBeVisible();
			const formatPanelSurface = page.locator(
				'.cortext-format-submenu__panel'
			);
			const formatPanelBox = await formatPanelSurface.boundingBox();
			expect( formatItemBox ).not.toBeNull();
			expect( formatPanelBox ).not.toBeNull();
			// `boundingBox()` puts both rects in page coordinates. The detail
			// panel sits at the right edge, so Format and its flyout should open
			// to the left.
			expect(
				formatPanelBox.x + formatPanelBox.width
			).toBeLessThanOrEqual( formatItemBox.x + 2 );
			await formatPanel
				.getByRole( 'button', { name: /Number format/ } )
				.click();
			const numberFormatFlyout = page.locator(
				'.cortext-format-submenu__flyout'
			);
			await expect( numberFormatFlyout ).toBeVisible();
			const numberFormatFlyoutBox =
				await numberFormatFlyout.boundingBox();
			expect( numberFormatFlyoutBox ).not.toBeNull();
			expect(
				numberFormatFlyoutBox.x + numberFormatFlyoutBox.width
			).toBeLessThanOrEqual( formatPanelBox.x + 2 );
			await numberFormatFlyout
				.getByRole( 'menuitemradio', {
					name: 'Number with commas',
				} )
				.click();
			await expect
				.poll( async () => {
					const updatedField = await requestUtils.rest( {
						path: `/wp/v2/crtxt_fields/${ fixture.yearField.id }`,
						params: { context: 'edit' },
					} );
					return updatedField?.meta?.number_format ?? '';
				} )
				.toContain( 'comma' );
			await expect(
				detailCanvas.getByRole( 'textbox', {
					name: 'Year',
					exact: true,
				} )
			).toHaveValue( '1,969' );
			await expect(
				page.getByRole( 'menuitem', {
					name: /Change type/,
				} )
			).toBeVisible();
			await page.keyboard.press( 'Escape' );
			const tagsLabel = detailCanvas
				.locator(
					'.cortext-row-detail__properties--rows .cortext-row-detail__property-label'
				)
				.filter( { hasText: 'Tags' } );
			await expect( tagsLabel ).toBeVisible();
			// Who created and edited the row is behind a clock in the peek
			// toolbar, not in the properties.
			await expect(
				page
					.locator( '.cortext-row-detail__toolbar' )
					.getByRole( 'button', { name: /^(Created|Edited) / } )
			).toBeVisible();
			await expect(
				detailCanvas
					.locator( '.cortext-row-detail__property-label' )
					.filter( { hasText: /^(Created|Last edited)/ } )
			).toHaveCount( 0 );
			const tagsLabelButton = detailCanvas.getByRole( 'button', {
				name: 'Configure Tags property',
			} );
			await expect( tagsLabelButton ).toHaveCSS( 'cursor', 'pointer' );
			await tagsLabelButton.click();
			await expect(
				page.getByRole( 'menuitem', {
					name: 'Edit options…',
				} )
			).toBeVisible();
			await expect(
				page.getByRole( 'menuitem', {
					name: /Change type/,
				} )
			).toBeVisible();
			await page.keyboard.press( 'Escape' );
			const tagsTrigger = detailCanvas.getByRole( 'button', {
				name: 'Tags',
				exact: true,
			} );
			await expect(
				tagsTrigger.locator( '.cortext-chips > .cortext-chip' )
			).toHaveText( [ 'Research', 'Data' ] );
			await tagsTrigger.click();
			const optionsPopover = page.locator(
				'.cortext-edit-options-popover'
			);
			await expect( optionsPopover ).toBeVisible();
			await expect(
				optionsPopover.locator( '.cortext-chip' ).filter( {
					hasText: 'Research',
				} )
			).toHaveCount( 2 );
			// There is no chrome heading to click anymore; Escape closes the
			// popover without touching the editor selection.
			await page.keyboard.press( 'Escape' );
			await expect( optionsPopover ).toBeHidden();
			// Pin so the side peek survives row navigation; unpinned peeks
			// dismiss on certain interactions and the navigation assertions
			// below would race against the dialog closing.
			await detail.getByRole( 'button', { name: 'Pin' } ).click();
			await expect(
				detail.getByRole( 'button', { name: 'Unpin' } )
			).toBeVisible();
			await startSidePeekShellStabilityLog( page );

			const delayedSecondRowPattern = new RegExp(
				`/wp-json/wp/v2/crtxt_documents/${ fixture.secondEntry.id }(\\?|$)`
			);
			const delaySecondRow = async ( route ) => {
				await page.waitForTimeout( 350 );
				try {
					await route.continue();
				} catch {
					// Route may already be handled if the navigation moved on
					// before the timeout elapsed. The assertions below verify
					// what matters either way.
				}
			};
			await page.route( delayedSecondRowPattern, delaySecondRow );
			// Record any spinner while the next row loads; the current row
			// should stay on screen instead.
			await detail.evaluate( ( element ) => {
				window.cortextE2eSpinnerSeen = false;
				window.cortextE2eSpinnerObserver = new window.MutationObserver(
					() => {
						if ( element.querySelector( '.components-spinner' ) ) {
							window.cortextE2eSpinnerSeen = true;
						}
					}
				);
				window.cortextE2eSpinnerObserver.observe( element, {
					childList: true,
					subtree: true,
				} );
			} );
			await detail.getByRole( 'button', { name: 'Next' } ).click();
			// Side and modal panes are local React state, not URL state,
			// so verify the navigation via the detail title rather than ?row.
			await expect( detailTitle ).toHaveText( 'Kindred' );
			expect(
				await page.evaluate( () => {
					window.cortextE2eSpinnerObserver.disconnect();
					return window.cortextE2eSpinnerSeen;
				} )
			).toBe( false );
			// Same collection, same fields, so Tags should still be present.
			await expect(
				detailCanvas
					.locator(
						'.cortext-row-detail__properties--rows .cortext-row-detail__property-label'
					)
					.filter( { hasText: 'Tags' } )
			).toBeVisible();
			await page.unroute( delayedSecondRowPattern, delaySecondRow );
			await detail.getByRole( 'button', { name: 'Previous' } ).click();
			await expect( detailTitle ).toHaveText(
				'The Left Hand of Darkness'
			);
			await expectSidePeekShellStayedOpen( page );
			// Side and modal panes are local React state, not URL state, so
			// browser Back/Forward doesn't navigate between rows anymore.
			// The Previous / Next buttons above already cover that.

			// Collapsing properties keeps the block selectable as a stub.
			const propertiesSlot = detailCanvas.locator(
				'.cortext-document-properties'
			);
			// The properties block also exposes a collapse/expand toolbar
			// button. Scope to the row-detail toolbar so the locator stays
			// unambiguous regardless of editor selection.
			const rowDetailToolbar = detail.getByRole( 'toolbar', {
				name: 'Detail tools',
			} );
			await rowDetailToolbar
				.getByRole( 'button', { name: 'Collapse properties' } )
				.click();
			await expect( detailTitle ).toBeVisible();
			await expect( propertiesSlot ).toHaveClass(
				/cortext-document-properties--collapsed/
			);
			await expect(
				rowDetailToolbar.getByRole( 'button', {
					name: 'Expand properties',
				} )
			).toBeVisible();
			await rowDetailToolbar
				.getByRole( 'button', { name: 'Expand properties' } )
				.click();
			await expect( propertiesSlot ).toBeVisible();
			await expect( propertiesSlot ).not.toHaveClass(
				/cortext-document-properties--collapsed/
			);

			// Title edits live in the iframe title block; Author and Year still
			// cover the row-property save path.
			await detailCanvas
				.getByRole( 'textbox', { name: 'Author', exact: true } )
				.fill( 'Octavia Butler' );
			await expect( tableDataCells( firstRow ).nth( 1 ) ).toContainText(
				'Octavia Butler'
			);
			const yearProperty = detailCanvas.getByRole( 'textbox', {
				name: 'Year',
				exact: true,
			} );
			await yearProperty.click();
			await expect( yearProperty ).toBeFocused();
			await yearProperty.press( 'ControlOrMeta+A' );
			await yearProperty.press( 'Backspace' );
			await yearProperty.pressSequentially( '20a6' );
			await expect( yearProperty ).toHaveValue( '206' );
			await yearProperty.press( 'ControlOrMeta+A' );
			await yearProperty.press( 'Backspace' );
			await yearProperty.pressSequentially( '2026' );

			await expect(
				detail.getByRole( 'button', { name: 'Center peek' } )
			).toBeVisible();
			await expect(
				detail.getByRole( 'button', { name: 'Full screen' } )
			).toBeVisible();
			await expect(
				detail.getByRole( 'button', { name: 'Change layout' } )
			).toHaveCount( 0 );
			await detail.getByRole( 'button', { name: 'Center peek' } ).click();
			const modalDetail = page.locator( '.cortext-row-detail--modal' );
			await expect( modalDetail ).toBeVisible();
			await expect(
				modalDetail.getByRole( 'button', { name: 'Center peek' } )
			).toHaveCount( 0 );
			await expect(
				modalDetail.getByRole( 'button', { name: 'Side peek' } )
			).toBeVisible();
			await expect(
				modalDetail.getByRole( 'button', { name: 'Full screen' } )
			).toBeVisible();
			await modalDetail
				.getByRole( 'button', { name: 'Full screen' } )
				.click();
			await expect( detail ).toBeHidden();
			await expect(
				page
					.getByRole( 'navigation', { name: 'Breadcrumb' } )
					.getByText( 'The Left Hand of Darkness' )
			).toBeVisible();

			await page
				.getByRole( 'navigation', { name: 'Breadcrumb' } )
				.getByRole( 'button', {
					name: fixture.collection.title.raw,
					exact: true,
				} )
				.click();
			await expect
				.poll( () => new URL( page.url() ).searchParams.get( 'row' ) )
				.toBeNull();
			// The breadcrumb's collection link navigates to the collection's
			// own canvas. Full-page collections now render inside the
			// BlockCanvas iframe, so the row trigger lives there too.
			const collectionCanvas = page.frameLocator(
				'[name="editor-canvas"]'
			);
			await expect(
				collectionCanvas.getByRole( 'button', { name: 'Open' } ).first()
			).toBeAttached();

			await expect
				.poll( async () => {
					const row = await requestUtils.rest( {
						path: `/wp/v2/crtxt_documents/${ fixture.entry.id }`,
						params: { context: 'edit' },
					} );
					return {
						title: row.title.raw,
						author: row.meta[ `field-${ fixture.field.id }` ],
						year: row.meta[ `field-${ fixture.yearField.id }` ],
					};
				} )
				.toEqual( {
					title: 'The Left Hand of Darkness',
					author: 'Octavia Butler',
					year: 2026,
				} );

			await page.evaluate( async () => {
				await window.wp.data.dispatch( 'core/editor' ).savePost();
			} );
			await page.waitForFunction(
				() => ! window.wp.data.select( 'core/editor' ).isSavingPost()
			);

			const saved = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ fixture.page.id }`,
				params: { context: 'edit' },
			} );
			// The last side or modal choice is kept; Full is a one-off jump.
			expect( saved.content.raw ).toContain( '"rowDetailMode":"modal"' );
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.secondEntry &&
					`/wp/v2/crtxt_documents/${ fixture.secondEntry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.tagsField &&
					`/wp/v2/crtxt_fields/${ fixture.tagsField.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.yearField &&
					`/wp/v2/crtxt_fields/${ fixture.yearField.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'seeds the first empty row body block below row properties', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createCollectionFixture( requestUtils )
			);

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Empty row body prompt page',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page
				.getByRole( 'region', { name: 'Content' } )
				.frameLocator( 'iframe[name="editor-canvas"]' );
			const firstRow = canvas
				.locator( '.cortext-data-view tbody tr' )
				.first();
			const openRowButton = canvas
				.locator( '.cortext-title-cell__open' )
				.first();
			await firstRow.hover();
			await openRowButton.click();

			const detail = page.getByRole( 'dialog', {
				name: 'Detail',
			} );
			await expect( detail ).toBeVisible();

			const detailCanvas = activeRowDetailCanvas( detail );
			const propertiesSlot = detailCanvas.locator(
				'.cortext-document-properties'
			);
			const bodyParagraph = detailCanvas
				.locator( '[data-type="core/paragraph"]' )
				.first();
			const appender = detailCanvas.locator(
				'.block-editor-default-block-appender.has-visible-prompt'
			);

			await expect( propertiesSlot ).toBeVisible();
			await expect( bodyParagraph ).toBeVisible();
			await expect( appender ).toHaveCount( 0 );
			await expect
				.poll( async () => {
					const [ propertiesBox, paragraphBox ] = await Promise.all( [
						propertiesSlot.boundingBox(),
						bodyParagraph.boundingBox(),
					] );
					if ( ! propertiesBox || ! paragraphBox ) {
						return false;
					}
					return (
						paragraphBox.y >=
						propertiesBox.y + propertiesBox.height - 2
					);
				} )
				.toBe( true );

			await bodyParagraph.click();
			await expect(
				detailCanvas.locator( '[data-type="core/paragraph"]' )
			).toHaveCount( 1 );
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'renders typed cells for url, checkbox, number, select, and multiselect', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = { fieldIds: [] };

		try {
			const suffix = Date.now().toString( 36 ).slice( -4 );

			fixture.collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `Typed cells ${ suffix }`,
					status: 'private',
				},
			} );

			const createField = async ( title, type, options ) => {
				const data = { title, type };
				if ( options ) {
					data.options = options;
				}
				const field = await requestUtils.rest( {
					method: 'POST',
					path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
					data,
				} );
				fixture.fieldIds.push( field.id );
				return field;
			};

			const urlField = await createField( 'Homepage', 'url' );
			const checkField = await createField( 'Done', 'checkbox' );
			const numberField = await createField( 'Score', 'number' );
			const selectField = await createField( 'Status', 'select', [
				{ value: 'open', label: 'Open', color: '#ffe2dd' },
				{ value: 'closed', label: 'Closed', color: '#e8e8e7' },
			] );
			const tagsField = await createField( 'Tags', 'multiselect', [
				{ value: 'a', label: 'Alpha', color: '#ddebf1' },
				{ value: 'b', label: 'Beta', color: '#ddedea' },
			] );

			fixture.entry = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Sample row',
					status: 'private',
					cortext_trait: fixture.collection.id,
					meta: {
						[ `field-${ urlField.id }` ]:
							'https://example.invalid/welcome',
						[ `field-${ checkField.id }` ]: true,
						[ `field-${ numberField.id }` ]: 12.5,
						[ `field-${ selectField.id }` ]: 'open',
						[ `field-${ tagsField.id }` ]: [ 'a', 'b' ],
					},
				},
			} );

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Typed cell rendering page',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						fields: [
							'title',
							`field-${ urlField.id }`,
							`field-${ checkField.id }`,
							`field-${ numberField.id }`,
							`field-${ selectField.id }`,
							`field-${ tagsField.id }`,
						],
					} ),
				},
			} );

			const titleRequests = [];
			page.on( 'request', ( request ) => {
				if (
					/url-titles|url-details/.test(
						decodeURIComponent( request.url() )
					)
				) {
					titleRequests.push( request.url() );
				}
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			await expect( canvas.getByText( 'Sample row' ) ).toBeVisible();

			const link = canvas.getByRole( 'link', {
				name: 'example.invalid/welcome',
			} );
			await expect( link ).toBeVisible();
			await expect( link ).toHaveAttribute(
				'href',
				'https://example.invalid/welcome'
			);
			await expect( link ).toHaveAttribute( 'target', '_blank' );
			await expect( link ).toHaveAttribute(
				'rel',
				'noopener noreferrer'
			);

			await expect( canvas.getByText( '12.5' ) ).toBeVisible();

			const table = canvas.locator( '.dataviews-view-table' );
			const firstRow = table.locator( 'tbody > tr' ).first();

			const statusChip = tableDataCells( firstRow )
				.nth( 4 )
				.locator( '.cortext-chip', { hasText: 'Open' } );
			await expect( statusChip ).toBeVisible();
			await expect( statusChip ).toHaveCSS( 'cursor', 'pointer' );
			await expect( statusChip ).toHaveClass( /cortext-chip/ );
			await expect( statusChip ).not.toHaveClass(
				/cortext-chip--neutral/
			);
			const statusChipGeometry = await statusChip.evaluate( ( chip ) => {
				const shell = chip.closest( '.cortext-editable-cell__shell' );
				const chipRect = chip.getBoundingClientRect();
				const shellRect = shell.getBoundingClientRect();

				return {
					chipWidth: chipRect.width,
					shellWidth: shellRect.width,
				};
			} );
			expect( statusChipGeometry.chipWidth ).toBeLessThan(
				statusChipGeometry.shellWidth - 8
			);

			const tagAlpha = canvas.getByText( 'Alpha', { exact: true } );
			const tagBeta = canvas.getByText( 'Beta', { exact: true } );
			await expect( tagAlpha ).toHaveClass( /cortext-chip/ );
			await expect( tagBeta ).toHaveClass( /cortext-chip/ );

			const checkbox = canvas
				.locator( '.cortext-cell-checkbox input[type="checkbox"]' )
				.first();
			await expect( checkbox ).toBeChecked();

			// The link has no title, and seeing it didn't make the site read
			// its page.
			expect( titleRequests ).toEqual( [] );
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			for ( const fieldId of fixture.fieldIds ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_fields/${ fieldId }`
				);
			}
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'follows links in editable cells instead of editing them', async ( {
		admin,
		context,
		page,
		requestUtils,
	} ) => {
		const fixture = { fieldIds: [] };

		try {
			const suffix = Date.now().toString( 36 ).slice( -4 );
			const createCollection = ( title ) =>
				requestUtils.rest( {
					method: 'POST',
					path: '/wp/v2/crtxt_documents',
					data: { title, status: 'private' },
				} );
			fixture.collection = await createCollection(
				`Cell links ${ suffix }`
			);
			fixture.relatedCollection = await createCollection(
				`Cell link targets ${ suffix }`
			);

			const urlField = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
				data: { title: 'Homepage', type: 'url' },
			} );
			fixture.fieldIds.push( urlField.id );
			// A document becomes a relation target once it has a property.
			const relatedField = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ fixture.relatedCollection.id }/fields`,
				data: { title: 'Name', type: 'text' },
			} );
			fixture.fieldIds.push( relatedField.id );
			const relationField = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
				data: {
					title: 'Mentor',
					type: 'relation',
					related_collection_id: fixture.relatedCollection.id,
					relation_multiple: true,
				},
			} );
			fixture.fieldIds.push( relationField.id );
			const relationFieldRecord = await requestUtils.rest( {
				path: `/wp/v2/crtxt_fields/${ relationField.id }?context=edit`,
			} );
			if ( relationFieldRecord?.meta?.relation_reverse_field_id ) {
				fixture.fieldIds.push(
					relationFieldRecord.meta.relation_reverse_field_id
				);
			}

			fixture.relatedRow = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Ada Lovelace',
					status: 'private',
					cortext_trait: fixture.relatedCollection.id,
				},
			} );
			fixture.entry = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Linked row',
					status: 'private',
					cortext_trait: fixture.collection.id,
					meta: {
						[ `field-${ urlField.id }` ]:
							'https://example.invalid/welcome',
						[ `field-${ relationField.id }` ]: [
							fixture.relatedRow.id,
						],
					},
				},
			} );

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Cell links page',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						fields: [
							'title',
							`field-${ urlField.id }`,
							`field-${ relationField.id }`,
						],
					} ),
				},
			} );

			await context.route( 'https://example.invalid/**', ( route ) =>
				route.fulfill( { status: 200, body: 'external' } )
			);

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			// The peek mounts a second editor canvas.
			const canvas = page
				.frameLocator( '[name="editor-canvas"]' )
				.first();
			await expect( canvas.getByText( 'Linked row' ) ).toBeVisible();
			const editingCell = canvas.locator(
				'.cortext-editable-cell--editing'
			);

			const popupPromise = context.waitForEvent( 'page' );
			await canvas
				.getByRole( 'link', { name: 'example.invalid/welcome' } )
				.click();
			const popup = await popupPromise;
			expect( popup.url() ).toBe( 'https://example.invalid/welcome' );
			await popup.close();
			await expect( editingCell ).toHaveCount( 0 );

			const chip = canvas.getByRole( 'link', { name: 'Ada Lovelace' } );
			const tabPromise = context.waitForEvent( 'page' );
			await chip.click( { modifiers: [ 'ControlOrMeta' ] } );
			const tab = await tabPromise;
			await expect
				.poll( () =>
					new URL( tab.url() ).searchParams.get( 'collectionRow' )
				)
				.toBe( String( fixture.relatedRow.id ) );
			await tab.close();
			await expect( editingCell ).toHaveCount( 0 );

			await chip.click();
			const detail = page.getByRole( 'dialog', { name: 'Detail' } );
			await expect( detail ).toBeVisible();
			await expect(
				detail
					.frameLocator( '[name="editor-canvas"]' )
					.getByText( 'Ada Lovelace', { exact: true } )
			).toBeVisible();
			await expect( editingCell ).toHaveCount( 0 );
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.relatedRow &&
					`/wp/v2/crtxt_documents/${ fixture.relatedRow.id }`
			);
			for ( const fieldId of fixture.fieldIds ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_fields/${ fieldId }`
				);
			}
			for ( const collection of [
				fixture.collection,
				fixture.relatedCollection,
			] ) {
				await deleteIfCreated(
					requestUtils,
					collection && `/wp/v2/crtxt_documents/${ collection.id }`
				);
			}
		}
	} );

	test( 'opens, removes and reorders files in a files cell', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = { fieldIds: [], media: [] };

		try {
			const suffix = Date.now().toString( 36 ).slice( -4 );
			const first = await uploadCoverMedia(
				requestUtils,
				`files-first-${ suffix }.png`
			);
			const second = await uploadCoverMedia(
				requestUtils,
				`files-second-${ suffix }.png`
			);
			const third = await uploadCoverMedia(
				requestUtils,
				`files-third-${ suffix }.png`
			);
			fixture.media.push( first, second, third );

			fixture.collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: { title: `Files cells ${ suffix }`, status: 'private' },
			} );
			const filesField = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
				data: { title: 'Scans', type: 'files' },
			} );
			fixture.fieldIds.push( filesField.id );
			const metaKey = `field-${ filesField.id }`;

			fixture.entry = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Scanned row',
					status: 'private',
					cortext_trait: fixture.collection.id,
					meta: { [ metaKey ]: [ first.id, second.id, third.id ] },
				},
			} );

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Files cell page',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						fields: [ 'title', metaKey ],
					} ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);
			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			const cell = tableDataCells(
				canvas.locator( '.dataviews-view-table tbody > tr' ).first()
			).nth( 1 );
			await expect(
				cell.locator( '.cortext-files__thumbnail' )
			).toHaveCount( 3 );

			const savedIds = async () => {
				const row = await requestUtils.rest( {
					path: `/wp/v2/crtxt_documents/${ fixture.entry.id }`,
					params: { context: 'edit' },
				} );
				return row.meta[ metaKey ];
			};

			await cell.getByRole( 'button', { name: 'Scans' } ).click();
			const editor = page.locator( '.cortext-files-edit' );
			await expect( editor ).toBeVisible();

			const opened = page.waitForEvent( 'popup' );
			await editor
				.getByRole( 'link', {
					name: `Open files-first-${ suffix }.png`,
				} )
				.click();
			const tab = await opened;
			await expect( tab ).toHaveURL( first.source_url );
			await tab.close();
			await expect( editor ).toBeVisible();

			await editor
				.locator( '.cortext-files-edit__remove' )
				.nth( 1 )
				.click();
			await expect(
				editor.locator( '.cortext-files-edit__item' )
			).toHaveCount( 2 );
			await expect.poll( savedIds ).toEqual( [ first.id, third.id ] );

			const handles = editor.locator( '.cortext-files-edit__handle' );
			const from = await handles.first().boundingBox();
			const to = await handles.nth( 1 ).boundingBox();
			await page.mouse.move(
				from.x + from.width / 2,
				from.y + from.height / 2
			);
			await page.mouse.down();
			await page.mouse.move( to.x + to.width / 2, to.y + to.height / 2, {
				steps: 10,
			} );
			await page.mouse.move( to.x + to.width - 2, to.y + to.height / 2, {
				steps: 5,
			} );
			// The file's place shows the drop outline under its lifted copy.
			await expect(
				editor.locator(
					'.cortext-files-edit__item.cortext-drop-placeholder--card'
				)
			).toHaveCount( 1 );
			await expect(
				page.locator( '.cortext-files-edit__drag-copy' )
			).toHaveCount( 1 );
			await page.mouse.up();
			await expect.poll( savedIds ).toEqual( [ third.id, first.id ] );

			// Without a mouse: Space picks the tile up, an arrow moves it and
			// Space drops it, with the popover still open. Each key waits
			// for what the screen reader hears.
			const thirdHandle = editor.getByRole( 'button', {
				name: `Reorder files-third-${ suffix }.png`,
			} );
			await thirdHandle.focus();
			await page.keyboard.press( 'Space' );
			await expect(
				page.getByRole( 'status' ).filter( { hasText: 'Picked up' } )
			).toBeAttached();
			await page.keyboard.press( 'ArrowRight' );
			await expect(
				page.getByRole( 'status' ).filter( { hasText: ' is over ' } )
			).toBeAttached();
			await page.keyboard.press( 'Space' );
			await expect.poll( savedIds ).toEqual( [ first.id, third.id ] );
			await expect( editor ).toBeVisible();
			await expect( thirdHandle ).toBeFocused();

			await page.keyboard.press( 'Escape' );
			await page.reload();
			await expect(
				tableDataCells(
					page
						.frameLocator( '[name="editor-canvas"]' )
						.locator( '.dataviews-view-table tbody > tr' )
						.first()
				)
					.nth( 1 )
					.locator( '.cortext-files__thumbnail' )
			).toHaveCount( 2 );
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			for ( const fieldId of fixture.fieldIds ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_fields/${ fieldId }`
				);
			}
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
			for ( const media of fixture.media ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/media/${ media.id }`
				);
			}
		}
	} );

	test( "uses a files property's first image as the card preview", async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = { fieldIds: [], media: [] };

		try {
			const suffix = Date.now().toString( 36 ).slice( -4 );
			const scan = await uploadCoverMedia(
				requestUtils,
				`card-scan-${ suffix }.png`,
				WIDE_COVER_PNG
			);
			fixture.media.push( scan );

			fixture.collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: { title: `Card preview ${ suffix }`, status: 'private' },
			} );
			const filesField = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
				data: { title: 'Scans', type: 'files' },
			} );
			fixture.fieldIds.push( filesField.id );

			fixture.entry = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Card row',
					status: 'private',
					cortext_trait: fixture.collection.id,
					meta: { [ `field-${ filesField.id }` ]: [ scan.id ] },
				},
			} );

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Card preview page',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						type: 'grid',
						mediaField: 'cover',
						fields: [ 'title' ],
					} ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);
			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			const card = canvas
				.locator( '.dataviews-view-grid__card' )
				.filter( { hasText: 'Card row' } );
			await expect( card ).toBeVisible();
			await expect(
				card.locator( '.dataviews-view-grid__media img' )
			).toHaveCount( 0 );

			await canvas
				.getByRole( 'button', { name: 'Card preview' } )
				.click();
			await page.getByRole( 'menuitemradio', { name: 'Scans' } ).click();

			await expect(
				card.locator( '.dataviews-view-grid__media img' )
			).toHaveAttribute( 'src', /card-scan-/ );
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			for ( const fieldId of fixture.fieldIds ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_fields/${ fieldId }`
				);
			}
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
			for ( const media of fixture.media ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/media/${ media.id }`
				);
			}
		}
	} );
	test( 'navigates the field format panel from the column menu with keyboard', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			const suffix = Date.now().toString( 36 ).slice( -4 );

			fixture.collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `Format keyboard ${ suffix }`,
					status: 'private',
				},
			} );

			fixture.field = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
				data: {
					title: 'Score',
					type: 'number',
				},
			} );

			fixture.entry = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Keyboard row',
					status: 'private',
					cortext_trait: fixture.collection.id,
					meta: {
						[ `field-${ fixture.field.id }` ]: 12.5,
					},
				},
			} );

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Format keyboard page',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						fields: [ 'title', `field-${ fixture.field.id }` ],
					} ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			const scoreHeader = canvas.getByRole( 'columnheader', {
				name: /Score/,
			} );
			const scoreButton = scoreHeader
				.getByRole( 'button', { name: 'Score' } )
				.filter( { hasText: 'Score' } );

			await expect( scoreButton ).toBeVisible();
			await scoreButton.focus();
			await scoreButton.press( 'Enter' );

			const renameItem = page.getByRole( 'menuitem', {
				name: 'Rename',
			} );
			const editFieldItem = page.getByRole( 'menuitem', {
				name: 'Format',
			} );
			await expect( renameItem ).toBeFocused();

			// Type-ahead: Format is the only item that starts with F.
			await page.keyboard.press( 'f' );
			await expect( editFieldItem ).toBeFocused();

			await page.keyboard.press( 'ArrowRight' );
			const formatPanel = page.locator( '.cortext-format-submenu' );
			const numberFormatRow = formatPanel.getByRole( 'button', {
				name: /Number format/,
			} );
			await expect( numberFormatRow ).toBeFocused();

			await page.keyboard.press( 'ArrowRight' );
			const numberFormatFlyout = page.locator(
				'.cortext-format-submenu__flyout'
			);
			const plainNumberOption = numberFormatFlyout.getByRole(
				'menuitemradio',
				{
					name: 'Number',
					exact: true,
				}
			);
			await expect( plainNumberOption ).toBeFocused();

			await page.keyboard.press( 'ArrowDown' );
			await expect(
				numberFormatFlyout.getByRole( 'menuitemradio', {
					name: 'Number with commas',
				} )
			).toBeFocused();

			await page.keyboard.press( 'ArrowLeft' );
			await expect( numberFormatFlyout ).toHaveCount( 0 );
			await expect( numberFormatRow ).toBeFocused();

			const decimalPlacesRow = formatPanel.getByRole( 'button', {
				name: /Decimal places/,
			} );

			await page.keyboard.press( 'ArrowDown' );
			await expect( decimalPlacesRow ).toBeFocused();

			await page.keyboard.press( 'ArrowUp' );
			await expect( numberFormatRow ).toBeFocused();

			await page.keyboard.press( 'ArrowDown' );
			await expect( decimalPlacesRow ).toBeFocused();

			await page.keyboard.press( 'ArrowLeft' );
			await expect( formatPanel ).toHaveCount( 0 );
			await expect( editFieldItem ).toBeFocused();
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'renders system field columns as read-only when visible', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			const suffix = Date.now().toString( 36 ).slice( -4 );

			fixture.collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `System fields ${ suffix }`,
					status: 'private',
				},
			} );

			fixture.field = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
				data: {
					title: 'Note',
					type: 'text',
				},
			} );

			fixture.entry = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Sample row',
					status: 'private',
					cortext_trait: fixture.collection.id,
					meta: {
						[ `field-${ fixture.field.id }` ]: 'a note',
					},
				},
			} );

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'System field page',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						fields: [
							'title',
							'created_at',
							'created_by',
							'modified_at',
							'modified_by',
						],
					} ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			await expect( canvas.getByText( 'Sample row' ) ).toBeVisible();

			const readOnlyCells = canvas.locator(
				'.cortext-data-view td .cortext-cell-readonly'
			);
			// One row, four system columns; the title cell stays editable.
			await expect( readOnlyCells ).toHaveCount( 4 );

			const createdByCell = readOnlyCells.nth( 1 );
			await expect( createdByCell ).not.toHaveText( '' );

			await createdByCell.click();
			await expect(
				canvas.locator( '.cortext-editable-cell--editing' )
			).toHaveCount( 0 );
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'global search filters rows by searchable text fields', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createCollectionFixture( requestUtils )
			);

			fixture.entry2 = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Dune',
					status: 'private',
					cortext_trait: fixture.collection.id,
					meta: {
						[ `field-${ fixture.field.id }` ]: 'Frank Herbert',
					},
				},
			} );

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Global search test page',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			await expect( canvas.getByText( 'Dune' ) ).toBeVisible();

			await canvas
				.locator( '.cortext-data-view' )
				.getByRole( 'searchbox' )
				.fill( 'Le Guin' );

			await expect(
				canvas.getByText( 'The Left Hand of Darkness' )
			).toBeVisible();
			await expect(
				canvas.getByText( 'Ursula K. Le Guin' )
			).toBeVisible();

			await expect( canvas.getByText( 'Dune' ) ).toBeHidden();
			await expect( canvas.getByText( 'Frank Herbert' ) ).toBeHidden();
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry2 &&
					`/wp/v2/crtxt_documents/${ fixture.entry2.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'selects table footer calculations and persists them in the block view', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createCalculationFixture( requestUtils )
			);
			const pageKey = `field-${ fixture.fields.pages.id }`;
			const statusKey = `field-${ fixture.fields.status.id }`;
			const dueKey = `field-${ fixture.fields.due.id }`;
			const doneKey = `field-${ fixture.fields.done.id }`;

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Table calculations persistence page',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						fields: [
							'title',
							pageKey,
							statusKey,
							dueKey,
							doneKey,
						],
					} ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			await expect( canvas.getByText( 'Pages' ) ).toBeVisible();
			const footer = canvas.locator( 'tfoot.cortext-table-calculations' );
			const footerCells = tableFooterDataCells( footer );
			await expect( footer ).toHaveCount( 0 );
			const openColumnDropdown = async ( scope, name ) => {
				const button = scope
					.getByRole( 'button', { name } )
					.filter( { hasText: name } );
				await button.dispatchEvent( 'click' );
			};
			const clickMenuItem = async ( name ) => {
				for ( const role of [ 'menuitem', 'menuitemradio' ] ) {
					try {
						await page
							.getByRole( role, { name, exact: true } )
							.click( { timeout: 500 } );
						return;
					} catch {}
				}
				await page
					.locator( '[role="menuitem"], [role="menuitemradio"]' )
					.filter( {
						has: page.getByText( name, { exact: true } ),
					} )
					.first()
					.click();
			};

			await openColumnDropdown(
				canvas.getByRole( 'columnheader', { name: /Pages/ } ),
				'Pages'
			);
			await clickMenuItem( 'Calculate' );
			await clickMenuItem( 'Math' );
			await clickMenuItem( 'Sum' );
			await expect( footer ).toHaveCount( 1 );
			await expect( footerCells.nth( 1 ) ).toContainText( 'Sum' );
			await expect( footerCells.nth( 1 ) ).toContainText( '60' );
			await expect
				.poll( async () => {
					const cell = await footerCells.nth( 1 ).boundingBox();
					const button = await footerCells
						.nth( 1 )
						.locator( '.cortext-table-calculation__button' )
						.boundingBox();
					if ( ! cell || ! button ) {
						return false;
					}
					return button.width >= cell.width - 1;
				} )
				.toBe( true );
			await expect( footerCells.nth( 2 ) ).not.toContainText(
				'Calculate'
			);

			const emptyStatusCalculation = footerCells
				.nth( 2 )
				.locator( '.cortext-table-calculation__button' );
			await expect( emptyStatusCalculation ).toHaveAttribute(
				'data-empty-label',
				'Calculate'
			);
			await expect
				.poll( () =>
					emptyStatusCalculation.evaluate(
						( element ) =>
							window.getComputedStyle( element, '::before' )
								.opacity
					)
				)
				.toBe( '0' );
			await emptyStatusCalculation.hover();
			await expect
				.poll( () =>
					emptyStatusCalculation.evaluate(
						( element ) =>
							window.getComputedStyle( element, '::before' )
								.opacity
					)
				)
				.toBe( '1' );

			await openColumnDropdown(
				canvas.getByRole( 'columnheader', { name: /Status/ } ),
				'Status'
			);
			await clickMenuItem( 'Calculate' );
			await clickMenuItem( 'Count' );
			await clickMenuItem( 'Count unique values' );
			await expect( footerCells.nth( 2 ) ).toContainText( '3' );

			await footerCells
				.nth( 3 )
				.locator( '.cortext-table-calculation__button' )
				.click();
			await clickMenuItem( 'Math' );
			await clickMenuItem( 'Min' );
			await expect( footerCells.nth( 3 ) ).not.toContainText(
				'Calculate'
			);

			await footerCells
				.nth( 4 )
				.locator( '.cortext-table-calculation__button' )
				.click();
			await clickMenuItem( 'Count' );
			await clickMenuItem( 'Count all' );
			await expect( footerCells.nth( 4 ) ).toContainText( '3' );

			await page.evaluate( async () => {
				await window.wp.data.dispatch( 'core/editor' ).savePost();
			} );
			await page.waitForFunction(
				() => ! window.wp.data.select( 'core/editor' ).isSavingPost()
			);

			const saved = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ fixture.page.id }`,
				params: { context: 'edit' },
			} );
			expect( saved.content.raw ).toContain( '"calculations"' );
			expect( saved.content.raw ).toContain( `"${ pageKey }":"sum"` );
			expect( saved.content.raw ).toContain(
				`"${ statusKey }":"countUnique"`
			);
			expect( saved.content.raw ).toContain( `"${ dueKey }":"min"` );
			expect( saved.content.raw ).toContain( `"${ doneKey }":"count"` );

			await page.reload();
			await expect( footerCells.nth( 1 ) ).toContainText( 'Sum' );
			await expect( footerCells.nth( 1 ) ).toContainText( '60' );
		} finally {
			for ( const row of fixture.rows ?? [] ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_documents/${ row.id }`
				);
			}
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			for ( const field of Object.values( fixture.fields ?? {} ) ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_fields/${ field.id }`
				);
			}
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'calculates against filtered rows before pagination', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createCalculationFixture( requestUtils )
			);
			const pageKey = `field-${ fixture.fields.pages.id }`;

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Filtered calculation page',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						fields: [ 'title', pageKey ],
						filters: [
							{
								field: pageKey,
								operator: 'lessThan',
								value: 30,
							},
						],
						calculations: { [ pageKey ]: 'sum' },
						perPage: 1,
						page: 1,
					} ),
				},
			} );

			const rowRequestUrls = [];
			page.on( 'request', ( request ) => {
				const url = decodeURIComponent( request.url() );
				if (
					url.includes( '/cortext/v1/rows' ) &&
					url.includes( `trait=${ fixture.collection.id }` )
				) {
					rowRequestUrls.push( url );
				}
			} );
			const calculationRowRequestUrls = () =>
				rowRequestUrls.filter( ( url ) =>
					url.includes( `calculations[${ pageKey }]=sum` )
				);

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			await expect( canvas.getByText( 'Alpha Book' ) ).toBeVisible();
			await expect( canvas.getByText( 'Beta Book' ) ).toBeHidden();
			await expect( canvas.getByText( 'Gamma Book' ) ).toBeHidden();
			await expect(
				tableFooterDataCells(
					canvas.locator( 'tfoot.cortext-table-calculations' )
				).nth( 1 )
			).toContainText( '30' );
			await expect
				.poll( () => calculationRowRequestUrls().length )
				.toBeGreaterThan( 0 );
			expect(
				calculationRowRequestUrls().some( ( url ) =>
					url.includes( 'per_page=100' )
				)
			).toBe( false );
			expect(
				calculationRowRequestUrls().some( ( url ) =>
					url.includes( 'per_page=1' )
				)
			).toBe( true );

			await canvas.getByRole( 'button', { name: 'Next page' } ).click();
			await expect( canvas.getByText( 'Beta Book' ) ).toBeVisible();
			await expect( canvas.getByText( 'Alpha Book' ) ).toBeHidden();
			await expect(
				tableFooterDataCells(
					canvas.locator( 'tfoot.cortext-table-calculations' )
				).nth( 1 )
			).toContainText( '30' );
			await expect
				.poll( () =>
					calculationRowRequestUrls().some( ( url ) =>
						url.includes( 'page=2' )
					)
				)
				.toBe( true );
			expect(
				calculationRowRequestUrls().every( ( url ) =>
					url.includes( 'per_page=1' )
				)
			).toBe( true );
		} finally {
			for ( const row of fixture.rows ?? [] ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_documents/${ row.id }`
				);
			}
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			for ( const field of Object.values( fixture.fields ?? {} ) ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_fields/${ field.id }`
				);
			}
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'resizes a column via drag and persists the width across reload', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createCollectionFixture( requestUtils )
			);
			const fieldKey = `field-${ fixture.field.id }`;

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Column resize persistence page',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						fields: [ 'title', fieldKey ],
						layout: {
							density: 'compact',
							styles: {
								[ fieldKey ]: {
									width: 80,
									minWidth: 80,
									maxWidth: 80,
								},
							},
						},
					} ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			await expect( canvas.getByText( 'Author' ) ).toBeVisible();

			const table = canvas.locator( '.dataviews-view-table' );
			const header = tableDataHeaders( table ).nth( 1 );

			// Author is index 1 because the title is index 0. Drag the real
			// handle so the test covers its hit area.
			const resizer = header.locator( '.cortext-column-resizer' );
			await expect( resizer ).toBeAttached();
			const dragDelta = 160;
			const resizerBox = await resizer.boundingBox();
			expect( resizerBox ).not.toBeNull();
			const headerBox = await header.boundingBox();
			expect( headerBox ).not.toBeNull();
			// Start 6px into the next column to cover that side of the handle.
			const startX = headerBox.x + headerBox.width + 6;
			const startY = resizerBox.y + resizerBox.height / 2;
			await page.mouse.move( startX, startY );
			await page.mouse.down();
			await page.mouse.move( startX + 10, startY );
			await page.mouse.move( startX + dragDelta, startY );
			await page.mouse.up();

			const liveWidthTargets = await header.evaluate( ( headerEl ) => {
				const tableEl = headerEl.closest( '.dataviews-view-table' );
				const headerIndex = Array.from(
					headerEl.parentElement.children
				).indexOf( headerEl );
				const col =
					tableEl?.querySelectorAll(
						'colgroup > col:not(.dataviews-view-table__col-scroll-fade)'
					)[ headerIndex ] ?? null;
				const bodyCell =
					tableEl?.querySelector(
						`tbody > tr > *:nth-child(${ headerIndex + 1 })`
					) ?? null;
				const renderedWidth = Math.round(
					headerEl.getBoundingClientRect().width
				);

				return {
					bodyCellStyleWidth: bodyCell?.style.width ?? '',
					colStyleWidth: col?.style.width ?? '',
					headerStyleWidth: headerEl.style.width,
					renderedWidth,
				};
			} );
			expect( liveWidthTargets.headerStyleWidth ).toMatch( /^\d+px$/ );
			expect( liveWidthTargets.colStyleWidth ).toBe(
				liveWidthTargets.headerStyleWidth
			);
			expect( liveWidthTargets.bodyCellStyleWidth ).toBe(
				liveWidthTargets.headerStyleWidth
			);
			expect( liveWidthTargets.renderedWidth ).toBeGreaterThan( 80 );

			await page.evaluate( async () => {
				await window.wp.data.dispatch( 'core/editor' ).savePost();
			} );
			await page.waitForFunction(
				() => ! window.wp.data.select( 'core/editor' ).isSavingPost()
			);

			const saved = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ fixture.page.id }`,
				params: { context: 'edit' },
			} );

			expect( saved.content.raw ).toContain( '"styles"' );
			const widthMatch = saved.content.raw.match(
				new RegExp( `"${ fieldKey }":\\{[^}]*"width":(\\d+)` )
			);
			expect( widthMatch ).not.toBeNull();
			const persistedWidth = Number( widthMatch[ 1 ] );
			expect( persistedWidth ).toBeGreaterThan( 80 );
			expect( persistedWidth ).toBeLessThanOrEqual( 1200 );

			const maxWidthMatch = saved.content.raw.match(
				new RegExp( `"${ fieldKey }":\\{[^}]*"maxWidth":(\\d+)` )
			);
			expect( maxWidthMatch ).not.toBeNull();
			expect( Number( maxWidthMatch[ 1 ] ) ).toBe( 1200 );

			await page.reload();
			await expect( canvas.getByText( 'Author' ) ).toBeVisible();

			const renderedWidth = await tableDataHeaders( table )
				.nth( 1 )
				.evaluate( ( el ) => el.style.width );
			expect( renderedWidth ).toBe( `${ persistedWidth }px` );
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'resizes a full-page collection column saved with a fixed width', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createCollectionFixture( requestUtils )
			);
			const fieldKey = `field-${ fixture.field.id }`;

			await requestUtils.rest( {
				method: 'PUT',
				path: `/cortext/v1/collections/${ fixture.collection.id }/views`,
				data: {
					view_list: [
						{
							slug: 'default',
							title: 'Table',
							view: {
								type: 'table',
								fields: [ 'title', fieldKey ],
								layout: {
									density: 'compact',
									styles: {
										[ fieldKey ]: {
											width: 80,
											minWidth: 80,
											maxWidth: 80,
										},
									},
								},
							},
						},
					],
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.collection.slug }-${ fixture.collection.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.collection.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			await expect( canvas.getByText( 'Author' ) ).toBeVisible();

			const table = canvas.locator( '.dataviews-view-table' );
			const header = tableDataHeaders( table ).nth( 1 );
			const initialRenderedWidth = await header.evaluate(
				( el ) => el.getBoundingClientRect().width
			);
			expect( initialRenderedWidth ).toBeGreaterThanOrEqual( 80 );
			expect( initialRenderedWidth ).toBeLessThan( 100 );

			const resizer = header.locator( '.cortext-column-resizer' );
			await expect( resizer ).toBeAttached();
			const resizerBox = await resizer.boundingBox();
			expect( resizerBox ).not.toBeNull();
			const startX = resizerBox.x + resizerBox.width / 2;
			const startY = resizerBox.y + resizerBox.height / 2;
			await page.mouse.move( startX, startY );
			await page.mouse.down();
			await page.mouse.move( startX + 120, startY, { steps: 8 } );
			await page.mouse.up();

			await expect
				.poll( () =>
					header.evaluate(
						( el ) => el.getBoundingClientRect().width
					)
				)
				.toBeGreaterThan( initialRenderedWidth + 100 );

			// Full-page collections keep their views in collection meta, saved
			// through the collection views endpoint rather than post content.
			const storedStyle = async () => {
				const stored = await requestUtils.rest( {
					path: `/cortext/v1/collections/${ fixture.collection.id }/views`,
				} );
				return (
					firstNamedView( stored )?.layout?.styles?.[ fieldKey ] ?? {}
				);
			};
			await expect
				.poll( async () => ( await storedStyle() ).width ?? 0 )
				.toBeGreaterThan( 80 );
			expect( ( await storedStyle() ).maxWidth ).toBe( 1200 );
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'auto-sizes a column to content on resizer double click', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createCollectionFixture( requestUtils )
			);

			const fieldKey = `field-${ fixture.field.id }`;
			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Column auto-size page',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						fields: [ 'title', fieldKey ],
						layout: {
							density: 'compact',
							styles: {
								[ fieldKey ]: {
									width: 80,
									minWidth: 80,
									maxWidth: 80,
								},
							},
						},
					} ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			await expect( canvas.getByText( 'Author' ) ).toBeVisible();

			const table = canvas.locator( '.dataviews-view-table' );
			const header = tableDataHeaders( table ).nth( 1 );
			await expect( header ).toHaveAttribute( 'style', /width: 80px/ );

			const resizer = header.locator( '.cortext-column-resizer' );
			const box = await resizer.boundingBox();
			await page.mouse.dblclick(
				box.x + box.width / 2,
				box.y + box.height / 2
			);

			await expect
				.poll( async () =>
					header.evaluate(
						( el ) => Number.parseFloat( el.style.width ) || 0
					)
				)
				.toBeGreaterThan( 80 );

			const authorCell = tableDataCells(
				table.locator( 'tbody > tr' ).first()
			).nth( 1 );
			const overflow = await authorCell.evaluate( ( cell ) => {
				const wrapper = cell.querySelector(
					'.dataviews-view-table__cell-content-wrapper'
				);
				return wrapper.scrollWidth - wrapper.clientWidth;
			} );
			expect( overflow ).toBeLessThanOrEqual( 1 );
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'scrolls to the end after adding a table column', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createCalculationFixture( requestUtils )
			);
			const fieldKeys = Object.values( fixture.fields ).map(
				( field ) => `field-${ field.id }`
			);
			const wideColumnStyles = Object.fromEntries(
				fieldKeys.map( ( fieldKey ) => [
					fieldKey,
					{ width: 280, minWidth: 80, maxWidth: 1200 },
				] )
			);

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Add field scroll page',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						fields: [ 'title', ...fieldKeys ],
						layout: {
							density: 'compact',
							styles: wideColumnStyles,
						},
					} ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			await expect( canvas.getByText( 'Alpha Book' ) ).toBeVisible();

			const scroller = dataViewScroller( canvas );
			await scroller.evaluate( ( element ) => {
				element.scrollLeft = 0;
			} );

			const ghostAdd = canvas
				.locator( 'th' )
				.last()
				.getByRole( 'button', { name: 'Add property' } );
			await ghostAdd.click();
			const popover = page.locator(
				'.cortext-data-view-toolbar-popover'
			);
			await popover.getByLabel( 'Name' ).fill( 'Appendix' );
			await popover
				.getByRole( 'button', { name: 'Text', exact: true } )
				.click();

			const appendixHeader = canvas.getByRole( 'columnheader', {
				name: /Appendix/,
			} );
			await expect( appendixHeader ).toBeVisible();
			await expectColumnRevealed( appendixHeader, {
				requireScroll: true,
			} );
		} finally {
			for ( const row of fixture.rows ?? [] ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_documents/${ row.id }`
				);
			}
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteCollectionFields(
				requestUtils,
				fixture.collection?.id
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'ellipsis truncates narrow column headers without clipping focus rings', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = { fieldIds: [] };

		try {
			const suffix = Date.now().toString( 36 ).slice( -4 );

			fixture.collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `Header ellipsis ${ suffix }`,
					status: 'private',
				},
			} );

			const field = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
				data: {
					title: 'Done?',
					type: 'checkbox',
				},
			} );
			fixture.fieldIds.push( field.id );

			fixture.entry = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Header row',
					status: 'private',
					cortext_trait: fixture.collection.id,
					meta: { [ `field-${ field.id }` ]: true },
				},
			} );

			const fieldKey = `field-${ field.id }`;
			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Header ellipsis page',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						fields: [ 'title', fieldKey ],
						layout: {
							density: 'compact',
							styles: {
								[ fieldKey ]: {
									width: 32,
									minWidth: 32,
									maxWidth: 32,
								},
							},
						},
					} ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			const button = canvas
				.locator( '.dataviews-view-table-header-button:visible' )
				.nth( 1 );
			await button.focus();
			await expect( button ).toBeFocused();

			const headerState = await button.evaluate( ( el ) => {
				const span = el.querySelector( '.cortext-column-header-label' );
				const buttonRect = el.getBoundingClientRect();
				const spanRect = span.getBoundingClientRect();
				const styles = window.getComputedStyle( span );
				const buttonStyles = window.getComputedStyle( el );
				const outlineWidth = parseFloat( buttonStyles.outlineWidth );
				// How far the ring reaches past the button: nothing when it
				// is drawn inside it.
				const ringWidth = Math.max(
					0,
					outlineWidth + parseFloat( buttonStyles.outlineOffset )
				);
				// Any ancestor that clips overflow must leave room for
				// whatever of the focus outline reaches past the button.
				const clippedRingEdges = [];
				for (
					let ancestor = el.parentElement;
					ancestor && ancestor !== document.body;
					ancestor = ancestor.parentElement
				) {
					const ancestorStyles = window.getComputedStyle( ancestor );
					const rect = ancestor.getBoundingClientRect();
					if ( ancestorStyles.overflowX !== 'visible' ) {
						if ( buttonRect.left - ringWidth < rect.left ) {
							clippedRingEdges.push( 'left' );
						}
						if ( buttonRect.right + ringWidth > rect.right ) {
							clippedRingEdges.push( 'right' );
						}
					}
					if ( ancestorStyles.overflowY !== 'visible' ) {
						if ( buttonRect.top - ringWidth < rect.top ) {
							clippedRingEdges.push( 'top' );
						}
						if ( buttonRect.bottom + ringWidth > rect.bottom ) {
							clippedRingEdges.push( 'bottom' );
						}
					}
				}
				return {
					outlineWidth,
					clippedRingEdges,
					buttonLeft: buttonRect.left,
					buttonRight: buttonRect.right,
					spanLeft: spanRect.left,
					spanRight: spanRect.right,
					spanOverflow: styles.overflow,
					spanTextOverflow: styles.textOverflow,
					spanWhiteSpace: styles.whiteSpace,
				};
			} );

			const epsilon = 0.5;
			expect( headerState.outlineWidth ).toBeGreaterThan( 0 );
			expect( headerState.clippedRingEdges ).toEqual( [] );
			expect( headerState.spanOverflow ).toBe( 'hidden' );
			expect( headerState.spanTextOverflow ).toBe( 'ellipsis' );
			expect( headerState.spanWhiteSpace ).toBe( 'nowrap' );
			expect( headerState.spanLeft ).toBeGreaterThanOrEqual(
				headerState.buttonLeft - epsilon
			);
			expect( headerState.spanRight ).toBeLessThanOrEqual(
				headerState.buttonRight + epsilon
			);
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			for ( const fieldId of fixture.fieldIds ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_fields/${ fieldId }`
				);
			}
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'keeps wrapped multiselect chips inside a narrow resized column', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = { fieldIds: [] };

		const assertContained = async ( canvas ) => {
			const table = canvas.locator( '.dataviews-view-table' );
			const firstRow = table.locator( 'tbody > tr' ).first();
			const tagsHeader = tableDataHeaders( table ).nth( 1 );
			const tagsCell = tableDataCells( firstRow ).nth( 1 );
			const dueCell = tableDataCells( firstRow ).nth( 2 );

			await expect( tagsCell.locator( '.cortext-chip' ) ).toHaveCount(
				2
			);

			const tagsHeaderWidth = await tagsHeader.evaluate(
				( cell ) => cell.getBoundingClientRect().width
			);
			const geometry = await tagsCell.evaluate( ( cell ) => {
				const cellRect = cell.getBoundingClientRect();
				const chips = Array.from(
					cell.querySelectorAll( '.cortext-chip' )
				).map( ( chip ) => {
					const rect = chip.getBoundingClientRect();
					return {
						left: rect.left,
						right: rect.right,
						top: rect.top,
						bottom: rect.bottom,
					};
				} );
				const dueRect = cell.nextElementSibling.getBoundingClientRect();

				return {
					cell: {
						left: cellRect.left,
						right: cellRect.right,
					},
					due: {
						left: dueRect.left,
						right: dueRect.right,
					},
					chips,
				};
			} );
			const dueGeometry = await dueCell.evaluate( ( cell ) => {
				const cellRect = cell.getBoundingClientRect();
				const wrapper = cell.querySelector(
					'.dataviews-view-table__cell-content-wrapper'
				);
				const wrapperRect = wrapper.getBoundingClientRect();
				return {
					cell: {
						left: cellRect.left,
						right: cellRect.right,
					},
					wrapper: {
						left: wrapperRect.left,
						right: wrapperRect.right,
					},
				};
			} );

			const epsilon = 0.5;
			// Compact DataViews cells add 8px inline padding to the seeded
			// 80px table width, so the rendered border box is 88px.
			expect( tagsHeaderWidth ).toBeLessThanOrEqual( 88 + epsilon );
			for ( const chip of geometry.chips ) {
				expect( chip.left ).toBeGreaterThanOrEqual(
					geometry.cell.left - epsilon
				);
				expect( chip.right ).toBeLessThanOrEqual(
					geometry.cell.right + epsilon
				);
				expect( chip.right ).toBeLessThanOrEqual(
					geometry.due.left + epsilon
				);
			}
			expect( dueGeometry.wrapper.left ).toBeGreaterThanOrEqual(
				dueGeometry.cell.left - epsilon
			);
			expect( dueGeometry.wrapper.right ).toBeLessThanOrEqual(
				dueGeometry.cell.right + epsilon
			);
		};

		try {
			const suffix = Date.now().toString( 36 ).slice( -4 );

			fixture.collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `Resize overlap ${ suffix }`,
					status: 'private',
				},
			} );

			const createField = async ( title, type, options ) => {
				const data = { title, type };
				if ( options ) {
					data.options = options;
				}
				const field = await requestUtils.rest( {
					method: 'POST',
					path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
					data,
				} );
				fixture.fieldIds.push( field.id );
				return field;
			};

			const tagsField = await createField( 'Tags', 'multiselect', [
				{ value: 'feature', label: 'feature', color: '#ddebf1' },
				{ value: 'docs', label: 'docs', color: '#e8def8' },
			] );
			const dueField = await createField( 'Due', 'date' );

			fixture.entry = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Resize overlap row',
					status: 'private',
					cortext_trait: fixture.collection.id,
					meta: {
						[ `field-${ tagsField.id }` ]: [ 'feature', 'docs' ],
						[ `field-${ dueField.id }` ]: '2026-05-15',
					},
				},
			} );

			const tagsKey = `field-${ tagsField.id }`;
			const dueKey = `field-${ dueField.id }`;
			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Column resize overlap page',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						fields: [ 'title', tagsKey, dueKey ],
						layout: {
							density: 'compact',
							styles: {
								[ tagsKey ]: {
									width: 80,
									minWidth: 80,
									maxWidth: 80,
								},
								[ dueKey ]: {
									width: 96,
									minWidth: 96,
									maxWidth: 96,
								},
							},
						},
					} ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			await expect(
				canvas.getByText( 'Resize overlap row' )
			).toBeVisible();
			await assertContained( canvas );

			await page.evaluate( async () => {
				await window.wp.data.dispatch( 'core/editor' ).savePost();
			} );
			await page.waitForFunction(
				() => ! window.wp.data.select( 'core/editor' ).isSavingPost()
			);

			await page.reload();
			await expect(
				canvas.getByText( 'Resize overlap row' )
			).toBeVisible();
			await assertContained( canvas );
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			for ( const fieldId of fixture.fieldIds ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_fields/${ fieldId }`
				);
			}
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'reorders columns via drag and persists the order across reload', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = { fieldIds: [] };

		try {
			const suffix = Date.now().toString( 36 ).slice( -4 );

			fixture.collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `Reorder ${ suffix }`,
					status: 'private',
				},
			} );

			const createField = async ( title ) => {
				const f = await requestUtils.rest( {
					method: 'POST',
					path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
					data: { title, type: 'text' },
				} );
				fixture.fieldIds.push( f.id );
				return f;
			};

			const fieldA = await createField( 'Author' );
			const fieldB = await createField( 'Notes' );

			fixture.entry = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Sample',
					status: 'private',
					cortext_trait: fixture.collection.id,
					meta: {
						[ `field-${ fieldA.id }` ]: 'Author A',
						[ `field-${ fieldB.id }` ]: 'Notes B',
					},
				},
			} );

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Column reorder persistence page',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						fields: [
							'title',
							`field-${ fieldA.id }`,
							`field-${ fieldB.id }`,
						],
					} ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			const headerButton = ( name ) =>
				canvas
					.locator( '.dataviews-view-table-header-button' )
					.filter( { hasText: name } );
			await expect( headerButton( 'Author' ) ).toBeVisible();
			await expect( headerButton( 'Notes' ) ).toBeVisible();

			// The entire header is the drag area. Pick a point on the
			// Author header that's well clear of the right-edge resizer
			// (~6px), then drag past the midpoint of the Notes header so
			// Author lands after Notes. Author is data index 1 (title is 0).
			// The dragged copy is a table too; this is the one on the page.
			const table = canvas.locator( '.dataviews-view-table' ).first();
			const dataHeaders = tableDataHeaders( table );
			const authorTh = dataHeaders.nth( 1 );
			const authorBox = await authorTh.boundingBox();
			const notesTh = dataHeaders.nth( 2 );
			const notesBox = await notesTh.boundingBox();
			const notesCell = tableDataCells(
				table.locator( 'tbody > tr' ).first()
			).nth( 2 );
			const notesCellBox = await notesCell.boundingBox();

			const startX = authorBox.x + 20;
			const startY = authorBox.y + authorBox.height / 2;
			await page.mouse.move( startX, startY );
			await page.mouse.down();
			await page.mouse.move( startX + 10, startY, { steps: 4 } );
			// The copy is the header itself, lifted, at the header's width.
			const dragCopy = canvas.locator(
				'.cortext-drag-lift.cortext-column-drag-copy'
			);
			await expect( dragCopy ).toContainText( 'Author' );
			const dragCopyBox = await dragCopy.boundingBox();
			expect(
				Math.abs( dragCopyBox.width - authorBox.width )
			).toBeLessThan( 1 );
			await page.mouse.move(
				notesBox.x + notesBox.width * 0.75,
				notesBox.y + notesBox.height / 2,
				{ steps: 10 }
			);
			await expect
				.poll( async () => {
					const box = await notesTh.boundingBox();
					return box.x;
				} )
				.toBeLessThan( notesBox.x - 20 );
			const notesTransform = await notesTh.evaluate(
				( el ) => el.style.transform
			);
			expect( notesTransform ).toContain( 'translateX' );
			await page.mouse.move(
				notesBox.x + notesBox.width * 0.7,
				notesBox.y + notesBox.height / 2,
				{ steps: 4 }
			);
			await expect(
				notesTh.evaluate( ( el ) => el.style.transform )
			).resolves.toBe( notesTransform );
			await page.mouse.move(
				notesBox.x + notesBox.width * 0.8,
				notesBox.y + notesBox.height / 2,
				{ steps: 4 }
			);
			await expect(
				notesTh.evaluate( ( el ) => el.style.transform )
			).resolves.toBe( notesTransform );
			// The rows move with their headers: Notes' cell slides over by
			// Author's width, like its header.
			await expect
				.poll( async () => {
					const box = await notesCell.boundingBox();
					return Math.round(
						box.x - ( notesCellBox.x - authorBox.width )
					);
				} )
				.toBe( 0 );

			// Author's place, now after Notes, is a dashed outline from its
			// header down to its last row, with its content hidden.
			const lastAuthorCell = tableDataCells(
				table.locator( 'tbody > tr' ).last()
			).nth( 1 );
			await expect( authorTh ).toHaveClass(
				/cortext-column-drag-source/
			);
			await expect( lastAuthorCell ).toHaveClass(
				/cortext-column-drag-source/
			);
			await expect
				.poll( async () => {
					const box = await authorTh.boundingBox();
					return Math.round(
						box.x -
							( notesBox.x + notesBox.width - authorBox.width )
					);
				} )
				.toBe( 0 );
			const outline = await authorTh.evaluate( ( el ) => {
				const win = el.ownerDocument.defaultView;
				const before = win.getComputedStyle( el, '::before' );
				return {
					border: before.borderTopStyle,
					height: Number.parseFloat( before.height ),
					labelVisibility: win.getComputedStyle(
						el.querySelector(
							'.dataviews-view-table-header-button'
						)
					).visibility,
				};
			} );
			const authorThDragBox = await authorTh.boundingBox();
			const lastAuthorCellBox = await lastAuthorCell.boundingBox();
			expect( outline.border ).toBe( 'dashed' );
			expect( outline.labelVisibility ).toBe( 'hidden' );
			expect(
				Math.abs(
					outline.height -
						( lastAuthorCellBox.y +
							lastAuthorCellBox.height -
							authorThDragBox.y )
				)
			).toBeLessThan( 2 );
			await page.mouse.up();

			// The header lands at its new place, after Notes, with its
			// content back and no outline left.
			const authorHeaderCell = dataHeaders.filter( {
				hasText: 'Author',
			} );
			await expect( dragCopy ).toHaveCount( 0 );
			await expect( dataHeaders.nth( 2 ) ).toContainText( 'Author' );
			await expect( authorHeaderCell ).not.toHaveClass(
				/cortext-column-drag-source/
			);
			await expect( headerButton( 'Author' ) ).toBeVisible();
			await expect
				.poll( () =>
					authorHeaderCell.evaluate( ( el ) => el.style.transform )
				)
				.toBe( '' );

			await page.evaluate( async () => {
				await window.wp.data.dispatch( 'core/editor' ).savePost();
			} );
			await page.waitForFunction(
				() => ! window.wp.data.select( 'core/editor' ).isSavingPost()
			);

			const saved = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ fixture.page.id }`,
				params: { context: 'edit' },
			} );

			const orderMatch = saved.content.raw.match(
				/"fields":\[([^\]]+)\]/
			);
			expect( orderMatch ).not.toBeNull();
			const fieldOrder = orderMatch[ 1 ]
				.split( ',' )
				.map( ( s ) => s.trim().replace( /"/g, '' ) );
			expect( fieldOrder.indexOf( `field-${ fieldB.id }` ) ).toBeLessThan(
				fieldOrder.indexOf( `field-${ fieldA.id }` )
			);

			await page.reload();
			await expect( headerButton( 'Notes' ) ).toBeVisible();

			const headerLabels = await canvas
				.locator(
					'.dataviews-view-table thead > tr > th .dataviews-view-table-header-button'
				)
				.allTextContents();
			const notesIndex = headerLabels.findIndex( ( t ) =>
				t.includes( 'Notes' )
			);
			const authorIndex = headerLabels.findIndex( ( t ) =>
				t.includes( 'Author' )
			);
			expect( notesIndex ).toBeGreaterThan( -1 );
			expect( authorIndex ).toBeGreaterThan( -1 );
			expect( notesIndex ).toBeLessThan( authorIndex );
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			for ( const fieldId of fixture.fieldIds ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_fields/${ fieldId }`
				);
			}
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'moves a column with the keyboard from its menu', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = { fieldIds: [] };

		try {
			const suffix = Date.now().toString( 36 ).slice( -4 );

			fixture.collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `Keyboard move ${ suffix }`,
					status: 'private',
				},
			} );

			const createField = async ( title ) => {
				const f = await requestUtils.rest( {
					method: 'POST',
					path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
					data: { title, type: 'text' },
				} );
				fixture.fieldIds.push( f.id );
				return f;
			};

			const fieldA = await createField( 'Author' );
			const fieldB = await createField( 'Notes' );

			fixture.entry = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Sample',
					status: 'private',
					cortext_trait: fixture.collection.id,
				},
			} );

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Column keyboard move page',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						fields: [
							'title',
							`field-${ fieldA.id }`,
							`field-${ fieldB.id }`,
						],
					} ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			const table = canvas.locator( '.dataviews-view-table' );
			const dataHeaders = tableDataHeaders( table );
			const authorButton = dataHeaders
				.filter( { hasText: 'Author' } )
				.locator( '.cortext-column-header-trigger' );
			await expect( authorButton ).toBeVisible();
			await expect( dataHeaders.nth( 1 ) ).toContainText( 'Author' );

			const moveAuthor = async ( item ) => {
				await authorButton.focus();
				await authorButton.press( 'Enter' );
				await expect(
					page.getByRole( 'menuitem', { name: 'Rename' } )
				).toBeFocused();
				// Type-ahead to the Column submenu, then into it.
				await page.keyboard.type( 'Column' );
				await expect(
					page.getByRole( 'menuitem', { name: 'Column' } )
				).toBeFocused();
				await page.keyboard.press( 'ArrowRight' );
				await expect(
					page.getByRole( 'menuitem', { name: 'Move left' } )
				).toBeFocused();
				if ( item === 'Move right' ) {
					await page.keyboard.press( 'ArrowDown' );
				}
				await expect(
					page.getByRole( 'menuitem', { name: item } )
				).toBeFocused();
				await page.keyboard.press( 'Enter' );
				await expect( page.getByRole( 'menu' ) ).toHaveCount( 0 );
			};

			await moveAuthor( 'Move right' );
			await expect( dataHeaders.nth( 1 ) ).toContainText( 'Notes' );
			await expect( dataHeaders.nth( 2 ) ).toContainText( 'Author' );

			await moveAuthor( 'Move left' );
			await expect( dataHeaders.nth( 1 ) ).toContainText( 'Author' );
			await expect( dataHeaders.nth( 2 ) ).toContainText( 'Notes' );
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			for ( const fieldId of fixture.fieldIds ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_fields/${ fieldId }`
				);
			}
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'creates, renames, duplicates, and deletes fields without leaving the block', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createCollectionFixture( requestUtils )
			);

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Field management page',
					status: 'private',
					content: createDataViewBlockMarkup( fixture.collection.id ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.page.id }`
			);

			await page.waitForFunction(
				( postId ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === postId,
				fixture.page.id,
				{ timeout: 15_000 }
			);

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			await expect( canvas.getByText( 'Author' ) ).toBeVisible();

			// Select the data-view block so its toolbar (with Add field) renders.
			// Clicking the canvas content tends to land on one of our
			// interactive controls (column header dropdown, etc.) and
			// open a popover instead of selecting the block; dispatch through
			// the block editor store to avoid that. Pages now also carry
			// locked header blocks, so pick the data-view block by name instead
			// of assuming it is the first block.
			await page.evaluate( () => {
				const blocks = window.wp.data
					.select( 'core/block-editor' )
					.getBlocks();
				const dataViewBlock = blocks.find(
					( block ) => block.name === 'cortext/data-view'
				);
				if ( dataViewBlock ) {
					window.wp.data
						.dispatch( 'core/block-editor' )
						.selectBlock( dataViewBlock.clientId );
				}
			} );

			await page
				.getByRole( 'button', { name: 'Add property', exact: true } )
				.first()
				.click();
			const popover = page.locator(
				'.cortext-data-view-toolbar-popover'
			);
			await popover.getByLabel( 'Name' ).fill( 'Notes' );
			await popover
				.getByRole( 'button', { name: 'Text', exact: true } )
				.click();

			const notesHeader = canvas.getByRole( 'columnheader', {
				name: /Notes/,
			} );
			await expect( notesHeader ).toBeVisible();
			await expectColumnRevealed( notesHeader );

			// `getByRole('button', { name })` would match both the visible
			// combined-dropdown trigger (text label) and the transparent
			// drag-handle overlay (aria-label = field name); filter by
			// visible text to pick the trigger. The drag handle stacks
			// above the trigger to capture drag and forwards click
			// events via JS. Playwright's strict click would flag the
			// handle as intercepting, so click via dispatchEvent.
			const openColumnDropdown = async ( scope, name ) => {
				const button = scope
					.getByRole( 'button', { name } )
					.filter( { hasText: name } );
				await button.dispatchEvent( 'click' );
			};
			const columnMenuItem = ( name ) =>
				page.getByRole( 'menuitem', { name } );

			await openColumnDropdown( notesHeader, 'Notes' );
			await columnMenuItem( 'Rename' ).click();

			const renameInput = canvas.getByLabel( 'Property name' );
			await renameInput.fill( 'Description' );
			await renameInput.press( 'Enter' );

			await expect(
				canvas.getByRole( 'columnheader', { name: /Description/ } )
			).toBeVisible();
			await expect(
				canvas.getByRole( 'columnheader', { name: /Notes/ } )
			).toHaveCount( 0 );

			await openColumnDropdown( canvas, 'Description' );
			await columnMenuItem( 'Duplicate' ).click();

			await expect(
				canvas.getByRole( 'columnheader', {
					name: /Copy of Description/,
				} )
			).toBeVisible();

			await openColumnDropdown( canvas, 'Copy of Description' );
			await columnMenuItem( 'Delete' ).click();
			await page
				.getByRole( 'button', { name: 'Delete', exact: true } )
				.click();

			await expect(
				canvas.getByRole( 'columnheader', {
					name: /Copy of Description/,
				} )
			).toHaveCount( 0 );
			// Hiding the column is not enough: the field must leave the
			// collection on the server.
			await expect
				.poll( async () => {
					const collection = await requestUtils.rest( {
						path: `/wp/v2/crtxt_documents/${ fixture.collection.id }`,
						params: { context: 'edit' },
					} );
					const fieldIds = collection.meta.cortext_fields ?? [];
					const fields = await requestUtils.rest( {
						path: '/wp/v2/crtxt_fields',
						params: {
							include: fieldIds.join( ',' ),
							context: 'edit',
							per_page: 100,
						},
					} );
					return fields.map( ( field ) => field.title.raw );
				} )
				.not.toContain( 'Copy of Description' );

			const ghostAdd = canvas
				.locator( 'th' )
				.last()
				.getByRole( 'button', { name: 'Add property' } );
			await ghostAdd.click();
			const ghostPopover = page.locator(
				'.cortext-data-view-toolbar-popover'
			);
			await ghostPopover.getByLabel( 'Name' ).fill( 'Tags' );
			await ghostPopover
				.getByRole( 'button', { name: 'Text', exact: true } )
				.click();

			const tagsHeader = canvas.getByRole( 'columnheader', {
				name: /Tags/,
			} );
			await expect( tagsHeader ).toBeVisible();
			await expectColumnRevealed( tagsHeader );

			// Title keeps exactly one Cortext menu after a new column appears.
			await expect(
				canvas
					.getByRole( 'columnheader', { name: 'Title' } )
					.locator( '.cortext-column-header-trigger' )
			).toHaveCount( 1 );
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture.entry && `/wp/v2/crtxt_documents/${ fixture.entry.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			await deleteCollectionFields(
				requestUtils,
				fixture.collection?.id
			);
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );
} );
