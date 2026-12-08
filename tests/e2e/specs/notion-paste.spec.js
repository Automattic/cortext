/**
 * E2E coverage for pasting blocks copied in Notion. Notion puts its own
 * records of the blocks on the clipboard next to lossy HTML; the paste
 * converts the records on the server and inserts the result.
 *
 * The test dispatches the paste itself, since the clipboard helpers only
 * carry plain text and HTML. The records follow a copy of Notion's New
 * Hire Onboarding template.
 */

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
// It pastes into the last block of `type`, an empty line by default.
async function pasteIntoNewDocument(
	{ admin, editor, requestUtils },
	{ records, html, text = html, content = '', type = 'core/paragraph' }
) {
	const doc = await requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: { title: 'E2E Notion Paste', status: 'private', content },
	} );
	await admin.visitAdminPage( 'admin.php', `page=cortext&p=/${ doc.id }` );
	const paragraph = editor.canvas.locator( `[data-type="${ type }"]` ).last();
	await paragraph.click();
	await paragraph.evaluate(
		( element, clipboard ) => {
			const view = element.ownerDocument.defaultView;
			const data = new view.DataTransfer();
			data.setData(
				'text/_notion-blocks-v3-production',
				JSON.stringify( clipboard.records )
			);
			data.setData( 'text/html', clipboard.html );
			data.setData( 'text/plain', clipboard.text );
			element.dispatchEvent(
				new view.ClipboardEvent( 'paste', {
					bubbles: true,
					cancelable: true,
					clipboardData: data,
				} )
			);
		},
		{ records, html, text }
	);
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
