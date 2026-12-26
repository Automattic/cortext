/**
 * E2E coverage for pasting blocks copied in Notion. Notion puts its own
 * records of the blocks on the clipboard next to lossy HTML; the paste
 * converts the records on the server and inserts the result.
 *
 * The test dispatches the paste itself, since the clipboard helpers only
 * carry plain text and HTML. The records follow a copy of Notion's New
 * Hire Onboarding template.
 */

const path = require( 'path' );
const COPY_WITH_DATABASES = require( '../../fixtures/notion-copy-with-databases.json' );
const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

function record( id, type, properties = {}, format = {}, content = [] ) {
	return {
		value: { id, type, properties, format, content, alive: true },
	};
}

const CLIPBOARD = {
	blocks: [
		{
			blockId: 'tip',
			blockSubtree: {
				__version__: 3,
				block: {
					tip: record(
						'tip',
						'callout',
						{ title: [ [ 'Pick the template for their role.' ] ] },
						{ page_icon: '💡' }
					),
				},
			},
		},
		{
			blockId: 'laptop',
			blockSubtree: {
				__version__: 3,
				block: {
					laptop: record( 'laptop', 'to_do', {
						title: [ [ 'Company laptop' ] ],
						checked: [ [ 'Yes' ] ],
					} ),
				},
			},
		},
		{
			blockId: 'faq',
			blockSubtree: {
				__version__: 3,
				block: {
					faq: record(
						'faq',
						'toggle',
						{ title: [ [ 'Who is this for?' ] ] },
						{},
						[ 'answer' ]
					),
					answer: record( 'answer', 'text', {
						title: [ [ 'Every new hire.' ] ],
					} ),
				},
			},
		},
	],
};

// Body blocks only: the document header blocks around the title are skipped.
function readBody( page ) {
	return page.evaluate( () => {
		const blocks = window.wp.data.select( 'core/block-editor' ).getBlocks();
		const titleIndex = blocks.findIndex(
			( block ) => block.name === 'core/post-title'
		);
		return blocks
			.slice( titleIndex + 1 )
			.filter(
				( block ) => ! block.name.startsWith( 'cortext/document-' )
			)
			.map( ( block ) => ( {
				name: block.name,
				inner: block.innerBlocks.map( ( inner ) => ( {
					name: inner.name,
					checked: inner.attributes.checked,
					content: String( inner.attributes.content ?? '' ),
				} ) ),
			} ) );
	} );
}

// Opens a new document and pastes into its empty line what Notion puts on
// the clipboard: its records of the blocks, its HTML and its plain text.
// It pastes into the last block of `type`, an empty line by default, or with
// nothing focused when that's null.
async function pasteIntoNewDocument(
	{ admin, editor, requestUtils },
	{
		records,
		html,
		text = html,
		title = 'E2E Notion Paste',
		content = '',
		type = 'core/paragraph',
		dragged = false,
		tree,
		cells,
	}
) {
	const doc = await requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: { title, status: 'private', content },
	} );
	await admin.visitAdminPage( 'admin.php', `page=cortext&p=/${ doc.id }` );
	await editor.canvas.locator( '.wp-block-post-title' ).waitFor();
	const target = type
		? editor.canvas.locator( `[data-type="${ type }"]` ).last()
		: editor.page.locator( 'body' );
	if ( type ) {
		await target.click();
	}
	const paste = () =>
		target.evaluate(
			( element, clipboard ) => {
				const view = element.ownerDocument.defaultView;
				const data = new view.DataTransfer();
				if ( clipboard.cells ) {
					data.setData(
						'text/_notion-table',
						JSON.stringify( clipboard.cells )
					);
				} else {
					data.setData(
						clipboard.dragged
							? 'text/_notion-multi-text-production'
							: 'text/_notion-blocks-v3-production',
						JSON.stringify(
							clipboard.dragged
								? {
										blockSelection: clipboard.records,
										tree: clipboard.tree,
								  }
								: clipboard.records
						)
					);
					data.setData( 'text/html', clipboard.html );
				}
				data.setData( 'text/plain', clipboard.text );
				// The browser fires it on the text that has the cursor.
				const { anchorNode } = view.getSelection();
				const focused =
					anchorNode?.nodeType === view.Node.TEXT_NODE
						? anchorNode.parentElement
						: anchorNode;
				return ! (
					( clipboard.type && focused ) ||
					element
				).dispatchEvent(
					new view.ClipboardEvent( 'paste', {
						bubbles: true,
						cancelable: true,
						clipboardData: data,
					} )
				);
			},
			{ records, html, text, type, dragged, tree, cells }
		);
	// The editor listens a moment after it shows.
	await expect.poll( paste ).toBe( true );
	return doc;
}

async function deleteDocument( requestUtils, doc ) {
	if ( doc?.id ) {
		await requestUtils.rest( {
			method: 'DELETE',
			path: `/wp/v2/crtxt_documents/${ doc.id }`,
			params: { force: true },
		} );
	}
}

test.describe( 'pasting from Notion', () => {
	test( 'converts Notion blocks instead of pasting its HTML', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		let doc;
		try {
			doc = await pasteIntoNewDocument(
				{ admin, editor, requestUtils },
				{ records: CLIPBOARD, html: '<p>&lt;aside&gt;</p>' }
			);

			await expect
				.poll( () => readBody( page ) )
				.toEqual( [
					{
						name: 'cortext/callout',
						inner: [
							{
								name: 'core/paragraph',
								checked: undefined,
								content: 'Pick the template for their role.',
							},
						],
					},
					{
						name: 'core/list',
						inner: [
							{
								name: 'core/list-item',
								checked: true,
								content: 'Company laptop',
							},
						],
					},
					{
						name: 'core/details',
						inner: [
							{
								name: 'core/paragraph',
								checked: undefined,
								content: 'Every new hire.',
							},
						],
					},
				] );
		} finally {
			await deleteDocument( requestUtils, doc );
		}
	} );

	test( "pastes Notion's HTML when Notion left blocks out of the copy", async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		let doc;
		try {
			doc = await pasteIntoNewDocument(
				{ admin, editor, requestUtils },
				{
					// Notion only names some blocks, like a column list of
					// links to pages; its HTML has them.
					records: {
						blocks: [ CLIPBOARD.blocks[ 0 ], { blockId: 'links' } ],
					},
					html: '<h2>Agenda</h2><p>First item</p>',
				}
			);

			await expect
				.poll( () => readBody( page ) )
				.toEqual( [
					{ name: 'core/heading', inner: [] },
					{ name: 'core/paragraph', inner: [] },
				] );
		} finally {
			await deleteDocument( requestUtils, doc );
		}
	} );

	test( 'pastes the databases Notion leaves out as links', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		const { blocks: records, html, text } = COPY_WITH_DATABASES;
		let doc;
		try {
			doc = await pasteIntoNewDocument(
				{ admin, editor, requestUtils },
				{ records, html, text }
			);
			await expect
				.poll( async () =>
					( await readBody( page ) ).filter(
						( { name } ) => name === 'cortext/callout'
					)
				)
				.toHaveLength( 3 );
			for ( const name of [ 'Courses', 'To-do’s', 'Clubs' ] ) {
				await expect(
					editor.canvas.getByRole( 'link', { name } )
				).toHaveAttribute( 'href', /www\.notion\.so/ );
			}
			await expect(
				page.locator( '.components-snackbar', {
					hasText: 'Databases were pasted as links',
				} )
			).toBeVisible();
		} finally {
			await deleteDocument( requestUtils, doc );
		}
	} );

	test( 'says when Notion copied nothing', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		let doc;
		try {
			doc = await pasteIntoNewDocument(
				{ admin, editor, requestUtils },
				{
					records: {
						blocks: [
							{
								blockId: 'empty',
								blockSubtree: {
									__version__: 3,
									block: { empty: record( 'empty', 'text' ) },
								},
							},
						],
					},
					html: '<!-- notionvc: 1 -->',
				}
			);
			await expect(
				page.locator( '.components-snackbar', {
					hasText: 'There was nothing to paste',
				} )
			).toBeVisible();
		} finally {
			await deleteDocument( requestUtils, doc );
		}
	} );

	test( 'converts blocks selected by dragging over their text', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		let doc;
		try {
			doc = await pasteIntoNewDocument(
				{ admin, editor, requestUtils },
				{
					records: CLIPBOARD,
					html: '<p>&lt;aside&gt;</p>',
					dragged: true,
				}
			);
			await expect
				.poll( async () =>
					( await readBody( page ) ).map( ( { name } ) => name )
				)
				.toEqual( [ 'cortext/callout', 'core/list', 'core/details' ] );
		} finally {
			await deleteDocument( requestUtils, doc );
		}
	} );

	test( 'links the databases a drag skipped, in their place', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		const node = ( id, children = [] ) => ( { value: { id }, children } );
		let doc;
		try {
			doc = await pasteIntoNewDocument(
				{ admin, editor, requestUtils },
				{
					records: CLIPBOARD,
					html: '<p>&lt;aside&gt;</p>',
					dragged: true,
					tree: node( 'page', [
						node( 'tip' ),
						node( 'd4e48c40-9da4-4a08-be3d-9611ea0eb4a5' ),
						node( 'laptop' ),
						node( 'faq' ),
					] ),
				}
			);
			await expect
				.poll( async () =>
					( await readBody( page ) ).map( ( { name } ) => name )
				)
				.toEqual( [
					'cortext/callout',
					'core/paragraph',
					'core/list',
					'core/details',
				] );
			await expect(
				editor.canvas.getByRole( 'link', { name: 'Notion database' } )
			).toHaveAttribute(
				'href',
				'https://www.notion.so/d4e48c409da44a08be3d9611ea0eb4a5'
			);
			await expect(
				page.locator( '.components-snackbar', {
					hasText: 'duplicate it into your own Notion first',
				} )
			).toBeVisible();
		} finally {
			await deleteDocument( requestUtils, doc );
		}
	} );

	test( 'makes a table of cells copied from a database', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		const row = ( ...texts ) =>
			texts.map( ( text ) => [
				[ [ text ] ],
				{ table: 'block', id: text, spaceId: 'space' },
			] );
		let doc;
		try {
			doc = await pasteIntoNewDocument(
				{ admin, editor, requestUtils },
				{
					cells: [
						row( 'Kate Lewis', 'Marketing' ),
						row( 'Ashley Graham', 'Design' ),
					],
					text: 'Kate Lewis\tMarketing\nAshley Graham\tDesign',
				}
			);
			const table = editor.canvas.locator( '[data-type="core/table"]' );
			await expect( table.locator( 'tr' ) ).toHaveCount( 2 );
			await expect( table.locator( 'td' ) ).toHaveText( [
				'Kate Lewis',
				'Marketing',
				'Ashley Graham',
				'Design',
			] );
			await expect(
				page.locator( '.components-snackbar', {
					hasText: 'The table has no column names',
				} )
			).toBeVisible();
		} finally {
			await deleteDocument( requestUtils, doc );
		}
	} );

	test( "says when only the rows' titles were pasted", async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		const row = record( 'row', 'page', {
			title: [ [ 'Kate Lewis' ] ],
			JjHz: [ [ 'Marketing' ] ],
		} );
		row.value.parent_table = 'collection';
		let doc;
		try {
			doc = await pasteIntoNewDocument(
				{ admin, editor, requestUtils },
				{
					records: {
						blocks: [
							{
								blockId: 'row',
								blockSubtree: {
									__version__: 3,
									block: { row },
								},
							},
						],
					},
					html: '<h1>Kate Lewis</h1>',
				}
			);
			await expect(
				editor.canvas.getByText( 'Kate Lewis' )
			).toBeVisible();
			await expect(
				page.locator( '.components-snackbar', {
					hasText: 'Only the titles of the rows were pasted',
				} )
			).toBeVisible();
		} finally {
			await deleteDocument( requestUtils, doc );
		}
	} );

	test( "pastes Notion's text into a code block", async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		let doc;
		try {
			doc = await pasteIntoNewDocument(
				{ admin, editor, requestUtils },
				{
					records: {
						blocks: [
							{
								blockId: 'code',
								blockSubtree: {
									__version__: 3,
									block: {
										code: record( 'code', 'code', {
											title: [ [ 'pnpm test' ] ],
											language: [ [ 'Shell' ] ],
										} ),
									},
								},
							},
						],
					},
					html: '<pre><code>pnpm test</code></pre>',
					text: 'pnpm test',
					content:
						'<!-- wp:code --><pre class="wp-block-code"><code></code></pre><!-- /wp:code -->',
					type: 'core/code',
				}
			);

			await expect
				.poll( () =>
					page.evaluate( () =>
						window.wp.data
							.select( 'core/block-editor' )
							.getBlocks()
							.filter( ( block ) => block.name === 'core/code' )
							.map( ( block ) =>
								String( block.attributes.content )
							)
					)
				)
				.toEqual( [ 'pnpm test' ] );
		} finally {
			await deleteDocument( requestUtils, doc );
		}
	} );

	test( 'keeps an embed an embed when its plain text is a lone link', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		const url = 'https://www.youtube.com/watch?v=notion-paste-e2e';
		// The embed's preview stays offline.
		await page.route( /oembed\/1\.0\/proxy/, ( route ) =>
			route.fulfill( {
				status: 404,
				contentType: 'application/json',
				body: JSON.stringify( {
					code: 'oembed_invalid_url',
					message: 'Not Found',
					data: { status: 404 },
				} ),
			} )
		);
		let doc;
		try {
			doc = await pasteIntoNewDocument(
				{ admin, editor, requestUtils },
				{
					records: {
						blocks: [
							{
								blockId: 'video',
								blockSubtree: {
									__version__: 3,
									block: {
										video: record( 'video', 'video', {
											source: [ [ url ] ],
										} ),
									},
								},
							},
						],
					},
					html: `<p><a href="${ url }">${ url }</a></p>`,
					text: url,
				}
			);

			await expect
				.poll( () => readBody( page ) )
				.toEqual( [ { name: 'core/embed', inner: [] } ] );
			await expect(
				editor.canvas.getByRole( 'listbox', { name: 'Paste as' } )
			).toHaveCount( 0 );
		} finally {
			await deleteDocument( requestUtils, doc );
		}
	} );
} );

// The structure of a copy of Notion's Lean FAQ template: a button, callouts
// holding toggles, images inside those, and columns with a quote.
function image( id ) {
	return record( id, 'image', {
		source: [ [ `attachment:${ id }:${ id }.png` ] ],
	} );
}

function line( id, text, type = 'text', content = [] ) {
	return record( id, type, { title: [ [ text ] ] }, {}, content );
}

function subtree( ...records ) {
	return {
		blockId: records[ 0 ].value.id,
		blockSubtree: {
			__version__: 3,
			block: Object.fromEntries(
				records.map( ( entry ) => [ entry.value.id, entry ] )
			),
		},
	};
}

const LEAN_FAQ = {
	records: {
		blocks: [
			subtree( line( 'button', 'Add a new category', 'button' ) ),
			subtree(
				record(
					'using',
					'callout',
					{ title: [ [ 'Using it', [ [ 'b' ], [ 'h', 'red' ] ] ] ] },
					{ page_icon: '❓' },
					[ 'who', 'copy' ]
				),
				line( 'who', 'Who is it for?', 'toggle', [ 'anyone' ] ),
				line( 'anyone', 'Anyone.' ),
				line( 'copy', 'How do I copy it?', 'toggle', [
					'shot',
					'rule',
				] ),
				image( 'shot' ),
				record( 'rule', 'divider' )
			),
			subtree( image( 'banner' ) ),
			subtree(
				record( 'columns', 'column_list', {}, {}, [ 'left', 'right' ] ),
				record( 'left', 'column', {}, { column_ratio: 0.25 }, [
					'avatar',
				] ),
				image( 'avatar' ),
				record( 'right', 'column', {}, { column_ratio: 0.75 }, [
					'thanks',
				] ),
				line( 'thanks', 'Thanks!', 'quote' )
			),
		],
	},
	html: '<p>&lt;aside&gt;</p>',
};
const LEAN_FAQ_BLOCKS = [
	'core/paragraph',
	'cortext/callout',
	'core/image',
	'core/columns',
];

// Notion's files are out of reach here, so their copies are answered by the
// test: each waits until `release()`, and the ones named in `failing` fail.
const FILE_ROUTE = /notion(\/|%2F)paste(\/|%2F)file/;
async function holdFiles( page, requestUtils, uploaded ) {
	const media =
		uploaded ??
		( await requestUtils.uploadMedia(
			path.join( __dirname, '../../../assets/brand/icon-light.png' )
		) );
	const requested = [];
	const failing = new Set();
	let release;
	const released = new Promise( ( resolve ) => {
		release = resolve;
	} );
	await page.route( FILE_ROUTE, async ( route ) => {
		const { url, document_id: documentId } = route.request().postDataJSON();
		requested.push( documentId );
		await released;
		const fails = [ ...failing ].some( ( name ) => url.includes( name ) );
		await route
			.fulfill( {
				status: fails ? 502 : 200,
				contentType: 'application/json',
				body: JSON.stringify(
					fails
						? { code: 'cortext_notion_media_failed', message: '' }
						: { id: media.id, url: media.source_url }
				),
			} )
			// The page may be gone by now.
			.catch( () => {} );
	} );
	return { media, failing, requested, release };
}

// Every image in the document, nested ones included: its file's name while
// it's only in Notion, or the attachment it was copied to.
function readImages( page ) {
	return page.evaluate( () => {
		const { getBlocksByName, getBlockAttributes } =
			window.wp.data.select( 'core/block-editor' );
		return getBlocksByName( 'core/image' ).map( ( clientId ) => {
			const { id, url } = getBlockAttributes( clientId );
			return url.includes( 'www.notion.so' )
				? url.match( /attachment%3A(\w+)/ )[ 1 ]
				: id;
		} );
	} );
}

async function bodyNames( page ) {
	return ( await readBody( page ) ).map( ( { name } ) => name );
}

// What a document's saved content has of Notion's addresses and of a copy.
async function readSaved( requestUtils, doc, media ) {
	const { content } = await requestUtils.rest( {
		path: `/wp/v2/crtxt_documents/${ doc.id }`,
		params: { context: 'edit' },
	} );
	return {
		inNotion: content.raw.split( 'src="https://www.notion.so' ).length - 1,
		copied:
			content.raw.split( `class="wp-image-${ media.id }"` ).length - 1,
	};
}

function notice( page, hasText ) {
	return page.locator( '.components-snackbar', { hasText } );
}

const SAVE = { timeout: 15_000 };

test.describe( 'files of a paste from Notion', () => {
	let files;
	let doc;

	test.beforeEach( async ( { page, requestUtils } ) => {
		files = await holdFiles( page, requestUtils );
		// Leaving while files are on the way asks first.
		page.on( 'dialog', ( dialog ) => dialog.accept() );
	} );

	test.afterEach( async ( { requestUtils } ) => {
		files.release();
		await deleteDocument( requestUtils, doc );
		await requestUtils.deleteMedia( files.media.id );
	} );

	test( 'shows the blocks first and copies the files afterwards, whatever happens to the blocks', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		doc = await pasteIntoNewDocument(
			{ admin, editor, requestUtils },
			LEAN_FAQ
		);
		await expect.poll( () => bodyNames( page ) ).toEqual( LEAN_FAQ_BLOCKS );
		expect( await readImages( page ) ).toEqual( [
			'shot',
			'banner',
			'avatar',
		] );
		await expect(
			notice( page, 'Copying files from Notion: 1 of 3' )
		).toBeVisible();

		// Edit one and move it to the top, and delete another.
		await page.evaluate( () => {
			const { select, dispatch } = window.wp.data;
			const { getBlocksByName, getBlockAttributes, getBlocks } =
				select( 'core/block-editor' );
			const find = ( name ) =>
				getBlocksByName( 'core/image' ).find( ( clientId ) =>
					getBlockAttributes( clientId ).url.includes( name )
				);
			const { updateBlockAttributes, moveBlockToPosition, removeBlock } =
				dispatch( 'core/block-editor' );
			updateBlockAttributes( find( 'banner' ), { alt: 'A banner' } );
			moveBlockToPosition(
				find( 'banner' ),
				'',
				'',
				getBlocks().findIndex(
					( { name } ) => name === 'core/paragraph'
				)
			);
			removeBlock( find( 'avatar' ) );
		} );

		// Let Notion's addresses be saved first: the copies have to be saved
		// after them on their own.
		await expect
			.poll( () => readSaved( requestUtils, doc, files.media ), SAVE )
			.toEqual( { inNotion: 2, copied: 0 } );
		files.release();
		const { id } = files.media;
		await expect.poll( () => readImages( page ) ).toEqual( [ id, id ] );
		await expect( notice( page, 'Copying files' ) ).toHaveCount( 0 );

		await expect
			.poll( () => readSaved( requestUtils, doc, files.media ), SAVE )
			.toEqual( { inNotion: 0, copied: 2 } );
	} );

	test( 'follows undo and redo around the copy', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		const undo = () =>
			page.evaluate( () =>
				window.wp.data.dispatch( 'core/editor' ).undo()
			);
		const redo = () =>
			page.evaluate( () =>
				window.wp.data.dispatch( 'core/editor' ).redo()
			);
		doc = await pasteIntoNewDocument(
			{ admin, editor, requestUtils },
			LEAN_FAQ
		);
		await expect.poll( () => bodyNames( page ) ).toEqual( LEAN_FAQ_BLOCKS );

		await undo();
		await expect.poll( () => readImages( page ) ).toEqual( [] );
		await expect( notice( page, 'Copying files' ) ).toHaveCount( 0 );
		await redo();
		await expect.poll( () => readImages( page ) ).toHaveLength( 3 );

		const addLine = ( content ) =>
			page.evaluate( ( text ) => {
				const { createBlock } = window.wp.blocks;
				window.wp.data
					.dispatch( 'core/block-editor' )
					.insertBlocks(
						createBlock( 'core/paragraph', { content: text } )
					);
			}, content );
		const lines = async () => ( await bodyNames( page ) ).length;
		await addLine( 'Before the copy' );
		files.release();
		const { id } = files.media;
		await expect.poll( () => readImages( page ) ).toEqual( [ id, id, id ] );
		await addLine( 'After the copy' );
		await expect.poll( lines ).toBe( 6 );

		// The copy isn't a step to undo, it leaves the others as they were,
		// and none of them brings Notion's addresses back.
		await undo();
		await expect.poll( lines ).toBe( 5 );
		await undo();
		await expect.poll( lines ).toBe( 4 );
		await expect.poll( () => readImages( page ) ).toEqual( [ id, id, id ] );
		await undo();
		await expect.poll( () => readImages( page ) ).toEqual( [] );
		await redo();
		await redo();
		await redo();
		await expect.poll( lines ).toBe( 6 );
		await expect.poll( () => readImages( page ) ).toEqual( [ id, id, id ] );
	} );

	test( 'says when a file fails and tries it again', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		files.failing.add( 'banner' );
		files.release();
		doc = await pasteIntoNewDocument(
			{ admin, editor, requestUtils },
			LEAN_FAQ
		);
		const { id } = files.media;
		await expect
			.poll( () => readImages( page ) )
			.toEqual( [ id, 'banner', id ] );
		const warning = notice( page, "1 file couldn't be copied" );
		await expect( warning ).toBeVisible();

		// A second round counts from one.
		await page.unroute( FILE_ROUTE );
		files = await holdFiles( page, requestUtils, files.media );
		await warning.getByRole( 'button', { name: 'Try again' } ).click();
		await expect(
			notice( page, 'Copying files from Notion: 1 of 1' )
		).toBeVisible();
		files.release();
		await expect.poll( () => readImages( page ) ).toEqual( [ id, id, id ] );
		await expect( warning ).toHaveCount( 0 );
	} );

	test( 'finishes a document that was left halfway when it opens again', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		doc = await pasteIntoNewDocument(
			{ admin, editor, requestUtils },
			LEAN_FAQ
		);
		await expect.poll( () => readImages( page ) ).toHaveLength( 3 );

		await page.locator( '.cortext-sidebar__quick-action--traits' ).click();
		await expect(
			notice( page, 'Some files are still only in Notion' )
		).toBeVisible();

		files.release();
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ doc.id }`
		);
		const { id } = files.media;
		await expect
			.poll( () => readImages( page ).catch( () => [] ), SAVE )
			.toEqual( [ id, id, id ] );
		await expect
			.poll( () => readSaved( requestUtils, doc, files.media ), SAVE )
			.toEqual( { inNotion: 0, copied: 3 } );
	} );

	test( 'says files are left when going to another document', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		const other = await requestUtils.rest( {
			method: 'POST',
			path: '/wp/v2/crtxt_documents',
			data: { title: 'E2E Other', status: 'private', content: '' },
		} );
		try {
			doc = await pasteIntoNewDocument(
				{ admin, editor, requestUtils },
				LEAN_FAQ
			);
			await expect.poll( () => readImages( page ) ).toHaveLength( 3 );
			await page
				.locator( '.cortext-sidebar' )
				.getByText( 'E2E Other' )
				.click();
			await expect(
				editor.canvas.locator( '.wp-block-post-title' )
			).toHaveText( 'E2E Other' );
			await expect(
				notice( page, 'Some files are still only in Notion' )
			).toBeVisible();
			expect( files.requested ).toEqual( [ doc.id ] );
		} finally {
			await deleteDocument( requestUtils, other );
		}
	} );

	test( 'puts what is pasted on the title in the body', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		files.release();
		doc = await pasteIntoNewDocument(
			{ admin, editor, requestUtils },
			{ ...LEAN_FAQ, title: '', type: 'core/post-title' }
		);
		await expect.poll( () => bodyNames( page ) ).toEqual( LEAN_FAQ_BLOCKS );
		// The title stays empty with the cursor in it, ready for a name.
		await page.keyboard.type( 'My FAQ' );
		await expect(
			editor.canvas.locator( '.wp-block-post-title' )
		).toHaveText( 'My FAQ' );
	} );

	test( 'puts what is pasted with nothing focused at the end', async ( {
		admin,
		editor,
		page,
		requestUtils,
	} ) => {
		files.release();
		doc = await pasteIntoNewDocument(
			{ admin, editor, requestUtils },
			{
				...LEAN_FAQ,
				content:
					'<!-- wp:paragraph --><p>Already here</p><!-- /wp:paragraph -->',
				type: null,
			}
		);
		await expect
			.poll( () => bodyNames( page ) )
			.toEqual( [ 'core/paragraph', ...LEAN_FAQ_BLOCKS ] );
	} );
} );
