/**
 * E2E coverage for the locked document header block prefix.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const DOCUMENT_ICON_BLOCK = 'cortext/document-icon';
const DOCUMENT_COVER_BLOCK = 'cortext/document-cover';
const DOCUMENT_PROPERTIES_BLOCK = 'cortext/document-properties';
const POST_TITLE_BLOCK = 'core/post-title';
const HEADER_BLOCK_NAMES = [
	DOCUMENT_COVER_BLOCK,
	DOCUMENT_ICON_BLOCK,
	POST_TITLE_BLOCK,
	DOCUMENT_PROPERTIES_BLOCK,
];
const EXPECTED_HEADER_PREFIX = [ DOCUMENT_ICON_BLOCK, POST_TITLE_BLOCK ];
const BODY_A = 'Header guard body A';
const BODY_B = 'Header guard body B';
const INSERTED_BODY = 'Header guard inserted at zero';
const COLLECTION_LEGACY_BODY = 'Collection legacy body block';
const COLLECTION_BLOCKED_BODY = 'Collection blocked new body';
const DOCUMENT_ICON_META = JSON.stringify( { type: 'emoji', value: 'P' } );
const DISABLE_HEADER_BOUNDARY_MOVE_UP_CLASS =
	'cortext-disable-header-boundary-move-up';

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

async function waitForEditorPost( page, postId ) {
	await page.waitForFunction(
		( expectedPostId ) =>
			window.wp?.data?.select( 'core/editor' )?.getCurrentPostId?.() ===
			expectedPostId,
		postId,
		{ timeout: 15_000 }
	);
}

// Rich text blocks share one editable root, so the caret sits in the block
// while the root keeps focus.
async function expectCaretIn( locator, options ) {
	await expect
		.poll(
			() =>
				locator.evaluate( ( block ) => {
					const { anchorNode } =
						block.ownerDocument.defaultView.getSelection() ?? {};
					return (
						block.ownerDocument.hasFocus() &&
						!! anchorNode &&
						block.contains( anchorNode )
					);
				} ),
			options
		)
		.toBe( true );
}

function bodyMarkup() {
	return [
		`<!-- wp:paragraph --><p>${ BODY_A }</p><!-- /wp:paragraph -->`,
		`<!-- wp:paragraph --><p>${ BODY_B }</p><!-- /wp:paragraph -->`,
	].join( '\n\n' );
}

function paragraphMarkup( text ) {
	return `<!-- wp:paragraph --><p>${ text }</p><!-- /wp:paragraph -->`;
}

async function readHeaderState( page ) {
	return page.evaluate( ( headerBlockNames ) => {
		const blocks = window.wp.data.select( 'core/block-editor' ).getBlocks();
		const titleIndex = blocks.findIndex(
			( block ) => block.name === 'core/post-title'
		);
		if ( titleIndex === -1 ) {
			return { headerPrefix: [], bodyBeforeTitle: [] };
		}
		return {
			headerPrefix: blocks
				.slice( 0, titleIndex + 1 )
				.map( ( block ) => block.name ),
			bodyBeforeTitle: blocks
				.slice( 0, titleIndex )
				.filter(
					( block ) => ! headerBlockNames.includes( block.name )
				)
				.map( ( block ) => block.name ),
		};
	}, HEADER_BLOCK_NAMES );
}

async function expectHeaderPrefix( page ) {
	await expect
		.poll( () => readHeaderState( page ) )
		.toEqual( {
			headerPrefix: EXPECTED_HEADER_PREFIX,
			bodyBeforeTitle: [],
		} );
}

async function readParagraphsAfterTitle( page ) {
	return page.evaluate( () => {
		const getParagraphText = ( block ) => {
			const content = block.attributes?.content ?? '';
			if ( typeof content?.text === 'string' ) {
				return content.text;
			}
			const element = document.createElement( 'div' );
			element.innerHTML = String( content );
			return element.textContent || String( content );
		};
		const blocks = window.wp.data.select( 'core/block-editor' ).getBlocks();
		const titleIndex = blocks.findIndex(
			( block ) => block.name === 'core/post-title'
		);
		return blocks
			.slice( titleIndex + 1 )
			.filter( ( block ) => block.name === 'core/paragraph' )
			.map( getParagraphText );
	} );
}

async function expectParagraphsAfterTitle( page, expected ) {
	await expect
		.poll( () => readParagraphsAfterTitle( page ) )
		.toEqual( expected );
}

async function readCanvasHeightState( page ) {
	const stateHandle = await page.waitForFunction(
		() => {
			const iframe = document.querySelector(
				'iframe[name="editor-canvas"]'
			);
			const frameDoc = iframe?.contentDocument;
			const body = frameDoc?.body;
			const stylesWrapper = frameDoc?.querySelector(
				'.editor-styles-wrapper'
			);
			const editor = frameDoc?.querySelector( '.cortext-canvas__editor' );
			const frameWindow = frameDoc?.defaultView;
			if ( ! body || ! stylesWrapper || ! editor || ! frameWindow ) {
				return false;
			}

			const bodyRect = body.getBoundingClientRect();
			const stylesWrapperRect = stylesWrapper.getBoundingClientRect();
			const editorStyle = frameWindow.getComputedStyle( editor );
			return {
				viewportHeight: frameDoc.documentElement.clientHeight,
				bodyTop: bodyRect.top,
				bodyHeight: bodyRect.height,
				stylesWrapperHeight: stylesWrapperRect.height,
				editorPaddingBottom: parseFloat( editorStyle.paddingBottom ),
			};
		},
		null,
		{ timeout: 15_000 }
	);
	const state = await stateHandle.jsonValue();
	await stateHandle.dispose();
	return state;
}

async function readInspectorBorderState( page ) {
	await page.waitForFunction(
		() =>
			!! document.querySelector(
				'.interface-complementary-area.editor-sidebar__panel > .components-panel__header.editor-sidebar__panel-tabs'
			),
		null,
		{ timeout: 15_000 }
	);

	return page.evaluate( () => {
		const root = document.getElementById( 'cortext-root' );
		const swatch = document.createElement( 'span' );
		swatch.style.color = 'var(--cortext-canvas-border)';
		root.appendChild( swatch );
		const canvasBorder = window.getComputedStyle( swatch ).color;
		swatch.remove();

		const header = document.querySelector(
			'.interface-complementary-area.editor-sidebar__panel > .components-panel__header.editor-sidebar__panel-tabs'
		);
		const body = document.querySelector(
			'.cortext-document-inspector .components-panel__body'
		);
		return {
			canvasBorder,
			headerBorderBottom:
				window.getComputedStyle( header ).borderBottomColor,
			panelBorderTop: window.getComputedStyle( body ).borderTopColor,
		};
	} );
}

async function insertParagraphAt( page, content, index ) {
	await page.evaluate(
		( args ) => {
			const block = window.wp.blocks.createBlock( 'core/paragraph', {
				content: args.content,
			} );
			window.wp.data
				.dispatch( 'core/block-editor' )
				.insertBlocks( block, args.index, undefined, false );
		},
		{ content, index }
	);
}

async function moveParagraphToIndex( page, content, index ) {
	await page.evaluate(
		( args ) => {
			const getParagraphText = ( candidate ) => {
				const blockContent = candidate.attributes?.content ?? '';
				if ( typeof blockContent?.text === 'string' ) {
					return blockContent.text;
				}
				const element = document.createElement( 'div' );
				element.innerHTML = String( blockContent );
				return element.textContent || String( blockContent );
			};
			const blocks = window.wp.data
				.select( 'core/block-editor' )
				.getBlocks();
			const block = blocks.find(
				( candidate ) =>
					candidate.name === 'core/paragraph' &&
					getParagraphText( candidate ) === args.content
			);
			if ( ! block ) {
				throw new Error( `Paragraph not found: ${ args.content }` );
			}
			window.wp.data
				.dispatch( 'core/block-editor' )
				.moveBlocksToPosition( [ block.clientId ], '', '', args.index );
		},
		{ content, index }
	);
}

async function moveParagraphAfterTitle( page, content ) {
	await page.evaluate( ( paragraphContent ) => {
		const getParagraphText = ( candidate ) => {
			const blockContent = candidate.attributes?.content ?? '';
			if ( typeof blockContent?.text === 'string' ) {
				return blockContent.text;
			}
			const element = document.createElement( 'div' );
			element.innerHTML = String( blockContent );
			return element.textContent || String( blockContent );
		};
		const blocks = window.wp.data.select( 'core/block-editor' ).getBlocks();
		const titleIndex = blocks.findIndex(
			( block ) => block.name === 'core/post-title'
		);
		const block = blocks.find(
			( candidate ) =>
				candidate.name === 'core/paragraph' &&
				getParagraphText( candidate ) === paragraphContent
		);
		if ( ! block || titleIndex === -1 ) {
			throw new Error( "Couldn't move paragraph after title." );
		}
		window.wp.data
			.dispatch( 'core/block-editor' )
			.moveBlocksToPosition( [ block.clientId ], '', '', titleIndex + 1 );
	}, content );
}

async function selectParagraph( page, content ) {
	await page.evaluate( ( paragraphContent ) => {
		const getParagraphText = ( candidate ) => {
			const blockContent = candidate.attributes?.content ?? '';
			if ( typeof blockContent?.text === 'string' ) {
				return blockContent.text;
			}
			const element = document.createElement( 'div' );
			element.innerHTML = String( blockContent );
			return element.textContent || String( blockContent );
		};
		const blocks = window.wp.data.select( 'core/block-editor' ).getBlocks();
		const block = blocks.find(
			( candidate ) =>
				candidate.name === 'core/paragraph' &&
				getParagraphText( candidate ) === paragraphContent
		);
		if ( ! block ) {
			throw new Error( `Paragraph not found: ${ paragraphContent }` );
		}
		window.wp.data
			.dispatch( 'core/block-editor' )
			.selectBlock( block.clientId );
	}, content );
}

async function readCollectionBodyState( page, collectionId ) {
	return page.evaluate(
		( { blockedText, legacyText, postId } ) => {
			const getParagraphText = ( block ) => {
				const content = block.attributes?.content ?? '';
				if ( typeof content?.text === 'string' ) {
					return content.text;
				}
				const element = document.createElement( 'div' );
				element.innerHTML = String( content );
				return element.textContent || String( content );
			};
			const blocks = window.wp.data
				.select( 'core/block-editor' )
				.getBlocks();
			const ownerBlocks = blocks.filter(
				( block ) =>
					block.name === 'cortext/data-view' &&
					Number( block.attributes?.collectionId ) ===
						Number( postId )
			);
			const legacyBlock = blocks.find(
				( block ) =>
					block.name === 'core/paragraph' &&
					getParagraphText( block ) === legacyText
			);
			return {
				blockedCount: blocks.filter(
					( block ) =>
						block.name === 'core/paragraph' &&
						getParagraphText( block ) === blockedText
				).length,
				invalidDataViewCount: blocks.filter(
					( block ) =>
						block.name === 'cortext/data-view' &&
						Number( block.attributes?.collectionId ) !==
							Number( postId )
				).length,
				legacyLock: legacyBlock?.attributes?.lock ?? null,
				legacyPresent: Boolean( legacyBlock ),
				ownerCount: ownerBlocks.length,
			};
		},
		{
			blockedText: COLLECTION_BLOCKED_BODY,
			legacyText: COLLECTION_LEGACY_BODY,
			postId: collectionId,
		}
	);
}

async function expectCollectionBodyState( page, collectionId, expected ) {
	await expect
		.poll( () => readCollectionBodyState( page, collectionId ), {
			timeout: 15_000,
		} )
		.toMatchObject( expected );
}

async function attemptCollectionBodyMutations( page, collectionId ) {
	await page.evaluate(
		( { blockedText, postId } ) => {
			const select = window.wp.data.select( 'core/block-editor' );
			const dispatch = window.wp.data.dispatch( 'core/block-editor' );
			const blocks = select.getBlocks();
			const ownerBlock = blocks.find(
				( block ) =>
					block.name === 'cortext/data-view' &&
					Number( block.attributes?.collectionId ) ===
						Number( postId )
			);
			if ( ! ownerBlock ) {
				throw new Error( 'Owner data-view block not found.' );
			}
			dispatch.selectBlock( ownerBlock.clientId );
			dispatch.duplicateBlocks( [ ownerBlock.clientId ], false );
			dispatch.insertBeforeBlock( ownerBlock.clientId );
			dispatch.insertAfterBlock( ownerBlock.clientId );
			dispatch.insertBlocks(
				window.wp.blocks.createBlock( 'core/paragraph', {
					content: blockedText,
				} ),
				blocks.length,
				undefined,
				false
			);
			dispatch.insertBlocks(
				window.wp.blocks.createBlock( 'cortext/data-view', {
					intent: 'create-inline',
				} ),
				blocks.length,
				undefined,
				false
			);
		},
		{ blockedText: COLLECTION_BLOCKED_BODY, postId: collectionId }
	);
}

async function expectMoveUpToolbarState( page, content, shouldBeEnabled ) {
	await selectParagraph( page, content );
	await expect
		.poll( () =>
			page.evaluate(
				( className ) => document.body.classList.contains( className ),
				DISABLE_HEADER_BOUNDARY_MOVE_UP_CLASS
			)
		)
		.toBe( ! shouldBeEnabled );
	await page.evaluate( () => {
		const toolbarRoot = document.querySelector(
			'.cortext-canvas__block-canvas'
		);
		if ( ! toolbarRoot ) {
			throw new Error( 'Header guard toolbar root not found.' );
		}
		const probeRoot =
			toolbarRoot.querySelector(
				'.block-editor-block-list__block-popover, .block-editor-block-contextual-toolbar, .block-editor-block-toolbar'
			) || toolbarRoot;
		const button = document.createElement( 'button' );
		button.className = 'block-editor-block-mover-button is-up-button';
		button.dataset.testid = 'header-boundary-move-up-probe';
		button.textContent = 'Move up';
		probeRoot.appendChild( button );
	} );
	const upButton = page.locator(
		'[data-testid="header-boundary-move-up-probe"]'
	);
	await expect( upButton ).toBeVisible();
	if ( shouldBeEnabled ) {
		await expect( upButton ).toBeEnabled();
	} else {
		await expect( upButton ).toBeDisabled();
	}
	await upButton.evaluate( ( node ) => node.remove() );
}

async function expectProtectedInsertionPointHidden( page ) {
	await page.evaluate( () => {
		window.wp.data
			.dispatch( 'core/block-editor' )
			.showInsertionPoint( '', 0 );
	} );
	await expect
		.poll( () =>
			page.evaluate( () =>
				window.wp.data
					.select( 'core/block-editor' )
					.isBlockInsertionPointVisible()
			)
		)
		.toBe( false );
}

async function expectInsertionPointAllowedAfterHeader( page ) {
	const allowedIndex = await page.evaluate( ( headerNames ) => {
		const blocks = window.wp.data.select( 'core/block-editor' ).getBlocks();
		let lastHeaderIndex = -1;
		blocks.forEach( ( block, idx ) => {
			if ( headerNames.includes( block.name ) ) {
				lastHeaderIndex = idx;
			}
		} );
		const index = lastHeaderIndex + 1;
		window.wp.data
			.dispatch( 'core/block-editor' )
			.showInsertionPoint( '', index );
		return index;
	}, HEADER_BLOCK_NAMES );
	await expect
		.poll( () =>
			page.evaluate( () => {
				const store = window.wp.data.select( 'core/block-editor' );
				const insertionPoint = store.getBlockInsertionPoint();
				return {
					visible: store.isBlockInsertionPointVisible(),
					rootClientId: insertionPoint?.rootClientId ?? '',
					index: insertionPoint?.index ?? -1,
				};
			} )
		)
		.toEqual( {
			visible: true,
			rootClientId: '',
			index: allowedIndex,
		} );
	await page.evaluate( () => {
		window.wp.data.dispatch( 'core/block-editor' ).hideInsertionPoint();
	} );
}

async function exerciseHeaderGuard( page ) {
	await expectHeaderPrefix( page );
	await expectParagraphsAfterTitle( page, [ BODY_A, BODY_B ] );

	await moveParagraphAfterTitle( page, BODY_B );
	await expectHeaderPrefix( page );
	await expectParagraphsAfterTitle( page, [ BODY_B, BODY_A ] );

	await insertParagraphAt( page, INSERTED_BODY, 0 );
	await expectHeaderPrefix( page );
	await expectParagraphsAfterTitle( page, [ INSERTED_BODY, BODY_B, BODY_A ] );

	await moveParagraphToIndex( page, BODY_A, 0 );
	await expectHeaderPrefix( page );
	await expectParagraphsAfterTitle( page, [ BODY_A, INSERTED_BODY, BODY_B ] );
	await expectMoveUpToolbarState( page, BODY_A, false );
	await expectMoveUpToolbarState( page, INSERTED_BODY, true );

	await expectProtectedInsertionPointHidden( page );
	await expectInsertionPointAllowedAfterHeader( page );
}

async function createRowFixture(
	requestUtils,
	{ content = bodyMarkup(), withField = false } = {}
) {
	const suffix = Date.now().toString( 36 ).slice( -4 );
	const collection = await requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: {
			title: `E2E Header Collection ${ suffix }`,
			status: 'private',
			cortext_collection: true,
		},
	} );
	let field = null;
	if ( withField ) {
		field = await requestUtils.rest( {
			method: 'POST',
			path: `/cortext/v1/collections/${ collection.id }/fields`,
			data: {
				title: `E2E Header Field ${ suffix }`,
				type: 'text',
			},
		} );
	}
	const row = await requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: {
			title: `E2E Header Row ${ suffix }`,
			status: 'private',
			cortext_trait: collection.id,
			content,
			meta: { cortext_document_icon: DOCUMENT_ICON_META },
		},
	} );
	return { collection, field, row };
}

test.describe( 'editor header blocks', () => {
	test( 'keeps page body blocks below the locked header prefix', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		let createdPage;
		try {
			createdPage = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'E2E Header Guard Page',
					status: 'private',
					content: bodyMarkup(),
					meta: { cortext_document_icon: DOCUMENT_ICON_META },
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ createdPage.id }`
			);
			await waitForEditorPost( page, createdPage.id );
			const history = page
				.locator( '.cortext-document-actions' )
				.getByRole( 'button', { name: 'History', exact: true } );
			await history.click();
			await expect(
				page.locator( '.cortext-revision-history__item' ).first()
			).toContainText( 'admin' );
			// Back to the details sidebar the next tests start from.
			await page
				.locator( '.cortext-document-actions' )
				.getByRole( 'button', { name: 'Document details' } )
				.click();
			await exerciseHeaderGuard( page );
		} finally {
			await deleteIfCreated(
				requestUtils,
				createdPage && `/wp/v2/crtxt_documents/${ createdPage.id }`
			);
		}
	} );

	test( 'moves Backspace at the start of the body to the end of the title', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		let createdPage;
		try {
			createdPage = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'E2E Backspace Page',
					status: 'private',
					content: bodyMarkup(),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ createdPage.id }`
			);
			await waitForEditorPost( page, createdPage.id );
			const canvas = page.frameLocator( 'iframe[name="editor-canvas"]' );
			const firstParagraph = canvas.getByText( BODY_A, { exact: true } );
			// The editor can still move focus while it settles after load.
			await expect( async () => {
				await firstParagraph.click();
				await expectCaretIn( firstParagraph, { timeout: 500 } );
			} ).toPass();
			await page.keyboard.press( 'Home' );

			await page.keyboard.press( 'Backspace' );

			await expect
				.poll( () =>
					page.evaluate( () => {
						const store =
							window.wp.data.select( 'core/block-editor' );
						return {
							selected: store.getSelectedBlock()?.name ?? null,
							blocks: store
								.getBlocks()
								.map( ( block ) => block.name ),
						};
					} )
				)
				.toEqual( {
					selected: POST_TITLE_BLOCK,
					blocks: [
						POST_TITLE_BLOCK,
						DOCUMENT_PROPERTIES_BLOCK,
						'core/paragraph',
						'core/paragraph',
					],
				} );
			await expect
				.poll( () =>
					page
						.locator( 'iframe[name="editor-canvas"]' )
						.evaluate( ( iframe ) => {
							const selection =
								iframe.contentWindow.getSelection();
							const title = iframe.contentDocument.activeElement;
							return {
								inTitle: Boolean(
									title?.closest?.( '.wp-block-post-title' )
								),
								atEnd:
									selection.isCollapsed &&
									selection.anchorOffset ===
										( selection.anchorNode?.textContent
											?.length ?? -1 ),
							};
						} )
				)
				.toEqual( { inTitle: true, atEnd: true } );
			await expect( firstParagraph ).toHaveText( BODY_A );
		} finally {
			await deleteIfCreated(
				requestUtils,
				createdPage && `/wp/v2/crtxt_documents/${ createdPage.id }`
			);
		}
	} );

	test( 'moves the selection to the title when the first body block is removed', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		let createdPage;
		const readEditor = () =>
			page.evaluate( () => {
				const store = window.wp.data.select( 'core/block-editor' );
				return {
					selected: store.getSelectedBlock()?.name ?? null,
					blocks: store.getBlocks().map( ( block ) => block.name ),
				};
			} );
		const isFocusInTitle = () =>
			page
				.locator( 'iframe[name="editor-canvas"]' )
				.evaluate( ( iframe ) =>
					Boolean(
						iframe.contentDocument.activeElement?.closest?.(
							'.wp-block-post-title'
						)
					)
				);
		const canvas = page.frameLocator( 'iframe[name="editor-canvas"]' );
		const caretAtFirstBodyBlock = async () => {
			const clientId = await page.evaluate( ( headerBlockNames ) => {
				const store = window.wp.data.select( 'core/block-editor' );
				const body = store
					.getBlocks()
					.find(
						( block ) => ! headerBlockNames.includes( block.name )
					);
				window.wp.data
					.dispatch( 'core/block-editor' )
					.selectBlock( body.clientId, 0 );
				return body.clientId;
			}, HEADER_BLOCK_NAMES );
			await expectCaretIn(
				canvas.locator( `[data-block="${ clientId }"]` )
			);
		};
		try {
			createdPage = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'E2E Removed First Block Page',
					status: 'private',
					content: [
						'<!-- wp:separator --><hr class="wp-block-separator has-alpha-channel-opacity"/><!-- /wp:separator -->',
						'<!-- wp:heading {"level":3} --><h3 class="wp-block-heading"></h3><!-- /wp:heading -->',
						paragraphMarkup( '' ),
						paragraphMarkup( BODY_B ),
					].join( '\n\n' ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ createdPage.id }`
			);
			await waitForEditorPost( page, createdPage.id );
			await expect(
				canvas.getByText( BODY_B, { exact: true } )
			).toBeVisible();

			// A block removed as a whole.
			const separator = canvas.locator( 'hr.wp-block-separator' );
			// The editor can still move focus while it settles after load.
			await expect( async () => {
				await separator.click();
				await expect( separator ).toBeFocused( { timeout: 500 } );
			} ).toPass();
			await page.keyboard.press( 'Delete' );
			await expect.poll( readEditor ).toEqual( {
				selected: POST_TITLE_BLOCK,
				blocks: [
					POST_TITLE_BLOCK,
					DOCUMENT_PROPERTIES_BLOCK,
					'core/heading',
					'core/paragraph',
					'core/paragraph',
				],
			} );
			await expect.poll( isFocusInTitle ).toBe( true );

			// An empty block that only differs from its defaults outside its
			// content, here the heading level.
			await caretAtFirstBodyBlock();
			await page.keyboard.press( 'Backspace' );
			await expect.poll( readEditor ).toEqual( {
				selected: POST_TITLE_BLOCK,
				blocks: [
					POST_TITLE_BLOCK,
					DOCUMENT_PROPERTIES_BLOCK,
					'core/paragraph',
					'core/paragraph',
				],
			} );
			await expect.poll( isFocusInTitle ).toBe( true );

			// An empty paragraph.
			await caretAtFirstBodyBlock();
			await page.keyboard.press( 'Backspace' );
			await expect.poll( readEditor ).toEqual( {
				selected: POST_TITLE_BLOCK,
				blocks: [
					POST_TITLE_BLOCK,
					DOCUMENT_PROPERTIES_BLOCK,
					'core/paragraph',
				],
			} );
			await expect.poll( isFocusInTitle ).toBe( true );
		} finally {
			await deleteIfCreated(
				requestUtils,
				createdPage && `/wp/v2/crtxt_documents/${ createdPage.id }`
			);
		}
	} );

	test( 'keeps page content when its record loads before the editor blocks register', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		let createdPage;
		let editorChunkHandler;
		const editorChunkPattern = /\/build\/editor\.js(?:\?|$)/;
		try {
			createdPage = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'E2E Early Record Page',
					status: 'private',
					content: bodyMarkup(),
				},
			} );
			// A Recents entry makes the shell fetch the full record on boot,
			// outside the lazy editor chunk that registers the block types.
			await requestUtils.rest( {
				method: 'POST',
				path: '/cortext/v1/recents',
				data: { id: createdPage.id },
			} );

			const pagePath = `/wp-json/wp/v2/crtxt_documents/${ createdPage.id }`;
			const fullRecordLoaded = page.waitForResponse(
				( response ) => {
					const url = new URL( response.url() );
					return (
						response.request().method() === 'GET' &&
						url.pathname === pagePath &&
						! url.searchParams.has( '_fields' )
					);
				},
				{ timeout: 15_000 }
			);
			editorChunkHandler = async ( route ) => {
				await fullRecordLoaded.catch( () => {} );
				await route.continue();
			};
			await page.route( editorChunkPattern, editorChunkHandler );

			const pageSaves = [];
			page.on( 'request', ( request ) => {
				if (
					request.method() === 'POST' &&
					new URL( request.url() ).pathname === pagePath
				) {
					pageSaves.push( request.postData() );
				}
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ createdPage.id }`
			);
			// Fail when the full record never loaded ahead of the editor chunk;
			// without that ordering the test cannot reproduce the race.
			await fullRecordLoaded;
			await waitForEditorPost( page, createdPage.id );
			await expectParagraphsAfterTitle( page, [ BODY_A, BODY_B ] );

			// Give autosave its debounce window, then confirm nothing replaced
			// the stored body.
			await page.waitForTimeout( 1500 );
			expect( pageSaves ).toEqual( [] );
			const stored = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ createdPage.id }`,
				params: { context: 'edit' },
			} );
			expect( stored.content.raw ).toContain( BODY_A );
			expect( stored.content.raw ).toContain( BODY_B );
		} finally {
			if ( editorChunkHandler ) {
				await page
					.unroute( editorChunkPattern, editorChunkHandler )
					.catch( () => {} );
			}
			await deleteIfCreated(
				requestUtils,
				createdPage && `/wp/v2/crtxt_documents/${ createdPage.id }`
			);
		}
	} );

	test( 'keeps short document canvases as tall as the iframe', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		let createdPage;
		try {
			createdPage = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'E2E Canvas Height Page',
					status: 'private',
					content: paragraphMarkup( 'Short page body.' ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ createdPage.id }`
			);
			await waitForEditorPost( page, createdPage.id );

			const state = await readCanvasHeightState( page );
			expect( state.bodyTop ).toBeLessThanOrEqual( 1 );
			expect( state.stylesWrapperHeight ).toBeGreaterThanOrEqual(
				state.viewportHeight - 1
			);
			expect( state.editorPaddingBottom ).toBeGreaterThanOrEqual( 72 );
		} finally {
			await deleteIfCreated(
				requestUtils,
				createdPage && `/wp/v2/crtxt_documents/${ createdPage.id }`
			);
		}
	} );

	test( 'uses the canvas palette for inspector tab separators', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		let createdPage;
		try {
			createdPage = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'E2E Inspector Border Page',
					status: 'private',
					content: paragraphMarkup( 'Inspector border body.' ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ createdPage.id }`
			);
			await waitForEditorPost( page, createdPage.id );
			await page.evaluate( () =>
				document.documentElement.setAttribute(
					'data-cortext-palette',
					'cortext-dark'
				)
			);

			const state = await readInspectorBorderState( page );
			expect( state.headerBorderBottom ).toBe( state.canvasBorder );
			expect( state.panelBorderTop ).toBe( state.canvasBorder );
		} finally {
			await deleteIfCreated(
				requestUtils,
				createdPage && `/wp/v2/crtxt_documents/${ createdPage.id }`
			);
		}
	} );

	test( 'adds the first empty body block after page and row headers', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		let createdPage;
		let fixture;
		try {
			createdPage = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'E2E Empty Body Page',
					status: 'private',
					content: '',
					meta: { cortext_document_icon: DOCUMENT_ICON_META },
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ createdPage.id }`
			);
			await waitForEditorPost( page, createdPage.id );
			await expectHeaderPrefix( page );

			await expectParagraphsAfterTitle( page, [ '' ] );

			fixture = await createRowFixture( requestUtils, {
				content: '',
				withField: true,
			} );
			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.row.id }`
			);
			await waitForEditorPost( page, fixture.row.id );
			await expectParagraphsAfterTitle( page, [ '' ] );
			await page
				.frameLocator( 'iframe[name="editor-canvas"]' )
				.getByRole( 'document', { name: /^Empty block/ } )
				.click();
			expect(
				await page.evaluate( () =>
					window.wp.data.select( 'core/editor' ).isEditedPostDirty()
				)
			).toBe( false );
		} finally {
			await deleteIfCreated(
				requestUtils,
				createdPage && `/wp/v2/crtxt_documents/${ createdPage.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture && `/wp/v2/crtxt_documents/${ fixture.row.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture && `/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture?.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
		}
	} );

	test( 'keeps row body blocks below the locked header prefix', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		let fixture;
		try {
			fixture = await createRowFixture( requestUtils );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ fixture.row.id }`
			);
			await waitForEditorPost( page, fixture.row.id );
			const addBlockButton = page.getByRole( 'button', {
				name: 'Add block',
				exact: true,
			} );
			await expect( addBlockButton ).toBeEnabled();
			await addBlockButton.click();
			await expect(
				page.locator( '.cortext-inserter-sidebar' )
			).toBeVisible();
			await expect
				.poll( () =>
					page.evaluate( () =>
						window.wp.data
							.select( 'core/editor' )
							.isInserterOpened()
					)
				)
				.toBe( true );
			await addBlockButton.click();
			await expect(
				page.locator( '.cortext-inserter-sidebar' )
			).toHaveCount( 0 );
			await exerciseHeaderGuard( page );
		} finally {
			await deleteIfCreated(
				requestUtils,
				fixture && `/wp/v2/crtxt_documents/${ fixture.row.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture && `/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
			await deleteIfCreated(
				requestUtils,
				fixture?.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
		}
	} );

	test( 'opens a legacy row without saving and persists its header with the first edit', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const fixture = await createRowFixture( requestUtils, { content: '' } );
		const rowPath = `/wp/v2/crtxt_documents/${ fixture.row.id }`;
		const readRow = () =>
			requestUtils.rest( { path: rowPath, params: { context: 'edit' } } );
		const readRevisions = () =>
			requestUtils.rest( { path: `${ rowPath }/revisions` } );

		try {
			const created = await readRow();
			expect( created.content.raw ).toContain(
				'wp:cortext/document-properties'
			);
			await requestUtils.rest( {
				method: 'PUT',
				path: rowPath,
				data: {
					content: created.content.raw.replace(
						/<!-- wp:cortext\/document-properties .*?\/-->/,
						''
					),
				},
			} );
			const before = await readRow();
			expect( before.content.raw ).not.toContain(
				'wp:cortext/document-properties'
			);
			const revisionsBefore = await readRevisions();
			const writes = [];
			page.on( 'request', ( request ) => {
				const url = new URL( request.url() );
				if (
					[ 'POST', 'PUT', 'PATCH' ].includes( request.method() ) &&
					( url.pathname.endsWith( rowPath ) ||
						url.searchParams.get( 'rest_route' ) === rowPath )
				) {
					writes.push( request );
				}
			} );

			const openRow = async () => {
				await admin.visitAdminPage(
					'admin.php',
					`page=cortext&p=/${ fixture.row.id }`
				);
				await waitForEditorPost( page, fixture.row.id );
				await page.waitForFunction(
					( blockName ) =>
						window.wp.data
							.select( 'core/block-editor' )
							.getBlocks()
							.some( ( block ) => block.name === blockName ),
					DOCUMENT_PROPERTIES_BLOCK,
					{ timeout: 30_000 }
				);
			};
			await openRow();
			expect(
				await page.evaluate( () =>
					window.wp.data.select( 'core/editor' ).isEditedPostDirty()
				)
			).toBe( false );
			await admin.visitAdminPage( 'admin.php', 'page=cortext' );
			expect( writes ).toHaveLength( 0 );
			expect( ( await readRow() ).modified_gmt ).toBe(
				before.modified_gmt
			);
			expect(
				( await readRevisions() ).map( ( revision ) => revision.id )
			).toEqual( revisionsBefore.map( ( revision ) => revision.id ) );

			await openRow();
			await page
				.frameLocator( 'iframe[name="editor-canvas"]' )
				.getByRole( 'document', { name: /^Empty block/ } )
				.click();
			await page.keyboard.type( INSERTED_BODY );
			await expect
				.poll( async () => ( await readRow() ).content.raw )
				.toContain( INSERTED_BODY );
			const saved = await readRow();
			expect( saved.content.raw ).toContain(
				'wp:cortext/document-properties'
			);
			expect(
				saved.content.raw.match( /<!-- wp:paragraph/g )
			).toHaveLength( 1 );
		} finally {
			await deleteIfCreated( requestUtils, rowPath );
			await deleteIfCreated(
				requestUtils,
				`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'keeps legacy collection body blocks locked and removes new ones', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		let collection;
		try {
			collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'E2E Collection With Legacy Body',
					status: 'private',
					cortext_collection: true,
					content: paragraphMarkup( COLLECTION_LEGACY_BODY ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ collection.id }`
			);
			await waitForEditorPost( page, collection.id );
			await expectCollectionBodyState( page, collection.id, {
				blockedCount: 0,
				legacyLock: {
					edit: true,
					move: true,
					remove: true,
				},
				legacyPresent: true,
				ownerCount: 1,
			} );

			const pageErrors = [];
			const onPageError = ( error ) => pageErrors.push( error.message );
			page.on( 'pageerror', onPageError );
			try {
				await attemptCollectionBodyMutations( page, collection.id );

				await expectCollectionBodyState( page, collection.id, {
					blockedCount: 0,
					invalidDataViewCount: 0,
					legacyPresent: true,
					ownerCount: 1,
				} );
			} finally {
				page.off( 'pageerror', onPageError );
			}
			expect( pageErrors ).toEqual( [] );
		} finally {
			await deleteIfCreated(
				requestUtils,
				collection && `/wp/v2/crtxt_documents/${ collection.id }`
			);
		}
	} );

	test( 'closes the inserter when opening a collection and keeps its legacy body', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		const sourceTitle = `E2E Switch Source ${ suffix }`;
		const collectionTitle = `E2E Switch Collection ${ suffix }`;
		let sourcePage;
		let collection;
		try {
			sourcePage = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: sourceTitle,
					status: 'private',
					content: bodyMarkup(),
				},
			} );
			collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: collectionTitle,
					status: 'private',
					cortext_collection: true,
					content: paragraphMarkup( COLLECTION_LEGACY_BODY ),
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ sourcePage.id }`
			);
			await waitForEditorPost( page, sourcePage.id );
			await expectParagraphsAfterTitle( page, [ BODY_A, BODY_B ] );
			const addBlockButton = page.getByRole( 'button', {
				name: 'Add block',
				exact: true,
			} );
			await expect( addBlockButton ).toBeEnabled();
			await addBlockButton.click();
			await expect(
				page.locator( '.cortext-inserter-sidebar' )
			).toBeVisible();

			await page
				.locator( '.cortext-sidebar' )
				.getByRole( 'button', {
					name: collectionTitle,
					exact: true,
				} )
				.click();
			await waitForEditorPost( page, collection.id );
			await expect( addBlockButton ).toHaveCount( 0 );
			await expect(
				page.locator( '.cortext-inserter-sidebar' )
			).toHaveCount( 0 );
			await expect
				.poll( () =>
					page.evaluate( () =>
						window.wp.data
							.select( 'core/editor' )
							.isInserterOpened()
					)
				)
				.toBe( false );
			await expectCollectionBodyState( page, collection.id, {
				blockedCount: 0,
				legacyLock: {
					edit: true,
					move: true,
					remove: true,
				},
				legacyPresent: true,
				ownerCount: 1,
			} );

			await page
				.locator( '.cortext-sidebar' )
				.getByRole( 'button', {
					name: sourceTitle,
					exact: true,
				} )
				.click();
			await waitForEditorPost( page, sourcePage.id );
			await expect( addBlockButton ).toBeEnabled();
			await expect(
				page.locator( '.cortext-inserter-sidebar' )
			).toHaveCount( 0 );
		} finally {
			await deleteIfCreated(
				requestUtils,
				sourcePage && `/wp/v2/crtxt_documents/${ sourcePage.id }`
			);
			await deleteIfCreated(
				requestUtils,
				collection && `/wp/v2/crtxt_documents/${ collection.id }`
			);
		}
	} );
} );
