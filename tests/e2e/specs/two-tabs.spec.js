/**
 * E2E coverage for one person writing in the same document in two tabs: what
 * the first one saved stays, and the second asks before replacing it. Changes
 * that don't touch each other are both saved without asking.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );
const { uniqueSuffix } = require( '../utils' );

const DOCUMENTS = '/wp/v2/crtxt_documents';
const PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
	'base64'
);
const paragraph = ( text ) =>
	`<!-- wp:paragraph --><p>${ text }</p><!-- /wp:paragraph -->`;

test.describe( 'The same document in two tabs', () => {
	let created;
	let collection;
	let fields;
	let row;
	let other;
	let second;

	const create = async ( requestUtils, data ) => {
		const record = await requestUtils.rest( {
			method: 'POST',
			path: DOCUMENTS,
			data: { status: 'private', ...data },
		} );
		created.push( `${ DOCUMENTS }/${ record.id }` );
		return record;
	};
	const change = ( requestUtils, data ) =>
		requestUtils.rest( {
			method: 'POST',
			path: `${ DOCUMENTS }/${ row.id }`,
			data,
		} );
	// The document as it's stored, in short.
	const saved = async ( requestUtils ) => {
		const { title, content, meta, ...rest } = await requestUtils.rest( {
			path: `${ DOCUMENTS }/${ row.id }`,
			params: { context: 'edit' },
		} );
		const icon = meta.cortext_document_icon;
		return {
			title: title.raw,
			text: content.raw.match( /<p>.*?<\/p>/g )?.join( '' ),
			owner: meta[ `field-${ fields.Owner }` ],
			city: meta[ `field-${ fields.City }` ],
			icon: icon ? JSON.parse( icon ).value : '',
			cover: rest.featured_media,
		};
	};

	const canvas = ( page, index = 0 ) =>
		page
			.locator( 'iframe[name="editor-canvas"]' )
			.nth( index )
			.contentFrame();
	const paragraphs = ( page, index = 0 ) =>
		canvas( page, index ).locator( '[data-type="core/paragraph"]' );
	const title = ( page, index = 0 ) =>
		canvas( page, index ).locator( '[data-type="core/post-title"]' );
	const property = ( page, name, index = 0 ) =>
		canvas( page, index ).getByRole( 'textbox', { name, exact: true } );
	const keep = ( page ) =>
		page.getByRole( 'button', { name: 'Keep my changes' } );
	const discard = ( page ) =>
		page.getByRole( 'button', { name: 'Discard my changes' } );

	const open = async ( page, id = row.id ) => {
		await page.goto( `/wp-admin/admin.php?page=cortext&p=/${ id }` );
		await expect( title( page ) ).toBeVisible();
	};
	// Waits for the lock too, since nothing can be edited before.
	const openRowTab = async ( page ) => {
		const lock = page
			.waitForResponse( ( { url } ) =>
				decodeURIComponent( url() ).includes( `/${ row.id }/lock` )
			)
			.catch( () => {} );
		await open( page );
		await lock;
		await expect( paragraphs( page ) ).toHaveText( [ 'Old' ] );
	};
	const openBoth = async ( page ) => {
		second = await page.context().newPage();
		await openRowTab( page );
		await openRowTab( second );
	};
	const typeAtEnd = async ( page, locator, text ) => {
		await locator.click();
		await page.keyboard.press( 'End' );
		await page.keyboard.type( text );
	};
	const typeText = ( page, text, index = 0 ) =>
		typeAtEnd( page, paragraphs( page, index ).first(), text );
	const typeTitle = ( page, text ) => typeAtEnd( page, title( page ), text );
	const pickIcon = async ( page, emoji ) => {
		await page
			.locator( '.cortext-document-inspector__tools' )
			.getByRole( 'button' )
			.first()
			.click();
		await page
			.locator( '.cortext-document-identity-popover' )
			.getByRole( 'button', { name: emoji, exact: true } )
			.first()
			.evaluate( ( button ) => button.click() );
	};
	const addCover = async ( page ) => {
		await title( page ).hover();
		await canvas( page )
			.getByRole( 'button', { name: 'Add cover' } )
			.click();
		const modal = page.locator( '.media-modal:visible' );
		await modal.locator( 'input[type="file"]' ).first().setInputFiles( {
			name: 'cover.png',
			mimeType: 'image/png',
			buffer: PNG,
		} );
		await expect( modal.locator( '.attachment.selected img' ) ).toBeVisible(
			{ timeout: 15000 }
		);
		await modal.locator( '.media-button-select' ).click();
	};
	// Tabs of one test browser are always visible, so this stands for
	// coming back to one.
	const comeBack = ( page ) =>
		page.evaluate( () =>
			document.dispatchEvent( new Event( 'visibilitychange' ) )
		);
	const writesOf = ( page ) => {
		const writes = [];
		page.on( 'response', ( response ) => {
			if (
				response.request().method() !== 'GET' &&
				new RegExp( `crtxt_documents/${ row.id }(?!\\d)` ).test(
					decodeURIComponent( response.url() )
				)
			) {
				writes.push( response.status() );
			}
		} );
		return writes;
	};
	const expectNoNotice = async ( page ) => {
		// Longer than autosave waits.
		await page.waitForTimeout( 2500 );
		await expect( keep( page ) ).toHaveCount( 0 );
		await expect(
			page.getByText( "Couldn't save your changes." )
		).toHaveCount( 0 );
	};

	test.beforeEach( async ( { requestUtils } ) => {
		const suffix = `${ uniqueSuffix() }${
			'abcdefghij'[ test.info().parallelIndex % 10 ]
		}`;
		created = [];
		fields = {};
		second = null;
		collection = await create( requestUtils, {
			title: `Trips ${ suffix }`,
		} );
		for ( const name of [ 'Owner', 'City' ] ) {
			const field = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ collection.id }/fields`,
				data: { title: name, type: 'text' },
			} );
			fields[ name ] = field.id;
			created.push( `/wp/v2/crtxt_fields/${ field.id }` );
		}
		row = await create( requestUtils, {
			title: 'Lisbon',
			content: paragraph( 'Old' ),
			cortext_trait: collection.id,
		} );
		other = await create( requestUtils, {
			title: `Elsewhere ${ suffix }`,
			content: paragraph( 'Elsewhere' ),
		} );
	} );

	test.afterEach( async ( { page, requestUtils } ) => {
		await page.unrouteAll( { behavior: 'ignoreErrors' } );
		await second?.close();
		for ( const path of created.reverse() ) {
			await requestUtils
				.rest( { method: 'DELETE', path, params: { force: true } } )
				.catch( () => {} );
		}
	} );

	const SAME_PART = {
		'the text': {
			part: 'text',
			first: ( page ) => typeText( page, ' one' ),
			second: ( page ) => typeText( page, ' two' ),
			values: [ '<p>Old one</p>', '<p>Old two</p>' ],
			shown: ( page ) =>
				expect( paragraphs( page ) ).toHaveText( [ 'Old two' ] ),
		},
		'the title': {
			part: 'title',
			first: ( page ) => typeTitle( page, ' one' ),
			second: ( page ) => typeTitle( page, ' two' ),
			values: [ 'Lisbon one', 'Lisbon two' ],
			shown: ( page ) =>
				expect( title( page ) ).toHaveText( 'Lisbon two' ),
		},
		'a property': {
			part: 'owner',
			first: ( page ) => property( page, 'Owner' ).fill( 'Ada' ),
			second: ( page ) => property( page, 'Owner' ).fill( 'Grace' ),
			values: [ 'Ada', 'Grace' ],
			shown: ( page ) =>
				expect( property( page, 'Owner' ) ).toHaveValue( 'Grace' ),
		},
		'the icon': {
			part: 'icon',
			first: ( page ) => pickIcon( page, '😀' ),
			second: ( page ) => pickIcon( page, '😃' ),
			values: [ '😀', '😃' ],
			shown: ( page ) =>
				expect(
					canvas( page ).locator(
						'[data-type="cortext/document-icon"]'
					)
				).toContainText( '😃' ),
		},
	};
	for ( const [ name, { part, values, shown, ...write } ] of Object.entries(
		SAME_PART
	) ) {
		test( `asks before replacing ${ name } saved in the other tab`, async ( {
			page,
			requestUtils,
		} ) => {
			const isSaved = ( value ) =>
				expect
					.poll( async () => ( await saved( requestUtils ) )[ part ] )
					.toBe( value );
			await openBoth( page );
			await write.first( page );
			await isSaved( values[ 0 ] );

			await write.second( second );
			await expect( keep( second ) ).toBeVisible();
			await shown( second );
			await expectNoNotice( page );
			await isSaved( values[ 0 ] );
			await expect(
				second.getByText( "Couldn't save your changes." )
			).toHaveCount( 0 );

			await keep( second ).click();
			await isSaved( values[ 1 ] );
			await expect( keep( second ) ).toHaveCount( 0 );
			await shown( second );

			// The tab goes on as usual, on top of what was kept.
			await typeText( second, ' more' );
			await expect
				.poll( async () => ( await saved( requestUtils ) ).text )
				.toMatch( / more<\/p>$/ );
			await expectNoNotice( second );
		} );
	}

	test( 'asks before a cover replaces the text saved in the other tab, and keeps it in History', async ( {
		page,
		requestUtils,
	} ) => {
		await openBoth( page );
		await typeText( page, ' one' );
		await expect
			.poll( async () => ( await saved( requestUtils ) ).text )
			.toBe( '<p>Old one</p>' );

		await addCover( second );
		await expect( keep( second ) ).toBeVisible();
		expect( await saved( requestUtils ) ).toMatchObject( {
			text: '<p>Old one</p>',
			cover: 0,
		} );
		await expect(
			canvas( second ).locator( '.cortext-document-cover-block__image' )
		).toBeVisible();

		await keep( second ).click();
		await expect
			.poll( async () => ( await saved( requestUtils ) ).cover )
			.toBeGreaterThan( 0 );
		const versions = await requestUtils.rest( {
			path: `${ DOCUMENTS }/${ row.id }/revisions`,
			params: { context: 'edit' },
		} );
		expect(
			versions.some( ( { content } ) =>
				content.raw.includes( 'Old one' )
			)
		).toBe( true );
	} );

	test( 'shows what the other tab saved when its own changes are discarded', async ( {
		page,
		requestUtils,
	} ) => {
		await openBoth( page );
		await property( page, 'Owner' ).fill( 'Ada' );
		await typeText( page, ' one' );
		await expect
			.poll( () => saved( requestUtils ) )
			.toMatchObject( { owner: 'Ada', text: '<p>Old one</p>' } );
		await property( second, 'Owner' ).fill( 'Grace' );
		await expect( keep( second ) ).toBeVisible();
		await expect( property( second, 'Owner' ) ).toHaveValue( 'Grace' );

		await discard( second ).click();
		await expect( property( second, 'Owner' ) ).toHaveValue( 'Ada' );
		await expect( paragraphs( second ) ).toHaveText( [ 'Old one' ] );
		await property( second, 'Owner' ).fill( 'Joan' );
		await expect
			.poll( () => saved( requestUtils ) )
			.toMatchObject( { owner: 'Joan', text: '<p>Old one</p>' } );
	} );

	test( 'saves changes that touch different parts without asking', async ( {
		page,
		requestUtils,
	} ) => {
		await openBoth( page );
		await typeText( page, ' one' );
		await property( page, 'Owner' ).fill( 'Ada' );
		await expect
			.poll( () => saved( requestUtils ) )
			.toMatchObject( { owner: 'Ada', text: '<p>Old one</p>' } );

		await typeTitle( second, ' two' );
		await property( second, 'City' ).fill( 'Lisbon' );
		await expect
			.poll( () => saved( requestUtils ) )
			.toEqual( {
				title: 'Lisbon two',
				text: '<p>Old one</p>',
				owner: 'Ada',
				city: 'Lisbon',
				icon: '',
				cover: 0,
			} );
		await expectNoNotice( second );
	} );

	test.describe( 'with people', () => {
		let me;
		let leo;
		const people = async ( requestUtils ) =>
			(
				await requestUtils.rest( {
					path: `${ DOCUMENTS }/${ row.id }`,
					params: { context: 'edit' },
				} )
			).meta[ `field-${ fields.Team }` ];
		const team = ( page ) =>
			canvas( page ).getByRole( 'button', { name: 'Team', exact: true } );
		const addLeo = async ( page ) => {
			await team( page ).click();
			await page
				.locator( '.cortext-person-edit__results' )
				.getByRole( 'button', { name: leo.name } )
				.click();
		};
		const remove = ( page, name ) =>
			page.getByRole( 'button', { name: `Remove ${ name }` } ).click();

		test.beforeEach( async ( { requestUtils } ) => {
			me = await requestUtils.rest( { path: '/wp/v2/users/me' } );
			const login = `leo${ uniqueSuffix() }`.toLowerCase();
			leo = await requestUtils.createUser( {
				username: login,
				email: `${ login }@example.com`,
				password: `${ login }-password`,
				roles: [ 'editor' ],
			} );
			created.push( `/wp/v2/users/${ leo.id }?reassign=${ me.id }` );
			const field = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ collection.id }/fields`,
				data: { title: 'Team', type: 'person' },
			} );
			fields.Team = field.id;
			created.push( `/wp/v2/crtxt_fields/${ field.id }` );
			await change( requestUtils, {
				meta: { [ `field-${ field.id }` ]: [ me.id ] },
			} );
		} );

		test( 'saves a person added and then removed', async ( {
			page,
			requestUtils,
		} ) => {
			await openRowTab( page );
			await addLeo( page );
			await expect
				.poll( () => people( requestUtils ) )
				.toEqual( [ me.id, leo.id ] );
			await remove( page, leo.name );
			await expect
				.poll( () => people( requestUtils ) )
				.toEqual( [ me.id ] );
		} );

		test( 'asks before replacing them, and keeps them along with an icon', async ( {
			page,
			requestUtils,
		} ) => {
			await openBoth( page );
			await addLeo( page );
			await expect
				.poll( () => people( requestUtils ) )
				.toEqual( [ me.id, leo.id ] );

			// The icon is picked while the answer is on its way.
			let answer;
			const picked = new Promise( ( resolve ) => {
				answer = resolve;
			} );
			await second.route(
				( url ) =>
					decodeURIComponent( url.href ).includes(
						`crtxt_documents/${ row.id }`
					),
				async ( route ) => {
					if ( route.request().method() !== 'GET' ) {
						await picked;
					}
					await route.fallback();
				}
			);
			await team( second ).click();
			await remove( second, me.name );
			await second.keyboard.press( 'Escape' );
			await pickIcon( second, '😀' );
			answer();
			await expect( keep( second ) ).toBeVisible();
			expect( await people( requestUtils ) ).toEqual( [ me.id, leo.id ] );
			// It asks again if something was still being saved.
			await expect( async () => {
				await keep( second ).click( { timeout: 1000 } );
				await expect( keep( second ) ).toHaveCount( 0, {
					timeout: 2000,
				} );
			} ).toPass();
			await expect.poll( () => people( requestUtils ) ).toEqual( [] );
			await expect
				.poll( async () => ( await saved( requestUtils ) ).icon )
				.toBe( '😀' );
			await expectNoNotice( second );
		} );
	} );

	test( 'asks at the side of a collection too', async ( {
		page,
		requestUtils,
	} ) => {
		second = await page.context().newPage();
		await openRowTab( page );
		await open( second, collection.id );
		const item = canvas( second )
			.locator( '.cortext-data-view tbody tr' )
			.filter( { hasText: 'Lisbon' } );
		await item.hover();
		await item.locator( '.cortext-title-cell__open' ).click();
		await expect( paragraphs( second, 1 ) ).toHaveText( [ 'Old' ] );

		await typeText( page, ' one' );
		await property( page, 'Owner' ).fill( 'Ada' );
		await expect
			.poll( () => saved( requestUtils ) )
			.toMatchObject( { owner: 'Ada', text: '<p>Old one</p>' } );
		await property( second, 'Owner', 1 ).fill( 'Grace' );
		await expect( keep( second ) ).toBeVisible();
		await expect( property( second, 'Owner', 1 ) ).toHaveValue( 'Grace' );
		await keep( second ).click();
		await expect
			.poll( () => saved( requestUtils ) )
			.toMatchObject( { owner: 'Grace', text: '<p>Old one</p>' } );
		await expect( property( second, 'Owner', 1 ) ).toHaveValue( 'Grace' );
		await expect( paragraphs( second, 1 ) ).toHaveText( [ 'Old one' ] );
	} );

	test( 'takes in what changed when coming back to a tab', async ( {
		page,
		requestUtils,
	} ) => {
		await openBoth( page );
		// What's typed in a tab stays on screen, over what's stored.
		await typeText( second, ' two' );
		await expect
			.poll( async () => ( await saved( requestUtils ) ).text )
			.toBe( '<p>Old two</p>' );
		await comeBack( page );
		await expect( paragraphs( page ) ).toHaveText( [ 'Old two' ] );

		await typeText( page, ' one' );
		await property( page, 'Owner' ).fill( 'Ada' );
		await expect
			.poll( () => saved( requestUtils ) )
			.toMatchObject( { owner: 'Ada', text: '<p>Old two one</p>' } );
		await comeBack( second );
		await expect( paragraphs( second ) ).toHaveText( [ 'Old two one' ] );
		await expect( property( second, 'Owner' ) ).toHaveValue( 'Ada' );

		await typeText( second, ' two' );
		await expect
			.poll( async () => ( await saved( requestUtils ) ).text )
			.toBe( '<p>Old two one two</p>' );
		await expectNoNotice( second );
	} );

	test( "stays in the document when what was just typed can't be saved", async ( {
		page,
		requestUtils,
	} ) => {
		await openBoth( page );
		await typeText( page, ' one' );
		await expect
			.poll( async () => ( await saved( requestUtils ) ).text )
			.toBe( '<p>Old one</p>' );
		await typeText( second, ' two' );
		await second
			.locator( '.cortext-sidebar__title' )
			.and(
				second.getByRole( 'button', {
					name: other.title.raw,
					exact: true,
				} )
			)
			.last()
			.click();
		await expect( keep( second ) ).toBeVisible();
		await expect( paragraphs( second ) ).toHaveText( [ 'Old two' ] );
		expect( ( await saved( requestUtils ) ).text ).toBe( '<p>Old one</p>' );
	} );

	test( 'asks in a tab left open since the day before', async ( {
		page,
		requestUtils,
	} ) => {
		await openRowTab( page );
		// Its nonce and its lock are over, and the text is newer.
		await change( requestUtils, { content: paragraph( 'Newer' ) } );
		await page.evaluate( () => {
			window.wp.apiFetch.nonceMiddleware.nonce = 'expired';
		} );
		await typeText( page, ' two' );
		await expect( keep( page ) ).toBeVisible();
		await expect( paragraphs( page ) ).toHaveText( [ 'Old two' ] );
		expect( ( await saved( requestUtils ) ).text ).toBe( '<p>Newer</p>' );
	} );

	for ( const [ name, leave ] of [
		[
			'another document',
			async ( page ) => {
				await page
					.locator( '.cortext-sidebar__title' )
					.filter( { hasText: other.title.raw } )
					.last()
					.click();
				await expect( paragraphs( page ) ).toHaveText( [
					'Elsewhere',
				] );
			},
		],
		[
			'another page',
			( page ) => page.goto( '/wp-admin/options-general.php' ),
		],
	] ) {
		test( `shows the newer version when going back from ${ name }`, async ( {
			page,
			requestUtils,
		} ) => {
			await openBoth( page );
			await typeText( second, ' two' );
			await expect
				.poll( async () => ( await saved( requestUtils ) ).text )
				.toBe( '<p>Old two</p>' );
			await leave( second );
			await typeText( page, ' one' );
			await expect( keep( page ) ).toBeVisible();
			await keep( page ).click();
			await expect
				.poll( async () => ( await saved( requestUtils ) ).text )
				.toBe( '<p>Old one</p>' );

			await second.goBack();
			await expect( paragraphs( second ) ).toHaveText( [ 'Old one' ] );
			await typeText( second, ' two' );
			await expect
				.poll( async () => ( await saved( requestUtils ) ).text )
				.toBe( '<p>Old one two</p>' );
			await expectNoNotice( second );
		} );
	}

	test.describe( 'in one tab', () => {
		test( "doesn't ask while writing on a slow connection", async ( {
			page,
			requestUtils,
		} ) => {
			await openRowTab( page );
			const writes = writesOf( page );
			await page.route( /crtxt_documents/, async ( route ) => {
				await new Promise( ( resolve ) => setTimeout( resolve, 900 ) );
				await route.continue().catch( () => {} );
			} );
			for ( const word of [ ' a', ' b', ' c' ] ) {
				await typeText( page, word );
				await typeTitle( page, word );
				await property( page, 'Owner' ).fill( `Ada${ word }` );
				await property( page, 'City' ).fill( `Lisbon${ word }` );
				await page.waitForTimeout( 700 );
			}
			await pickIcon( page, '😀' );
			await expect
				.poll( () => saved( requestUtils ), { timeout: 20000 } )
				.toEqual( {
					title: 'Lisbon a b c',
					text: '<p>Old a b c</p>',
					owner: 'Ada c',
					city: 'Lisbon c',
					icon: '😀',
					cover: 0,
				} );
			await expectNoNotice( page );
			expect( writes ).not.toContain( 409 );
		} );

		test( 'keeps a property saved before the icon', async ( {
			page,
			requestUtils,
		} ) => {
			await openRowTab( page );
			await property( page, 'City' ).fill( 'Lisbon' );
			await expect
				.poll( async () => ( await saved( requestUtils ) ).city )
				.toBe( 'Lisbon' );
			await expectNoNotice( page );
			await pickIcon( page, '😀' );
			await expect
				.poll( async () => ( await saved( requestUtils ) ).icon )
				.toBe( '😀' );
			await expectNoNotice( page );
			expect( ( await saved( requestUtils ) ).city ).toBe( 'Lisbon' );
			await expect( property( page, 'City' ) ).toHaveValue( 'Lisbon' );
		} );

		test( "doesn't ask after a save whose answer got lost", async ( {
			page,
			requestUtils,
		} ) => {
			await openRowTab( page );
			let lost = 0;
			await page.route( /crtxt_documents/, async ( route ) => {
				if ( route.request().method() === 'GET' || lost ) {
					return route.continue();
				}
				await route.fetch();
				await route.abort();
				lost++;
			} );
			await typeText( page, ' one' );
			await expect.poll( () => lost ).toBe( 1 );
			await page.keyboard.type( ' two' );
			await expect
				.poll( async () => ( await saved( requestUtils ) ).text )
				.toBe( '<p>Old one two</p>' );
			await expect( keep( page ) ).toHaveCount( 0 );
			await typeText( page, ' three' );
			await expect
				.poll( async () => ( await saved( requestUtils ) ).text )
				.toBe( '<p>Old one two three</p>' );
			await expect( keep( page ) ).toHaveCount( 0 );
		} );

		test( "doesn't ask after renaming it from the sidebar", async ( {
			page,
			requestUtils,
		} ) => {
			await requestUtils.rest( {
				method: 'POST',
				path: `${ DOCUMENTS }/${ other.id }`,
				data: { content: paragraph( 'Old' ) },
			} );
			row = other;
			await openRowTab( page );
			const writes = writesOf( page );
			await typeText( page, ' one' );
			const sidebar = page.locator( '.cortext-sidebar' );
			await sidebar
				.locator( '.cortext-sidebar__title' )
				.filter( { hasText: other.title.raw } )
				.last()
				.click( { button: 'right' } );
			await page.getByRole( 'menuitem', { name: 'Rename' } ).click();
			const input = sidebar.locator( '.cortext-sidebar__rename input' );
			await input.fill( 'Porto' );
			await input.press( 'Enter' );
			await typeText( page, ' two' );
			await typeTitle( page, ' three' );
			await expect
				.poll( () => saved( requestUtils ) )
				.toMatchObject( {
					title: 'Porto three',
					text: '<p>Old one two</p>',
				} );
			await expectNoNotice( page );
			expect( writes ).not.toContain( 409 );
		} );

		test( "doesn't ask after something else changed another part", async ( {
			page,
			requestUtils,
		} ) => {
			await openRowTab( page );
			const writes = writesOf( page );
			await typeText( page, ' one' );
			await expect
				.poll( async () => ( await saved( requestUtils ) ).text )
				.toBe( '<p>Old one</p>' );
			await change( requestUtils, {
				title: 'Porto',
				meta: { [ `field-${ fields.Owner }` ]: 'Ada' },
			} );
			await typeText( page, ' two' );
			await expect
				.poll( () => saved( requestUtils ) )
				.toMatchObject( {
					title: 'Porto',
					owner: 'Ada',
					text: '<p>Old one two</p>',
				} );
			// It came back with the save, so it's what's edited now.
			await expect( title( page ) ).toHaveText( 'Porto' );
			await typeTitle( page, ' two' );
			await expect
				.poll( async () => ( await saved( requestUtils ) ).title )
				.toBe( 'Porto two' );
			await expectNoNotice( page );
			expect( writes ).not.toContain( 409 );
		} );
	} );
} );
