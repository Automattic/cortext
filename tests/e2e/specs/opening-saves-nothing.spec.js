/**
 * E2E coverage for opening documents without saving them.
 *
 * The editor adds the blocks a document lacks (an empty paragraph, the title,
 * the icon, the properties) when it opens. Those only reach the server with
 * the person's first edit, so reading a document leaves its modified date,
 * its last editor and its versions alone. The columns an embedded table adds
 * or drops by itself wait for that edit too.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const SUFFIX = Date.now().toString( 36 ).slice( -4 );
const ICON = JSON.stringify( { type: 'emoji', value: '🌱' } );
const PARAGRAPH = '<!-- wp:paragraph --><p>Hello</p><!-- /wp:paragraph -->';
const DOCUMENTS = '/wp/v2/crtxt_documents';
// Autosave waits 800 ms after a change.
const AUTOSAVE_WAIT = 2500;

test.describe( 'Opening a document', () => {
	const created = [];
	let collection;

	const createDocument = async ( requestUtils, data ) => {
		const record = await requestUtils.rest( {
			method: 'POST',
			path: DOCUMENTS,
			data: { status: 'private', ...data },
		} );
		created.push( record.id );
		return record.id;
	};

	const readDocument = async ( requestUtils, id ) => {
		const [ record, revisions ] = await Promise.all( [
			requestUtils.rest( {
				path: `${ DOCUMENTS }/${ id }`,
				params: { context: 'edit' },
			} ),
			requestUtils.rest( { path: `${ DOCUMENTS }/${ id }/revisions` } ),
		] );
		return {
			content: record.content.raw,
			modified: record.modified_gmt,
			revisions: revisions.length,
		};
	};

	// Requests that save the document.
	const watchSaves = ( page, id ) => {
		const saves = [];
		page.on( 'request', ( request ) => {
			const url = decodeURIComponent( request.url() );
			if (
				request.method() !== 'GET' &&
				new RegExp( `crtxt_documents/${ id }(?!\\d)` ).test( url )
			) {
				saves.push( url );
			}
		} );
		return saves;
	};

	const waitForBlocks = async ( page, id, names ) => {
		await page.waitForFunction(
			( [ postId, expected ] ) => {
				const { select } = window.wp.data;
				const blocks = select( 'core' )
					.getEditedEntityRecord(
						'postType',
						'crtxt_document',
						postId
					)
					?.blocks?.map( ( block ) => block.name );
				return expected.every( ( name ) => blocks?.includes( name ) );
			},
			[ id, names ],
			{ timeout: 15_000 }
		);
	};

	const isChanged = ( page, id ) =>
		page.evaluate(
			( postId ) =>
				window.wp.data
					.select( 'core' )
					.hasEditsForEntityRecord(
						'postType',
						'crtxt_document',
						postId
					),
			id
		);

	const open = ( admin, id, query = '' ) =>
		admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ id }${ query }`
		);

	test.beforeAll( async ( { requestUtils } ) => {
		collection = await createDocument( requestUtils, {
			title: `E2E Opening ${ SUFFIX }`,
		} );
		const field = await requestUtils.rest( {
			method: 'POST',
			path: `/cortext/v1/collections/${ collection }/fields`,
			data: { title: 'Owner', type: 'text' },
		} );
		created.fieldId = field.id;
		// A table without documents has no column headers.
		await createDocument( requestUtils, {
			title: `Listed ${ SUFFIX }`,
			cortext_trait: collection,
		} );
	} );

	test.afterAll( async ( { requestUtils } ) => {
		const paths = created
			.map( ( id ) => `${ DOCUMENTS }/${ id }` )
			.reverse();
		for ( const path of [
			...paths,
			`/wp/v2/crtxt_fields/${ created.fieldId }`,
			`/wp/v2/crtxt_fields/${ created.copyId }`,
		] ) {
			await requestUtils
				.rest( { method: 'DELETE', path, params: { force: true } } )
				.catch( () => {} );
		}
	} );

	// Each case leaves out blocks that the editor adds when it opens.
	const CASES = [
		{
			name: 'an empty document',
			adds: [ 'core/post-title', 'core/paragraph' ],
		},
		{
			name: 'a document without header blocks',
			update: { content: PARAGRAPH },
			adds: [ 'core/post-title' ],
		},
		{
			name: 'a document whose icon was set through the API',
			data: { content: PARAGRAPH },
			update: { meta: { cortext_document_icon: ICON } },
			adds: [ 'cortext/document-icon' ],
		},
	];

	for ( const { name, data, update, adds } of CASES ) {
		for ( const place of [ 'full page', 'peek' ] ) {
			test( `${ name } saves nothing until it is edited (${ place })`, async ( {
				admin,
				page,
				requestUtils,
			} ) => {
				const id = await createDocument( requestUtils, {
					title: `Opened ${ SUFFIX }`,
					cortext_trait: collection,
					...data,
				} );
				if ( update ) {
					await requestUtils.rest( {
						method: 'POST',
						path: `${ DOCUMENTS }/${ id }`,
						data: update,
					} );
				}
				const before = await readDocument( requestUtils, id );
				const saves = watchSaves( page, id );

				if ( place === 'peek' ) {
					await open( admin, collection, `&peek=side:${ id }` );
				} else {
					await open( admin, id );
				}
				const blocks = [ ...adds, 'cortext/document-properties' ];
				await waitForBlocks( page, id, blocks );
				await page.waitForTimeout( AUTOSAVE_WAIT );

				expect( saves ).toEqual( [] );
				expect( await isChanged( page, id ) ).toBe( false );

				// There is nothing to undo yet, so the added blocks stay.
				await page.evaluate( () =>
					window.wp.data.dispatch( 'core' ).undo()
				);
				await waitForBlocks( page, id, blocks );
				await page.waitForTimeout( AUTOSAVE_WAIT );
				expect( saves ).toEqual( [] );
				expect( await isChanged( page, id ) ).toBe( false );
				expect( await readDocument( requestUtils, id ) ).toEqual(
					before
				);

				// The first edit saves the added blocks along with the text.
				await page
					.locator( 'iframe[name="editor-canvas"]' )
					.nth( place === 'peek' ? 1 : 0 )
					.contentFrame()
					.locator( '[data-type="core/paragraph"]' )
					.first()
					.click();
				await page.keyboard.type( 'Edited' );
				await expect
					.poll(
						async () =>
							( await readDocument( requestUtils, id ) ).content
					)
					.toContain( 'Edited' );
				const { content } = await readDocument( requestUtils, id );
				for ( const block of blocks ) {
					expect( content ).toContain(
						`<!-- wp:${ block.replace( 'core/', '' ) }`
					);
				}
			} );
		}
	}

	const embed = ( fields ) => {
		const view = { type: 'table', fields };
		return `<!-- wp:cortext/data-view ${ JSON.stringify( {
			collectionId: collection,
			default_view: view,
			view_list: [ { title: 'Table', slug: 'table', view } ],
		} ) } /-->`;
	};

	const columnHeader = ( page, name ) =>
		page
			.frameLocator( 'iframe[name="editor-canvas"]' )
			.locator( 'thead .cortext-column-header-trigger' )
			.filter( { hasText: name } );

	// A table adds the columns it lacks and drops those of deleted properties.
	for ( const [ name, fields ] of [
		[ 'without properties', () => [] ],
		[
			'with a deleted property',
			() => [ 'title', `field-${ created.fieldId }`, 'field-999999999' ],
		],
	] ) {
		test( `an embedded table ${ name } saves nothing until it is edited`, async ( {
			admin,
			page,
			requestUtils,
		} ) => {
			const id = await createDocument( requestUtils, {
				title: `Embedded ${ SUFFIX }`,
				content: embed( fields() ),
			} );
			const before = await readDocument( requestUtils, id );
			const saves = watchSaves( page, id );

			await open( admin, id );
			const header = columnHeader( page, 'Owner' );
			await expect( header ).toBeVisible( { timeout: 15_000 } );
			await page.waitForTimeout( AUTOSAVE_WAIT );

			expect( saves ).toEqual( [] );
			expect( await isChanged( page, id ) ).toBe( false );
			expect( await readDocument( requestUtils, id ) ).toEqual( before );

			// Each change someone makes is saved, also right after the
			// table's own.
			for ( const [ item, direction ] of [
				[ 'Sort ascending', 'asc' ],
				[ 'Sort descending', 'desc' ],
			] ) {
				await header.press( 'Enter' );
				await page.getByRole( 'menuitemradio', { name: item } ).click();
				await expect
					.poll(
						async () =>
							( await readDocument( requestUtils, id ) ).content
					)
					.toContain( `"direction":"${ direction }"` );
			}
			const { content } = await readDocument( requestUtils, id );
			expect( content ).not.toContain( 'field-999999999' );
			expect( content ).toContain( `field-${ created.fieldId }` );
		} );
	}

	test( 'a property duplicated from an embedded table keeps its column', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const id = await createDocument( requestUtils, {
			title: `Duplicated ${ SUFFIX }`,
			content: embed( [ 'title', `field-${ created.fieldId }` ] ),
		} );
		await open( admin, id );
		await columnHeader( page, 'Owner' ).press( 'Enter', {
			timeout: 15_000,
		} );
		const [ response ] = await Promise.all( [
			page.waitForResponse( ( res ) =>
				decodeURIComponent( res.url() ).includes( '/duplicate' )
			),
			page.getByRole( 'menuitem', { name: 'Duplicate' } ).click(),
		] );
		const copy = await response.json();
		created.copyId = copy.id;

		await expect
			.poll(
				async () => ( await readDocument( requestUtils, id ) ).content
			)
			.toContain( `field-${ copy.id }` );
	} );
} );
