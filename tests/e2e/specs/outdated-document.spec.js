/**
 * E2E coverage for opening a document that changed somewhere else after this
 * window read it: the newer document shows before it can be edited, whichever
 * way it's opened, and neither text is lost without asking.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );
const { uniqueSuffix } = require( '../utils' );

const DOCUMENTS = '/wp/v2/crtxt_documents';
const paragraph = ( text ) =>
	`<!-- wp:paragraph --><p>${ text }</p><!-- /wp:paragraph -->`;

test.describe( 'Opening a document that changed elsewhere', () => {
	let created;
	let start;
	let doc;
	let row;
	let collection;
	let field;

	const create = async ( requestUtils, data ) => {
		const record = await requestUtils.rest( {
			method: 'POST',
			path: DOCUMENTS,
			data: { status: 'private', ...data },
		} );
		created.push( `${ DOCUMENTS }/${ record.id }` );
		return record;
	};
	const read = ( requestUtils, id ) =>
		requestUtils.rest( {
			path: `${ DOCUMENTS }/${ id }`,
			params: { context: 'edit' },
		} );
	const savedText = async ( requestUtils, id ) =>
		( await read( requestUtils, id ) ).content.raw
			.match( /<p>.*?<\/p>/g )
			?.join( '' );
	const change = ( requestUtils, id, data ) =>
		requestUtils.rest( {
			method: 'POST',
			path: `${ DOCUMENTS }/${ id }`,
			data,
		} );
	const addTextElsewhere = ( requestUtils, id ) =>
		change( requestUtils, id, {
			content: paragraph( 'Old' ) + paragraph( 'New from elsewhere' ),
		} );

	const canvas = ( page, index = 0 ) =>
		page
			.locator( 'iframe[name="editor-canvas"]' )
			.nth( index )
			.contentFrame();
	const paragraphs = ( page, index = 0 ) =>
		canvas( page, index ).locator( '[data-type="core/paragraph"]' );
	const treeItem = ( page, { title } ) =>
		page
			.locator( '.cortext-sidebar__title' )
			.and( page.getByRole( 'button', { name: title.raw, exact: true } ) )
			.last();
	const recentItem = async ( page, { title } ) => {
		const sidebar = page.locator( '.cortext-sidebar' );
		const recent = sidebar.getByRole( 'button', {
			name: `Recent: ${ title.raw }`,
		} );
		const expand = sidebar.getByRole( 'button', {
			name: 'Expand Recents',
		} );
		await expect( recent.or( expand ).first() ).toBeVisible();
		if ( await expand.isVisible() ) {
			await expand.click();
		}
		return recent;
	};
	const goTo = async ( page, target ) => {
		await treeItem( page, target ).click();
		await expect(
			canvas( page ).locator( '[data-type="core/post-title"]' )
		).toHaveText( target.title.raw );
	};
	const visit = ( admin, id ) =>
		admin.visitAdminPage( 'admin.php', `page=cortext&p=/${ id }` );
	const isLockRequest = ( id ) => ( url ) =>
		decodeURIComponent( url.href ).includes(
			`/cortext/v1/documents/${ id }/lock`
		);
	const typeInFirstParagraph = async ( page, text, index = 0 ) => {
		await paragraphs( page, index ).first().click();
		await page.keyboard.press( 'End' );
		await page.keyboard.type( text );
	};

	test.beforeEach( async ( { requestUtils } ) => {
		const suffix = `${ uniqueSuffix() }${
			'abcdefghij'[ test.info().parallelIndex % 10 ]
		}`;
		created = [];
		collection = await create( requestUtils, {
			title: `Outdated list ${ suffix }`,
		} );
		field = await requestUtils.rest( {
			method: 'POST',
			path: `/cortext/v1/collections/${ collection.id }/fields`,
			data: { title: 'Owner', type: 'text' },
		} );
		created.push( `/wp/v2/crtxt_fields/${ field.id }` );
		doc = await create( requestUtils, {
			title: `Outdated document ${ suffix }`,
			content: paragraph( 'Old' ),
		} );
		row = await create( requestUtils, {
			title: `Outdated row ${ suffix }`,
			content: paragraph( 'Old' ),
			cortext_trait: collection.id,
		} );
		start = await create( requestUtils, {
			title: `Outdated start ${ suffix }`,
			content: paragraph(
				`See <a class="cortext-mention" data-crtxt-mention="${ doc.id }" href="${ doc.link }">${ doc.title.raw }</a>`
			),
		} );
	} );

	test.afterEach( async ( { page, requestUtils } ) => {
		await page.unrouteAll( { behavior: 'ignoreErrors' } );
		for ( const path of created.reverse() ) {
			await requestUtils
				.rest( { method: 'DELETE', path, params: { force: true } } )
				.catch( () => {} );
		}
	} );

	const openFromPalette = async ( page, title ) => {
		await page.evaluate( () =>
			window.dispatchEvent( new Event( 'cortext:open-command-palette' ) )
		);
		await page.getByPlaceholder( 'Search or run a command' ).fill( title );
		await page.getByRole( 'option', { name: title } ).first().click();
	};
	const openRow = async ( page ) => {
		const item = canvas( page )
			.locator( '.cortext-data-view tbody tr' )
			.filter( { hasText: row.title.raw } );
		await item.hover();
		await item.locator( '.cortext-title-cell__open' ).click();
	};

	const WAYS = {
		'the sidebar': ( page ) => treeItem( page, doc ).click(),
		Recents: async ( page ) => ( await recentItem( page, doc ) ).click(),
		search: ( page ) => openFromPalette( page, doc.title.raw ),
		'a mention': ( page ) =>
			canvas( page )
				.locator( `[data-crtxt-mention="${ doc.id }"]` )
				.click(),
		Back: ( page ) => page.goBack(),
	};

	for ( const [ way, open ] of Object.entries( WAYS ) ) {
		test( `keeps both texts from ${ way }`, async ( {
			admin,
			page,
			requestUtils,
		} ) => {
			await visit( admin, doc.id );
			await expect( paragraphs( page ) ).toHaveText( [ 'Old' ] );
			await goTo( page, start );
			await addTextElsewhere( requestUtils, doc.id );

			await open( page );
			await expect( paragraphs( page ) ).toHaveText( [
				'Old',
				'New from elsewhere',
			] );
			await typeInFirstParagraph( page, ' typed' );

			await expect
				.poll( () => savedText( requestUtils, doc.id ) )
				.toBe( '<p>Old typed</p><p>New from elsewhere</p>' );
		} );
	}

	test( 'keeps both texts from Forward', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		await visit( admin, start.id );
		await expect( paragraphs( page ) ).toHaveCount( 1 );
		await goTo( page, doc );
		await page.goBack();
		await expect(
			canvas( page ).locator( '[data-type="core/post-title"]' )
		).toHaveText( start.title.raw );
		await addTextElsewhere( requestUtils, doc.id );

		await page.goForward();
		await expect( paragraphs( page ) ).toHaveCount( 2 );
		await typeInFirstParagraph( page, ' typed' );
		await expect
			.poll( () => savedText( requestUtils, doc.id ) )
			.toBe( '<p>Old typed</p><p>New from elsewhere</p>' );
	} );

	test( 'keeps both texts of a document that was only in Recents', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		await requestUtils.rest( {
			method: 'POST',
			path: '/cortext/v1/recents',
			data: { id: doc.id },
		} );
		await visit( admin, start.id );
		const recent = await recentItem( page, doc );
		await expect( recent ).toBeVisible();
		await page.waitForFunction(
			( id ) =>
				window.wp.data
					.select( 'core' )
					.hasFinishedResolution( 'getEntityRecord', [
						'postType',
						'crtxt_document',
						id,
					] ),
			doc.id
		);
		await addTextElsewhere( requestUtils, doc.id );

		await recent.click();
		await expect( paragraphs( page ) ).toHaveCount( 2 );
		await typeInFirstParagraph( page, ' typed' );
		await expect
			.poll( () => savedText( requestUtils, doc.id ) )
			.toBe( '<p>Old typed</p><p>New from elsewhere</p>' );
	} );

	test( 'keeps both texts in the side peek of a collection', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		await visit( admin, row.id );
		await expect( paragraphs( page ) ).toHaveText( [ 'Old' ] );
		await goTo( page, collection );
		await addTextElsewhere( requestUtils, row.id );

		await openRow( page );
		await expect( paragraphs( page, 1 ) ).toHaveText( [
			'Old',
			'New from elsewhere',
		] );
		await typeInFirstParagraph( page, ' typed', 1 );
		await expect
			.poll( () => savedText( requestUtils, row.id ) )
			.toBe( '<p>Old typed</p><p>New from elsewhere</p>' );
	} );

	test( 'keeps a property and a title changed elsewhere when the icon changes', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const key = `field-${ field.id }`;
		await visit( admin, row.id );
		await expect( paragraphs( page ) ).toHaveText( [ 'Old' ] );
		await goTo( page, start );
		await change( requestUtils, row.id, {
			title: 'New title',
			meta: { [ key ]: 'Ada' },
		} );

		await page.goBack();
		await expect(
			canvas( page ).locator( '[data-type="core/post-title"]' )
		).toHaveText( 'New title' );
		await page
			.locator( '.cortext-document-inspector__tools' )
			.getByRole( 'button', { name: 'Add', exact: true } )
			.first()
			.click();
		await page
			.locator( '.cortext-document-identity-popover' )
			.getByRole( 'button', { name: '😀', exact: true } )
			.first()
			.evaluate( ( button ) => button.click() );
		await expect
			.poll( async () => {
				const { meta, title } = await read( requestUtils, row.id );
				return [
					!! meta.cortext_document_icon,
					meta[ key ],
					title.raw,
				];
			} )
			.toEqual( [ true, 'Ada', 'New title' ] );
	} );

	test( 'stays read-only until the check answers, and shows the newer text after a retry', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		await visit( admin, doc.id );
		await expect( paragraphs( page ) ).toHaveText( [ 'Old' ] );
		await goTo( page, start );
		await addTextElsewhere( requestUtils, doc.id );

		let fail;
		const failed = new Promise( ( resolve ) => {
			fail = resolve;
		} );
		const isLock = isLockRequest( doc.id );
		await page.route( isLock, async ( route ) => {
			await failed;
			await route.abort();
		} );
		const saves = [];
		page.on( 'request', ( request ) => {
			if (
				request.method() !== 'GET' &&
				new RegExp( `crtxt_documents/${ doc.id }(?!\\d)` ).test(
					decodeURIComponent( request.url() )
				)
			) {
				saves.push( request.url() );
			}
		} );
		await goTo( page, doc );
		const tryToType = async () => {
			await paragraphs( page ).first().click( { force: true } );
			await page.keyboard.type( 'lost' );
			await expect( paragraphs( page ) ).toHaveText( [ 'Old' ] );
		};
		await tryToType();

		fail();
		const retry = page.getByRole( 'button', { name: 'Retry' } );
		await expect( retry ).toBeVisible();
		await tryToType();
		expect( saves ).toEqual( [] );

		await page.unroute( isLock );
		await retry.click();
		await expect( paragraphs( page ) ).toHaveCount( 2 );
		await typeInFirstParagraph( page, ' typed' );
		await expect
			.poll( () => savedText( requestUtils, doc.id ) )
			.toBe( '<p>Old typed</p><p>New from elsewhere</p>' );
	} );

	test.describe( 'with changes not saved here', () => {
		const isSave = ( url ) =>
			new RegExp( `crtxt_documents/${ doc.id }(?!\\d)` ).test(
				decodeURIComponent( url.href )
			);

		// Types while saving fails, leaves for Traits, and comes back once
		// the document changed elsewhere and saving works again.
		const comeBackToConflict = async ( admin, page, requestUtils ) => {
			await visit( admin, doc.id );
			await expect( paragraphs( page ) ).toHaveText( [ 'Old' ] );
			await page.route( isSave, ( route ) =>
				route.request().method() === 'GET'
					? route.continue()
					: route.abort()
			);
			await typeInFirstParagraph( page, ' unsaved' );
			await expect(
				page.getByTestId( 'snackbar' ).filter( {
					hasText: "Couldn't save your changes.",
				} )
			).toBeVisible();
			await page
				.locator( '.cortext-sidebar' )
				.getByRole( 'button', { name: 'Traits', exact: true } )
				.click();
			await expect(
				page.locator( '.cortext-workspace__pane', {
					has: page.locator( 'iframe[name="editor-canvas"]' ),
				} )
			).toHaveAttribute( 'data-active', 'false' );
			await addTextElsewhere( requestUtils, doc.id );
			await page.unroute( isSave );
			await page.goBack();
			await expect(
				page.getByRole( 'button', { name: 'Keep my changes' } )
			).toBeVisible();
			await expect( paragraphs( page ) ).toHaveText( [ 'Old unsaved' ] );
			// Longer than autosave waits.
			await page.waitForTimeout( 2500 );
			expect( await savedText( requestUtils, doc.id ) ).toBe(
				'<p>Old</p><p>New from elsewhere</p>'
			);
		};

		test( 'keeps them when asked, and the other version in History', async ( {
			admin,
			page,
			requestUtils,
		} ) => {
			await comeBackToConflict( admin, page, requestUtils );
			await page
				.getByRole( 'button', { name: 'Keep my changes' } )
				.click();
			await expect
				.poll( () => savedText( requestUtils, doc.id ) )
				.toBe( '<p>Old unsaved</p>' );
			const versions = await requestUtils.rest( {
				path: `${ DOCUMENTS }/${ doc.id }/revisions`,
				params: { context: 'edit' },
			} );
			expect(
				versions.some( ( { content } ) =>
					content.raw.includes( 'New from elsewhere' )
				)
			).toBe( true );
			await typeInFirstParagraph( page, ' more' );
			await expect
				.poll( () => savedText( requestUtils, doc.id ) )
				.toBe( '<p>Old unsaved more</p>' );
		} );

		test( 'shows the newer document when they are discarded', async ( {
			admin,
			page,
			requestUtils,
		} ) => {
			await comeBackToConflict( admin, page, requestUtils );
			await page
				.getByRole( 'button', { name: 'Discard my changes' } )
				.click();
			await expect( paragraphs( page ) ).toHaveCount( 2 );
			await typeInFirstParagraph( page, ' typed' );
			await expect
				.poll( () => savedText( requestUtils, doc.id ) )
				.toBe( '<p>Old typed</p><p>New from elsewhere</p>' );
		} );
	} );

	test.describe( 'a new collection, which saves its columns when it opens', () => {
		const conflict = ( page ) =>
			page.getByRole( 'button', { name: 'Keep my changes' } );

		// The check waits until the columns are saved, and starts from the
		// collection as it was before.
		const changeIconWhileItOpens = async ( { admin, page }, meanwhile ) => {
			let check;
			const checked = new Promise( ( resolve ) => {
				check = resolve;
			} );
			await page.route(
				isLockRequest( collection.id ),
				async ( route ) => {
					await checked;
					await route.continue();
				}
			);
			const answer = page.waitForResponse( ( response ) =>
				isLockRequest( collection.id )( new URL( response.url() ) )
			);
			const columns = page.waitForResponse(
				( response ) =>
					decodeURIComponent( response.url() ).includes(
						`/collections/${ collection.id }/views`
					) &&
					( response.request().method() === 'PUT' ||
						response.request().headers()[
							'x-http-method-override'
						] === 'PUT' )
			);
			await visit( admin, collection.id );
			expect( ( await columns ).ok() ).toBe( true );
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
			await meanwhile?.();
			check();
			await answer;
		};

		test( "isn't taken for a change made elsewhere", async ( {
			admin,
			page,
			requestUtils,
		} ) => {
			await changeIconWhileItOpens( { admin, page } );
			await expect
				.poll(
					async () =>
						( await read( requestUtils, collection.id ) ).meta
							.cortext_document_icon
				)
				.toContain( 'emoji' );
			await expect( conflict( page ) ).toBeHidden();
		} );

		test( 'still asks about a title changed elsewhere meanwhile', async ( {
			admin,
			page,
			requestUtils,
		} ) => {
			await changeIconWhileItOpens( { admin, page }, () =>
				change( requestUtils, collection.id, {
					title: 'Title from elsewhere',
				} )
			);
			await expect( conflict( page ) ).toBeVisible();
			await conflict( page ).click();
			await expect
				.poll( async () => {
					const { meta, title } = await read(
						requestUtils,
						collection.id
					);
					return [ !! meta.cortext_document_icon, title.raw ];
				} )
				.toEqual( [ true, 'Title from elsewhere' ] );
		} );
	} );

	test( "doesn't read an unchanged document again", async ( {
		admin,
		page,
	} ) => {
		await visit( admin, doc.id );
		await expect( paragraphs( page ) ).toHaveText( [ 'Old' ] );
		await goTo( page, start );

		const answer = page.waitForResponse( ( response ) =>
			isLockRequest( doc.id )( new URL( response.url() ) )
		);
		await goTo( page, doc );
		expect( await ( await answer ).json() ).not.toHaveProperty( 'post' );
	} );
} );
