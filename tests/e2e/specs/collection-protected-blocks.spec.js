/**
 * E2E coverage for the blocks a collection is made of: its title, properties
 * and data view. Nothing typed, pasted or cut can replace them.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const DOCUMENTS = '/wp/v2/crtxt_documents';
const SAVED_VIEW = 'My saved view';
const LOADED = { timeout: 15_000 };
const PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAGklEQVR42mP8z8BQz0AEYBxVSFUBAAAcZgP9vyv3NwAAAABJRU5ErkJggg==',
	'base64'
);

function view( slug, title ) {
	return { slug, title, view: { type: 'table', fields: [] } };
}

test.describe( 'Protected blocks of a collection', () => {
	const created = [];
	let pageErrors;
	let collection;

	const canvas = ( page ) =>
		page.frameLocator( 'iframe[name="editor-canvas"]' );
	const title = ( page ) =>
		canvas( page ).locator( '[data-type="core/post-title"]' );
	const savedView = ( page, name = SAVED_VIEW ) =>
		canvas( page ).getByRole( 'tab', { name } );
	const rootBlocks = ( page ) =>
		page.evaluate( () =>
			window.wp.data
				.select( 'core/block-editor' )
				.getBlocks()
				.map( ( { clientId, name } ) => `${ name } ${ clientId }` )
		);
	const saved = ( requestUtils, id ) =>
		requestUtils.rest( {
			path: `${ DOCUMENTS }/${ id }`,
			params: { context: 'edit' },
		} );

	async function createCollection( requestUtils, name, viewTitle ) {
		const { id } = await requestUtils.rest( {
			method: 'POST',
			path: DOCUMENTS,
			data: { title: name, status: 'private', cortext_collection: true },
		} );
		created.push( id );
		await requestUtils.rest( {
			method: 'PUT',
			path: `/cortext/v1/collections/${ id }/views`,
			data: {
				view_list: [
					view( 'default', 'Table' ),
					view( 'saved', viewTitle ),
				],
			},
		} );
		return { id };
	}

	async function open( admin, page, { id }, viewTitle ) {
		await admin.visitAdminPage( 'admin.php', `page=cortext&p=/${ id }` );
		await expect( savedView( page, viewTitle ) ).toBeVisible( LOADED );
	}

	// The first press selects the title's text, the second every block.
	async function selectEverything( page, pageUtils ) {
		await title( page ).click();
		await pageUtils.pressKeys( 'primary+a', { times: 2 } );
		await expect
			.poll( () =>
				page.evaluate( () => {
					const store = window.wp.data.select( 'core/block-editor' );
					return (
						store.getSelectedBlockCount() === store.getBlockCount()
					);
				} )
			)
			.toBe( true );
	}

	test.beforeEach( async ( { admin, page, requestUtils } ) => {
		pageErrors = [];
		page.on( 'pageerror', ( error ) => pageErrors.push( error.message ) );
		collection = await createCollection(
			requestUtils,
			'E2E Protected',
			SAVED_VIEW
		);
		await open( admin, page, collection );
	} );

	test.afterEach( async ( { requestUtils } ) => {
		for ( const id of created.splice( 0 ) ) {
			await requestUtils.rest( {
				method: 'DELETE',
				path: `${ DOCUMENTS }/${ id }`,
				params: { force: true },
			} );
		}
	} );

	test( 'keeps the title just typed and the cursor in it on Enter', async ( {
		page,
		requestUtils,
	} ) => {
		const before = await rootBlocks( page );
		await title( page ).click();
		await page.keyboard.press( 'End' );
		await page.keyboard.type( ' list' );
		await page.keyboard.press( 'Enter' );
		await page.keyboard.type( ' two' );

		await expect( title( page ) ).toHaveText( 'E2E Protected list two' );
		expect( await rootBlocks( page ) ).toEqual( before );
		await expect
			.poll(
				async () =>
					( await saved( requestUtils, collection.id ) ).title.raw,
				{ timeout: 10000 }
			)
			.toBe( 'E2E Protected list two' );
		expect( pageErrors ).toEqual( [] );
	} );

	const replacements = {
		Enter: ( { page } ) => page.keyboard.press( 'Enter' ),
		'a letter': ( { page } ) => page.keyboard.type( 'x' ),
		Backspace: ( { page } ) => page.keyboard.press( 'Backspace' ),
		cut: ( { pageUtils } ) => pageUtils.pressKeys( 'primary+x' ),
		'pasted text': async ( { pageUtils } ) => {
			pageUtils.setClipboardData( { plainText: 'One\n\nTwo' } );
			await pageUtils.pressKeys( 'primary+v' );
		},
	};
	for ( const [ name, replace ] of Object.entries( replacements ) ) {
		test( `keeps the blocks with everything selected on ${ name }`, async ( {
			admin,
			page,
			pageUtils,
			requestUtils,
		} ) => {
			const before = await rootBlocks( page );
			await selectEverything( page, pageUtils );
			await replace( { page, pageUtils } );
			await expectCollectionKept( {
				admin,
				page,
				requestUtils,
				before,
			} );
		} );
	}

	test( 'keeps the blocks when another collection is pasted over it', async ( {
		admin,
		page,
		pageUtils,
		requestUtils,
	} ) => {
		const other = await createCollection(
			requestUtils,
			'E2E Copied',
			'Copied view'
		);
		await open( admin, page, other, 'Copied view' );
		await selectEverything( page, pageUtils );
		await pageUtils.pressKeys( 'primary+c' );

		await open( admin, page, collection );
		const before = await rootBlocks( page );
		await selectEverything( page, pageUtils );
		await pageUtils.pressKeys( 'primary+v' );
		await expectCollectionKept( { admin, page, requestUtils, before } );
	} );

	// Edits the title afterwards, so autosave also sends the blocks.
	async function expectCollectionKept( {
		admin,
		page,
		requestUtils,
		before,
	} ) {
		// What replaced a block would show up a render later.
		await page.evaluate(
			() =>
				new Promise( ( resolve ) =>
					window.requestAnimationFrame( () =>
						window.requestAnimationFrame( resolve )
					)
				)
		);
		expect( await rootBlocks( page ) ).toEqual( before );
		await title( page ).click();
		await page.keyboard.press( 'End' );
		await page.keyboard.type( ' kept' );
		await expect
			.poll(
				async () =>
					( await saved( requestUtils, collection.id ) ).title.raw,
				{ timeout: 10000 }
			)
			.toBe( 'E2E Protected kept' );
		const { content } = await saved( requestUtils, collection.id );
		expect( content.raw ).toMatch(
			/wp:post-title \{"level":1.*wp:cortext\/document-properties.*wp:cortext\/data-view/s
		);

		await open( admin, page, collection );
		expect( pageErrors ).toEqual( [] );
	}

	test( 'keeps the blocks when an image is dropped on it', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const before = await rootBlocks( page );
		const uploads = [];
		page.on( 'request', ( request ) => {
			if (
				request.method() === 'POST' &&
				decodeURIComponent( request.url() ).includes( '/wp/v2/media' )
			) {
				uploads.push( request.url() );
			}
		} );
		// The editor works out where a file would land every 200 ms.
		await title( page ).evaluate(
			async ( element, bytes ) => {
				const { DataTransfer, DragEvent, File, setTimeout } =
					element.ownerDocument.defaultView;
				const dataTransfer = new DataTransfer();
				dataTransfer.items.add(
					new File( [ new Uint8Array( bytes ) ], 'image.png', {
						type: 'image/png',
					} )
				);
				const { left, bottom, width } = element.getBoundingClientRect();
				const drag = ( type ) =>
					element.dispatchEvent(
						new DragEvent( type, {
							bubbles: true,
							cancelable: true,
							composed: true,
							dataTransfer,
							clientX: left + width / 2,
							clientY: bottom - 6,
						} )
					);
				drag( 'dragenter' );
				for ( let i = 0; i < 4; i++ ) {
					drag( 'dragover' );
					await new Promise( ( resolve ) =>
						setTimeout( resolve, 150 )
					);
				}
				drag( 'drop' );
			},
			[ ...PNG ]
		);
		await expectCollectionKept( { admin, page, requestUtils, before } );
		expect( uploads ).toEqual( [] );
	} );

	test( 'saves the cover added above the title', async ( {
		page,
		requestUtils,
	} ) => {
		await title( page ).hover();
		await canvas( page )
			.getByRole( 'button', { name: 'Add cover' } )
			.click();
		const modal = page.locator( '.media-modal' );
		await modal.locator( 'input[type="file"]' ).first().setInputFiles( {
			name: 'collection-cover.png',
			mimeType: 'image/png',
			buffer: PNG,
		} );
		await expect( modal.locator( '.attachment.selected img' ) ).toBeVisible(
			LOADED
		);
		await modal.locator( '.media-button-select' ).click();

		await expect(
			canvas( page ).locator( '.cortext-document-cover-block__image' )
		).toBeVisible( LOADED );
		await expect
			.poll(
				async () =>
					( await saved( requestUtils, collection.id ) ).content.raw,
				{ timeout: 10000 }
			)
			.toContain( 'wp:cortext/document-cover' );
		const { featured_media: media } = await saved(
			requestUtils,
			collection.id
		);
		await requestUtils.rest( {
			method: 'DELETE',
			path: `/wp/v2/media/${ media }`,
			params: { force: true },
		} );
		expect( pageErrors ).toEqual( [] );
	} );

	test( 'still takes an icon', async ( { page } ) => {
		await page.evaluate( ( id ) => {
			window.wp.data
				.dispatch( 'core' )
				.editEntityRecord( 'postType', 'crtxt_document', id, {
					meta: {
						cortext_document_icon: JSON.stringify( {
							type: 'emoji',
							value: 'P',
						} ),
					},
				} );
		}, collection.id );
		await expect
			.poll( async () =>
				( await rootBlocks( page ) ).map(
					( block ) => block.split( ' ' )[ 0 ]
				)
			)
			.toEqual( [
				'cortext/document-icon',
				'core/post-title',
				'cortext/document-properties',
				'cortext/data-view',
			] );
		await expect( savedView( page ) ).toBeVisible();
	} );
} );
