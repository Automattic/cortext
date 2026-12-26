/**
 * E2E tests for public page rendering.
 *
 * A published page document should be reachable at /cortext/{slug}/ by an
 * unauthenticated visitor; a private page should 404.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const {
	clearWordPressAuthCookies,
	uniqueSuffix,
	withExpectedConsoleError,
} = require( '../utils' );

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
		// Best-effort cleanup.
	}
}

async function createPublishedCollection( requestUtils, title ) {
	const collection = await requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: {
			title,
			status: 'publish',
		},
	} );

	const field = await requestUtils.rest( {
		method: 'POST',
		path: `/cortext/v1/collections/${ collection.id }/fields`,
		data: {
			title: 'Notes',
			type: 'text',
		},
	} );

	return { collection, field };
}

function createDataViewBlockMarkup( collectionId, viewOverrides = {} ) {
	const attributes = {
		collectionId,
		view_list: [
			{
				slug: 'default',
				title: 'Table',
				view: {
					type: 'table',
					fields: [ 'title' ],
					sort: null,
					filters: [],
					perPage: 25,
					search: '',
					layout: { density: 'compact' },
					...viewOverrides,
				},
			},
		],
	};

	return `<!-- wp:cortext/data-view ${ JSON.stringify( attributes ) } /-->`;
}

async function createPublishedCollectionWithRows( requestUtils ) {
	const suffix = Date.now().toString( 36 ).slice( -4 );

	const { collection, field } = await createPublishedCollection(
		requestUtils,
		`Public DataView order ${ suffix }`
	);

	const rows = [];
	for ( const { title, notes } of [
		{
			title: 'Alpha Public Manual',
			notes: 'needle visible note',
		},
		{
			title: 'Beta Public Manual',
			notes: 'needle archived note',
		},
		{
			title: 'Gamma Public Manual',
			notes: 'plain visible note',
		},
	] ) {
		rows.push(
			await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title,
					status: 'private',
					cortext_trait: collection.id,
					meta: {
						[ `field-${ field.id }` ]: notes,
					},
				},
			} )
		);
	}

	return { collection, field, rows };
}

async function renderedPublicTitles( page, titles ) {
	const rendered = [];

	for ( const title of titles ) {
		const locator = page.getByText( title, { exact: true } ).first();
		await expect( locator ).toBeVisible();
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

test.describe( 'Public page rendering', () => {
	test( 'published page is accessible to anonymous visitors', async ( {
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		const title = `Public page ${ suffix }`;
		const bodyText = `Hello from a public Cortext page ${ suffix }`;
		let createdPage;

		try {
			createdPage = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title,
					status: 'publish',
					content: `<!-- wp:paragraph -->\n<p>${ bodyText }</p>\n<!-- /wp:paragraph -->`,
				},
			} );

			await clearWordPressAuthCookies( page.context() );
			const response = await page.goto(
				`/cortext/${ createdPage.slug }/`
			);

			expect( response?.status() ).toBe( 200 );
			await expect( page.locator( 'h1' ) ).toHaveText( title );
			await expect(
				page.locator( 'p' ).getByText( bodyText )
			).toBeVisible();
		} finally {
			await deleteIfCreated(
				requestUtils,
				createdPage && `/wp/v2/crtxt_documents/${ createdPage.id }`
			);
		}
	} );

	test( 'published page takes the Cortext theme when the site picks it', async ( {
		page,
		requestUtils,
	} ) => {
		let createdPage;
		let collection;

		try {
			await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/settings',
				data: {
					cortext_public_appearance: {
						mode: 'cortext',
						light: 'cortext-light',
						dark: 'cortext-dark',
					},
				},
			} );
			const suffix = Date.now().toString( 36 );
			( { collection } = await createPublishedCollection(
				requestUtils,
				`Themed public collection ${ suffix }`
			) );
			createdPage = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `Themed public page ${ suffix }`,
					status: 'publish',
					content: createDataViewBlockMarkup( collection.id ),
				},
			} );

			await clearWordPressAuthCookies( page.context() );
			await page.emulateMedia( { colorScheme: 'dark' } );
			await page.goto( `/cortext/${ createdPage.slug }/` );
			await expect( page.locator( 'body' ) ).toHaveCSS(
				'background-color',
				'rgb(39, 42, 49)'
			);
			// Collection views follow too, not just the page around them.
			await expect(
				page.locator( '.dataviews-wrapper' ).first()
			).toHaveCSS( 'background-color', 'rgb(39, 42, 49)' );

			await page.emulateMedia( { colorScheme: 'light' } );
			await expect( page.locator( 'body' ) ).toHaveCSS(
				'background-color',
				'rgb(255, 255, 255)'
			);
		} finally {
			await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/settings',
				data: {
					cortext_public_appearance: {
						mode: 'site',
						light: 'cortext-light',
						dark: 'cortext-dark',
					},
				},
			} );
			await deleteIfCreated(
				requestUtils,
				createdPage && `/wp/v2/crtxt_documents/${ createdPage.id }`
			);
			await deleteIfCreated(
				requestUtils,
				collection && `/wp/v2/crtxt_documents/${ collection.id }`
			);
		}
	} );

	test( 'readers pick a look and dark for themselves where the site lets them', async ( {
		page,
		requestUtils,
	} ) => {
		let createdPage;

		try {
			await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/settings',
				data: {
					cortext_public_appearance: {
						mode: 'cortext',
						light: 'cortext-light',
						dark: 'cortext-dark',
					},
				},
			} );
			// The e2e mu-plugin turns the picker on for this slug.
			createdPage = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `E2E reader appearance ${ Date.now().toString(
						36
					) }`,
					status: 'publish',
					content:
						'<!-- wp:paragraph --><p>Read it your way.</p><!-- /wp:paragraph -->',
				},
			} );

			await clearWordPressAuthCookies( page.context() );
			await page.emulateMedia( { colorScheme: 'light' } );
			await page.goto( `/cortext/${ createdPage.slug }/` );
			const body = page.locator( 'body' );
			await expect( body ).toHaveCSS(
				'background-color',
				'rgb(255, 255, 255)'
			);

			// Open from the start on a wide screen, with a word on the rest.
			const toggle = page.getByRole( 'button', { name: 'Appearance' } );
			await expect( toggle ).toHaveAttribute( 'aria-expanded', 'true' );
			await expect(
				page.getByRole( 'link', { name: 'Get Cortext' } )
			).toBeVisible();
			await page.getByRole( 'radio', { name: 'Dark' } ).click();
			// Cortext dark.
			await expect( body ).toHaveCSS(
				'background-color',
				'rgb(39, 42, 49)'
			);

			await page.getByRole( 'radio', { name: 'Gazette' } ).check();
			// Gazette dark, in its own style.
			await expect( body ).toHaveCSS(
				'background-color',
				'rgb(26, 24, 20)'
			);
			await expect( page.locator( 'html' ) ).toHaveAttribute(
				'data-cortext-style',
				'gazette'
			);

			// The pick holds on the next visit, from the first paint.
			await page.reload();
			await expect( page.locator( 'html' ) ).toHaveAttribute(
				'data-cortext-palette',
				'gazette-dark'
			);
			await expect( body ).toHaveCSS(
				'background-color',
				'rgb(26, 24, 20)'
			);

			// Closed, it stays closed.
			await toggle.click();
			await expect(
				page.getByRole( 'region', { name: 'Appearance' } )
			).toBeHidden();
			await page.reload();
			await expect( toggle ).toHaveAttribute( 'aria-expanded', 'false' );
		} finally {
			await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/settings',
				data: {
					cortext_public_appearance: {
						mode: 'site',
						light: 'cortext-light',
						dark: 'cortext-dark',
					},
				},
			} );
			await deleteIfCreated(
				requestUtils,
				createdPage && `/wp/v2/crtxt_documents/${ createdPage.id }`
			);
		}
	} );

	test( 'published page hides the WordPress admin bar for logged-in visitors', async ( {
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		let createdPage;

		try {
			createdPage = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `Public page while logged in ${ suffix }`,
					status: 'publish',
				},
			} );

			const response = await page.goto(
				`/cortext/${ createdPage.slug }/`
			);

			expect( response?.status() ).toBe( 200 );
			await expect( page.locator( '#wpadminbar' ) ).toHaveCount( 0 );
		} finally {
			await deleteIfCreated(
				requestUtils,
				createdPage && `/wp/v2/crtxt_documents/${ createdPage.id }`
			);
		}
	} );

	test( 'published DataView renders manual row order for anonymous visitors', async ( {
		page,
		requestUtils,
	} ) => {
		const fixture = {};
		const consoleErrors = [];
		const pageErrors = [];
		const onConsole = ( message ) => {
			if ( message.type() === 'error' ) {
				consoleErrors.push( message.text() );
			}
		};
		const onPageError = ( error ) => pageErrors.push( error.message );

		page.on( 'console', onConsole );
		page.on( 'pageerror', onPageError );

		try {
			Object.assign(
				fixture,
				await createPublishedCollectionWithRows( requestUtils )
			);

			const [ alpha, , gamma ] = fixture.rows;
			await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/documents/${ gamma.id }/reorder`,
				data: {
					before_id: alpha.id,
					after_id: null,
					current_sort: null,
				},
			} );

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `Public DataView page ${ Date.now()
						.toString( 36 )
						.slice( -4 ) }`,
					status: 'publish',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						fields: null,
						fieldsByType: { grid: null, list: 'field-11' },
						layoutByType: 'invalid',
					} ),
				},
			} );

			await page.context().clearCookies( { name: /^wordpress_/ } );

			const response = await page.goto(
				`/cortext/${ fixture.page.slug }/`
			);

			expect( response?.status() ).toBe( 200 );
			await expect(
				page.locator( '.wp-block-cortext-data-view .dataviews-wrapper' )
			).toBeVisible();

			// Read-only: the search, filter, and configuration toolbar is
			// not rendered for visitors.
			await expect(
				page.locator(
					'.wp-block-cortext-data-view .dataviews__view-actions'
				)
			).toHaveCount( 0 );
			await expect
				.poll( () =>
					renderedPublicTitles( page, [
						'Alpha Public Manual',
						'Beta Public Manual',
						'Gamma Public Manual',
					] )
				)
				.toEqual( [
					'Gamma Public Manual',
					'Alpha Public Manual',
					'Beta Public Manual',
				] );
			expect( pageErrors ).toEqual( [] );
			expect(
				consoleErrors.filter(
					( message ) => ! /favicon/i.test( message )
				)
			).toEqual( [] );
		} finally {
			page.off( 'console', onConsole );
			page.off( 'pageerror', onPageError );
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

	test( 'published DataView loads one page at a time for anonymous visitors', async ( {
		page,
		requestUtils,
	} ) => {
		const fixture = {};
		const rowRequests = [];
		const onRequest = ( request ) => {
			if ( /cortext(\/|%2F)v1(\/|%2F)rows/.test( request.url() ) ) {
				rowRequests.push( request );
			}
		};

		try {
			Object.assign(
				fixture,
				await createPublishedCollectionWithRows( requestUtils )
			);

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `Public paged DataView ${ Date.now()
						.toString( 36 )
						.slice( -4 ) }`,
					status: 'publish',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						perPage: 2,
						sort: { field: 'title', direction: 'asc' },
						// Every row matches; the server still has to apply the
						// filter for the page count to hold.
						filters: [
							{
								field: `field-${ fixture.field.id }`,
								operator: 'contains',
								value: 'note',
							},
						],
					} ),
				},
			} );

			await page.context().clearCookies( { name: /^wordpress_/ } );
			page.on( 'request', onRequest );

			await page.goto( `/cortext/${ fixture.page.slug }/` );

			// The first page came with the HTML.
			await expect(
				page.getByText( 'Alpha Public Manual', { exact: true } )
			).toBeVisible();
			await expect(
				page.getByText( 'Beta Public Manual', { exact: true } )
			).toBeVisible();
			await expect(
				page.getByText( 'Gamma Public Manual', { exact: true } )
			).toBeHidden();
			expect( rowRequests ).toHaveLength( 0 );

			await page.getByRole( 'button', { name: 'Next page' } ).click();

			await expect(
				page.getByText( 'Gamma Public Manual', { exact: true } )
			).toBeVisible();
			await expect(
				page.getByText( 'Alpha Public Manual', { exact: true } )
			).toBeHidden();
			expect( rowRequests ).toHaveLength( 1 );

			const [ request ] = rowRequests;
			const params = new URL( request.url() ).searchParams;
			expect( params.get( 'page' ) ).toBe( '2' );
			expect( params.get( 'per_page' ) ).toBe( '2' );
			// The view travels sealed, so its filter can't be read or changed.
			expect( params.get( 'published_view' ) ).toBeTruthy();
			expect( params.has( 'saved_view' ) ).toBe( false );
			expect( request.url() ).not.toContain( 'note' );
			expect( await request.allHeaders() ).not.toHaveProperty(
				'x-wp-nonce'
			);
			const response = await request.response();
			expect( response.status() ).toBe( 200 );
			expect( response.headers()[ 'cache-control' ] ).toContain(
				'public'
			);
		} finally {
			page.off( 'request', onRequest );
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

	test( 'published DataView lets visitors switch between its views', async ( {
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createPublishedCollectionWithRows( requestUtils )
			);
			const notes = `field-${ fixture.field.id }`;
			const view = ( overrides ) => ( {
				type: 'table',
				fields: [ 'title', notes ],
				sort: null,
				filters: [],
				perPage: 25,
				layout: { density: 'compact' },
				...overrides,
			} );

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `Public tabbed DataView ${ Date.now()
						.toString( 36 )
						.slice( -4 ) }`,
					status: 'publish',
					content: `<!-- wp:cortext/data-view ${ JSON.stringify( {
						collectionId: fixture.collection.id,
						view_list: [
							{
								slug: 'default',
								title: 'Visible',
								view: view( {
									filters: [
										{
											field: notes,
											operator: 'contains',
											value: 'visible',
										},
									],
								} ),
							},
							{
								slug: 'view-1',
								title: 'Archived',
								view: view( {
									type: 'list',
									filters: [
										{
											field: notes,
											operator: 'contains',
											value: 'archived',
										},
									],
								} ),
							},
						],
					} ) } /-->`,
				},
			} );

			await page.context().clearCookies( { name: /^wordpress_/ } );
			await page.goto( `/cortext/${ fixture.page.slug }/` );

			const visible = page.getByRole( 'tab', { name: 'Visible' } );
			const archived = page.getByRole( 'tab', { name: 'Archived' } );
			await expect( visible ).toHaveAttribute( 'aria-selected', 'true' );
			await expect(
				page.getByText( 'Alpha Public Manual', { exact: true } )
			).toBeVisible();
			await expect(
				page.getByText( 'Beta Public Manual', { exact: true } )
			).toBeHidden();

			await archived.click();

			await expect( archived ).toHaveAttribute( 'aria-selected', 'true' );
			await expect(
				page.getByText( 'Beta Public Manual', { exact: true } )
			).toBeVisible();
			await expect(
				page.getByText( 'Alpha Public Manual', { exact: true } )
			).toBeHidden();

			await archived.press( 'ArrowLeft' );
			await expect( visible ).toBeFocused();
			await expect(
				page.getByText( 'Alpha Public Manual', { exact: true } )
			).toBeVisible();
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

	test( 'published list puts fields next to the title when it has room, and under it when not', async ( {
		page,
		requestUtils,
	} ) => {
		const fixture = {};
		try {
			Object.assign(
				fixture,
				await createPublishedCollectionWithRows( requestUtils )
			);
			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Public list width',
					status: 'publish',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						type: 'list',
						fieldsByType: {
							list: [ `field-${ fixture.field.id }` ],
						},
					} ),
				},
			} );

			await clearWordPressAuthCookies( page.context() );
			await page.goto( fixture.page.link );
			const list = page.locator(
				'.cortext-public-data-view .dataviews-view-list'
			);
			const title = list.getByText( 'Alpha Public Manual', {
				exact: true,
			} );
			const notes = list.getByText( 'needle visible note', {
				exact: true,
			} );
			await expect( notes ).toBeVisible();

			// The list's own width decides, not the screen's.
			for ( const [ width, oneLine ] of [
				[ 480, true ],
				[ 479, false ],
			] ) {
				await list.evaluate( ( element, value ) => {
					element.style.width = `${ value }px`;
				}, width );
				const titleBox = await title.boundingBox();
				const notesBox = await notes.boundingBox();
				const titleBottom = titleBox.y + titleBox.height;
				expect( notesBox.y < titleBottom ).toBe( oneLine );
				expect( notesBox.x >= titleBox.x + titleBox.width ).toBe(
					oneLine
				);
			}
		} finally {
			for ( const document of [
				...( fixture.rows ?? [] ),
				fixture.page,
				fixture.collection,
			] ) {
				await deleteIfCreated(
					requestUtils,
					document && `/wp/v2/crtxt_documents/${ document.id }`
				);
			}
			await deleteIfCreated(
				requestUtils,
				fixture.field && `/wp/v2/crtxt_fields/${ fixture.field.id }`
			);
		}
	} );

	for ( const type of [ 'table', 'list' ] ) {
		test( `published ${ type } shows sub-items under their parent for anonymous visitors`, async ( {
			page,
			requestUtils,
		} ) => {
			const documentsPath = '/wp/v2/crtxt_documents';
			const suffix = Date.now().toString( 36 ).slice( -4 );
			const documents = [];
			const fieldIds = [];
			const create = async ( data ) => {
				const document = await requestUtils.rest( {
					method: 'POST',
					path: documentsPath,
					data: { status: 'publish', ...data },
				} );
				documents.push( document );
				return document;
			};
			try {
				const { collection, field } = await createPublishedCollection(
					requestUtils,
					`Public sub-items ${ suffix }`
				);
				documents.push( collection );
				fieldIds.push( field.id );
				const { sub_items: subItems } = await requestUtils.rest( {
					method: 'PUT',
					path: `/cortext/v1/collections/${ collection.id }/sub-items`,
					data: { enabled: true },
				} );
				for ( const key of [
					subItems.parent_field,
					subItems.children_field,
				] ) {
					fieldIds.push( Number( key.replace( 'field-', '' ) ) );
				}
				const createRow = ( title, parent, status = 'publish' ) =>
					create( {
						title,
						status,
						cortext_trait: collection.id,
						...( parent
							? {
									meta: {
										[ subItems.parent_field ]: [
											parent.id,
										],
									},
							  }
							: {} ),
					} );
				const launch = await createRow( 'Launch' );
				const pressKit = await createRow( 'Press kit', launch );
				await createRow( 'Photos', pressKit );
				const hiring = await createRow( 'Hiring' );
				// Every status visitors can't see, all under the same parent.
				await createRow( 'Secret interview', hiring, 'draft' );
				await createRow( 'Secret review', hiring, 'pending' );
				await create( {
					title: 'Secret schedule',
					status: 'future',
					date: '2099-01-01T00:00:00',
					cortext_trait: collection.id,
					meta: { [ subItems.parent_field ]: [ hiring.id ] },
				} );
				const archived = await createRow( 'Secret archive', hiring );
				await requestUtils.rest( {
					method: 'POST',
					path: `/cortext/v1/documents/${ archived.id }/archive`,
				} );
				const trashed = await createRow( 'Secret trash', hiring );
				await requestUtils.rest( {
					method: 'DELETE',
					path: `${ documentsPath }/${ trashed.id }`,
				} );
				// Private documents of a published collection show, without a link.
				await createRow( 'Budget', launch, 'private' );
				const secret = await createRow( 'Secret plan', null, 'draft' );
				await createRow( 'Orphan', secret );

				const nested = await create( {
					title: `Nested ${ suffix }`,
					content: createDataViewBlockMarkup( collection.id, {
						type,
					} ),
				} );
				const filtered = await create( {
					title: `Filtered ${ suffix }`,
					content: createDataViewBlockMarkup( collection.id, {
						type,
						filters: [
							{
								field: 'title',
								operator: 'contains',
								value: 'P',
							},
						],
					} ),
				} );

				await clearWordPressAuthCookies( page.context() );
				await page.goto( nested.link );
				const view = page.locator( '.cortext-public-data-view' );
				await expect(
					view.locator( `.dataviews-view-${ type }` )
				).toBeVisible();
				const titles = view.locator( '.cortext-public-title' );
				const toggle = ( name ) =>
					page.getByRole( 'button', { name, exact: true } );

				// A document visitors can't see leaves no arrow on its parent,
				// and its own sub-items list on the top level.
				await expect( titles ).toHaveText( [
					'Launch',
					'Hiring',
					'Orphan',
				] );
				await expect(
					view.locator(
						'.cortext-title-cell__sub-items-toggle[aria-expanded]'
					)
				).toHaveCount( 1 );
				expect( await page.content() ).not.toContain( 'Secret' );

				// The keyboard opens a row and stays on its arrow.
				const rowsRequest = page.waitForRequest( ( request ) =>
					decodeURIComponent( request.url() ).includes(
						`parent=${ launch.id }`
					)
				);
				await toggle( 'Expand Launch' ).focus();
				await page.keyboard.press( 'Enter' );
				await expect( titles ).toHaveText( [
					'Launch',
					'Press kit',
					'Budget',
					'Hiring',
					'Orphan',
				] );
				await expect( toggle( 'Collapse Launch' ) ).toBeFocused();
				await toggle( 'Expand Press kit' ).click();
				await expect( titles ).toHaveText( [
					'Launch',
					'Press kit',
					'Photos',
					'Budget',
					'Hiring',
					'Orphan',
				] );
				await expect(
					page.getByRole( 'link', { name: 'Photos', exact: true } )
				).toHaveAccessibleDescription( 'Hierarchy level 3' );

				await toggle( 'Collapse Launch' ).click();
				await expect( titles ).toHaveText( [
					'Launch',
					'Hiring',
					'Orphan',
				] );

				// Asking for the sub-items by hand gives nothing away either.
				const url = new URL( ( await rowsRequest ).url() );
				url.searchParams.set( 'parent', hiring.id );
				const hidden = await page.evaluate(
					async ( href ) => ( await window.fetch( href ) ).json(),
					url.href
				);
				expect( hidden.rows ).toEqual( [] );
				expect( hidden.total ).toBe( 0 );

				// A filter lists every match on one level.
				await page.goto( filtered.link );
				await expect(
					view.locator( '.cortext-public-row-link' )
				).toHaveText( [ 'Press kit', 'Photos', 'Orphan' ] );
				await expect(
					view.locator(
						'.cortext-title-cell__sub-items-toggle[aria-expanded]'
					)
				).toHaveCount( 0 );
			} finally {
				for ( const { id } of documents.reverse() ) {
					await deleteIfCreated(
						requestUtils,
						`${ documentsPath }/${ id }`
					);
				}
				for ( const id of fieldIds ) {
					await deleteIfCreated(
						requestUtils,
						`/wp/v2/crtxt_fields/${ id }`
					);
				}
			}
		} );
	}

	test( 'published DataView applies saved filters for anonymous visitors', async ( {
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createPublishedCollectionWithRows( requestUtils )
			);

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `Public filtered DataView ${ Date.now()
						.toString( 36 )
						.slice( -4 ) }`,
					status: 'publish',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						fields: [ 'title', `field-${ fixture.field.id }` ],
						filters: [
							{
								field: `field-${ fixture.field.id }`,
								operator: 'contains',
								value: 'needle',
							},
							{
								field: `field-${ fixture.field.id }`,
								operator: 'contains',
								value: 'visible',
							},
						],
					} ),
				},
			} );

			await page.context().clearCookies( { name: /^wordpress_/ } );

			const response = await page.goto(
				`/cortext/${ fixture.page.slug }/`
			);

			expect( response?.status() ).toBe( 200 );
			await expect(
				page.getByText( 'Alpha Public Manual', { exact: true } )
			).toBeVisible();
			await expect(
				page.getByText( 'Beta Public Manual', { exact: true } )
			).toBeHidden();
			await expect(
				page.getByText( 'Gamma Public Manual', { exact: true } )
			).toBeHidden();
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

	test( 'published board shows rows in their status columns for anonymous visitors', async ( {
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createPublishedCollectionWithRows( requestUtils )
			);
			fixture.status = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
				data: {
					title: 'Stage',
					type: 'select',
					status_groups: true,
					options: [
						{ value: 'Todo', label: 'Todo', group: 'todo' },
						{
							value: 'Doing',
							label: 'Doing',
							group: 'in_progress',
						},
						{ value: 'Done', label: 'Done', group: 'done' },
					],
				},
			} );
			const statusKey = `field-${ fixture.status.id }`;
			for ( const [ row, stage ] of [
				[ fixture.rows[ 0 ], 'Doing' ],
				[ fixture.rows[ 1 ], 'Done' ],
				[ fixture.rows[ 2 ], 'Doing' ],
			] ) {
				await requestUtils.rest( {
					method: 'POST',
					path: `/wp/v2/crtxt_documents/${ row.id }`,
					data: { meta: { [ statusKey ]: stage } },
				} );
			}

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `Public board ${ Date.now()
						.toString( 36 )
						.slice( -4 ) }`,
					status: 'publish',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						type: 'board',
						layout: { groupField: statusKey },
						layoutByType: { board: { groupField: statusKey } },
					} ),
				},
			} );

			await page.context().clearCookies( { name: /^wordpress_/ } );
			const response = await page.goto(
				`/cortext/${ fixture.page.slug }/`
			);

			expect( response?.status() ).toBe( 200 );
			await expect
				.poll( () =>
					page
						.locator( '.cortext-board__column' )
						.evaluateAll( ( columns ) =>
							columns.map( ( column ) => [
								column.getAttribute( 'aria-label' ),
								column.querySelectorAll(
									'.cortext-board__card'
								).length,
							] )
						)
				)
				.toEqual( [
					[ 'Todo', 0 ],
					[ 'Doing', 2 ],
					[ 'Done', 1 ],
				] );
			await expect(
				page
					.getByRole( 'region', { name: 'Doing' } )
					.getByText( 'Gamma Public Manual', { exact: true } )
			).toBeVisible();
			await expect(
				page.locator( '.cortext-board__card-handle' )
			).toHaveCount( 0 );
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
			for ( const field of [ fixture.field, fixture.status ] ) {
				await deleteIfCreated(
					requestUtils,
					field && `/wp/v2/crtxt_fields/${ field.id }`
				);
			}
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'published calendar shows rows on their days for anonymous visitors', async ( {
		page,
		requestUtils,
	} ) => {
		const fixture = {};
		// The calendar opens on this month; the test site keeps UTC.
		const month = new Date().toISOString().slice( 0, 7 );

		try {
			Object.assign(
				fixture,
				await createPublishedCollectionWithRows( requestUtils )
			);
			fixture.due = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
				data: { title: 'Due', type: 'date' },
			} );
			const dueKey = `field-${ fixture.due.id }`;
			for ( const [ row, due ] of [
				[ fixture.rows[ 0 ], `${ month }-10` ],
				[ fixture.rows[ 1 ], `${ month }-12/${ month }-16` ],
			] ) {
				await requestUtils.rest( {
					method: 'POST',
					path: `/wp/v2/crtxt_documents/${ row.id }`,
					data: { meta: { [ dueKey ]: due } },
				} );
			}

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `Public calendar ${ Date.now()
						.toString( 36 )
						.slice( -4 ) }`,
					status: 'publish',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						type: 'calendar',
						layout: { dateField: dueKey },
						layoutByType: { calendar: { dateField: dueKey } },
					} ),
				},
			} );

			await page.context().clearCookies( { name: /^wordpress_/ } );
			const response = await page.goto(
				`/cortext/${ fixture.page.slug }/`
			);

			expect( response?.status() ).toBe( 200 );
			const calendar = page.locator( '.cortext-calendar' );
			await expect(
				calendar.getByText( 'Alpha Public Manual', { exact: true } )
			).toBeVisible();
			await expect(
				calendar
					.locator( '.cortext-calendar__card', {
						hasText: 'Beta Public Manual',
					} )
					.first()
			).toBeVisible();
			await expect(
				calendar.getByRole( 'button', { name: '1 without a date' } )
			).toBeVisible();

			// The buttons take the page's accent, in dark as well.
			await page.emulateMedia( { colorScheme: 'dark' } );
			const accent = await calendar.evaluate( ( element ) => {
				const probe = document.createElement( 'span' );
				probe.style.color = 'var(--cortext-accent-text)';
				element.append( probe );
				const { color } = window.getComputedStyle( probe );
				probe.remove();
				return color;
			} );
			for ( const name of [ 'Today', '1 without a date' ] ) {
				await expect(
					calendar.getByRole( 'button', { name } )
				).toHaveCSS( 'color', accent );
			}

			await expect(
				page.locator(
					'.cortext-board__card-handle, .cortext-calendar__new-row'
				)
			).toHaveCount( 0 );

			await calendar
				.getByRole( 'button', { name: 'Next month' } )
				.click();
			await expect(
				calendar.getByText( 'Alpha Public Manual', { exact: true } )
			).toHaveCount( 0 );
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
			for ( const field of [ fixture.field, fixture.due ] ) {
				await deleteIfCreated(
					requestUtils,
					field && `/wp/v2/crtxt_fields/${ field.id }`
				);
			}
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'keeps an unsized public title column within a mobile viewport', async ( {
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			Object.assign(
				fixture,
				await createPublishedCollectionWithRows( requestUtils )
			);

			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `Public mobile DataView ${ Date.now()
						.toString( 36 )
						.slice( -4 ) }`,
					status: 'publish',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						fields: [ 'title' ],
					} ),
				},
			} );

			await page.setViewportSize( { width: 320, height: 800 } );
			await clearWordPressAuthCookies( page.context() );
			const response = await page.goto(
				`/cortext/${ fixture.page.slug }/`
			);

			expect( response?.status() ).toBe( 200 );
			const dataView = page.locator( '.wp-block-cortext-data-view' );
			await expect( dataView ).toBeVisible();
			await expect(
				page.getByText( 'Alpha Public Manual', { exact: true } )
			).toBeVisible();

			// DataViews scrolls the table inside its own container, so compare
			// the table itself with the block instead of the block's overflow.
			const widths = await dataView.evaluate( ( element ) => ( {
				blockWidth: element.clientWidth,
				tableWidth: element
					.querySelector( '.dataviews-view-table' )
					.getBoundingClientRect().width,
			} ) );
			expect( widths.blockWidth ).toBeGreaterThan( 0 );
			expect( widths.tableWidth ).toBeLessThanOrEqual(
				widths.blockWidth + 1
			);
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

	test( 'published row shows its properties to anonymous visitors', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		let collection;
		let row;

		try {
			// A private collection: publishing the row publishes its values.
			collection = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: { title: `Public properties ${ suffix }` },
			} );
			const author = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ collection.id }/fields`,
				data: { title: 'Author', type: 'text' },
			} );
			const year = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ collection.id }/fields`,
				data: { title: 'Year', type: 'number' },
			} );
			row = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `Earthsea ${ suffix }`,
					status: 'private',
					cortext_trait: collection.id,
					meta: {
						[ `field-${ author.id }` ]: 'Ursula K. Le Guin',
						[ `field-${ year.id }` ]: '1968',
					},
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ row.id }`
			);
			await page.waitForFunction(
				( id ) =>
					window.wp?.data
						?.select( 'core/editor' )
						?.getCurrentPostId?.() === id,
				row.id,
				{ timeout: 15_000 }
			);
			const actions = page.locator( '.cortext-document-actions' );
			await actions
				.getByRole( 'button', { name: 'Visibility: Private' } )
				.click();
			await page
				.getByRole( 'dialog', { name: 'Private' } )
				.getByRole( 'button', { name: 'Publish', exact: true } )
				.click();
			await expect(
				actions.getByRole( 'button', {
					name: 'Visibility: Public',
					exact: true,
				} )
			).toBeVisible();
			await expect
				.poll(
					async () =>
						(
							await requestUtils.rest( {
								path: `/wp/v2/crtxt_documents/${ row.id }`,
								params: { context: 'edit' },
							} )
						).status,
					{ timeout: 15_000 }
				)
				.toBe( 'publish' );
			const { link } = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ row.id }`,
				params: { context: 'edit' },
			} );

			await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/settings',
				data: {
					cortext_public_appearance: {
						mode: 'cortext',
						light: 'cortext-light',
						dark: 'cortext-dark',
					},
				},
			} );
			await clearWordPressAuthCookies( page.context() );
			const response = await page.goto( link );
			expect( response?.status() ).toBe( 200 );

			const properties = page.locator( '.cortext-document-properties' );
			await expect(
				properties.locator( '.cortext-property-group__title' )
			).toHaveText( `Public properties ${ suffix }` );
			const items = properties.locator(
				'.cortext-document-properties__item'
			);
			await expect( items ).toHaveCount( 2 );
			await expect( items.nth( 0 ) ).toContainText( 'Author' );
			await expect( items.nth( 0 ) ).toContainText( 'Ursula K. Le Guin' );
			await expect( items.nth( 1 ) ).toContainText( 'Year' );
			await expect( items.nth( 1 ) ).toContainText( '1968' );

			// In the Cortext look, names and values read at the style's data
			// size, as the editor's properties do.
			const sizes = await items.nth( 0 ).evaluate( ( item ) => ( {
				data: getComputedStyle( document.documentElement )
					.getPropertyValue( '--cortext-data-size' )
					.trim(),
				label: getComputedStyle(
					item.querySelector( '.cortext-document-properties__label' )
				).fontSize,
				value: getComputedStyle(
					item.querySelector( '.cortext-document-properties__value' )
				).fontSize,
			} ) );
			expect( sizes.label ).toBe( sizes.data );
			expect( sizes.value ).toBe( sizes.data );
		} finally {
			await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/settings',
				data: {
					cortext_public_appearance: {
						mode: 'site',
						light: 'cortext-light',
						dark: 'cortext-dark',
					},
				},
			} );
			await deleteIfCreated(
				requestUtils,
				row && `/wp/v2/crtxt_documents/${ row.id }`
			);
			await deleteIfCreated(
				requestUtils,
				collection && `/wp/v2/crtxt_documents/${ collection.id }`
			);
		}
	} );

	test( 'published rows open beside the page for anonymous visitors', async ( {
		page,
		requestUtils,
	} ) => {
		const fixture = { rows: [] };

		try {
			const suffix = Date.now().toString( 36 ).slice( -4 );
			Object.assign(
				fixture,
				await createPublishedCollection(
					requestUtils,
					`Peek collection ${ suffix }`
				)
			);
			for ( const [ title, status ] of [
				[ `Peek published ${ suffix }`, 'publish' ],
				[ `Peek private ${ suffix }`, 'private' ],
			] ) {
				fixture.rows.push(
					await requestUtils.rest( {
						method: 'POST',
						path: '/wp/v2/crtxt_documents',
						data: {
							title,
							status,
							cortext_trait: fixture.collection.id,
							content:
								'<!-- wp:paragraph --><p>Opened in the peek.</p><!-- /wp:paragraph -->',
						},
					} )
				);
			}
			// The private row relates to the published one, so its chip opens it.
			fixture.relation = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ fixture.collection.id }/fields`,
				data: {
					title: 'See also',
					type: 'relation',
					related_collection_id: fixture.collection.id,
				},
			} );
			const relationKey = `field-${ fixture.relation.id }`;
			await requestUtils.rest( {
				method: 'POST',
				path: `/wp/v2/crtxt_documents/${ fixture.rows[ 1 ].id }`,
				data: { meta: { [ relationKey ]: [ fixture.rows[ 0 ].id ] } },
			} );
			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `Peek page ${ suffix }`,
					status: 'publish',
					content: createDataViewBlockMarkup( fixture.collection.id, {
						fields: [ 'title', relationKey ],
					} ),
				},
			} );

			await clearWordPressAuthCookies( page.context() );
			await page.goto( `/cortext/${ fixture.page.slug }/` );

			// Only the row whose page is public links.
			const link = page.locator( 'a.cortext-public-row-link', {
				hasText: `Peek published ${ suffix }`,
			} );
			await expect( link ).toBeVisible();
			await expect(
				page.getByRole( 'link', { name: `Peek private ${ suffix }` } )
			).toHaveCount( 0 );

			await link.click();
			const peek = page.getByRole( 'complementary', {
				name: `Peek published ${ suffix }`,
			} );
			await expect(
				peek.getByText( 'Opened in the peek.' )
			).toBeVisible();
			// The page stays where it was.
			await expect( page ).toHaveURL( new RegExp( fixture.page.slug ) );
			await expect(
				peek.getByRole( 'link', { name: 'Open as page' } )
			).toHaveAttribute( 'href', fixture.rows[ 0 ].link );

			await page.keyboard.press( 'Escape' );
			await expect( peek ).toHaveCount( 0 );
			await expect( link ).toBeFocused();

			// A related document's chip opens it in the peek too.
			await page
				.locator( 'a.cortext-relation-ref', {
					hasText: `Peek published ${ suffix }`,
				} )
				.click();
			await expect(
				peek.getByText( 'Opened in the peek.' )
			).toBeVisible();
			await peek.getByRole( 'button', { name: 'Close' } ).click();
			await expect( peek ).toHaveCount( 0 );

			// A modified click opens the page itself, as any link.
			const [ tab ] = await Promise.all( [
				page.context().waitForEvent( 'page' ),
				link.click( { modifiers: [ 'ControlOrMeta' ] } ),
			] );
			await expect( tab ).toHaveURL( fixture.rows[ 0 ].link );
			await tab.close();
			await expect( peek ).toHaveCount( 0 );
		} finally {
			for ( const row of fixture.rows ) {
				await deleteIfCreated(
					requestUtils,
					`/wp/v2/crtxt_documents/${ row.id }`
				);
			}
			await deleteIfCreated(
				requestUtils,
				fixture.page && `/wp/v2/crtxt_documents/${ fixture.page.id }`
			);
			for ( const field of [ fixture.field, fixture.relation ] ) {
				await deleteIfCreated(
					requestUtils,
					field && `/wp/v2/crtxt_fields/${ field.id }`
				);
			}
			await deleteIfCreated(
				requestUtils,
				fixture.collection &&
					`/wp/v2/crtxt_documents/${ fixture.collection.id }`
			);
		}
	} );

	test( 'published page takes views only from blocks and peeks only at pages', async ( {
		page,
		requestUtils,
	} ) => {
		const fixture = {};

		try {
			const suffix = uniqueSuffix();
			Object.assign(
				fixture,
				await createPublishedCollection(
					requestUtils,
					`Sources collection ${ suffix }`
				)
			);
			fixture.row = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `Sources row ${ suffix }`,
					status: 'publish',
					cortext_trait: fixture.collection.id,
				},
			} );
			fixture.file = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/media',
				headers: {
					'Content-Type': 'text/plain',
					'Content-Disposition': `attachment; filename="sources-${ suffix }.txt"`,
				},
				data: '<main class="cortext-public-page__content"><article>From a file</article></main>',
			} );
			fixture.page = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `Sources page ${ suffix }`,
					status: 'publish',
					content: [
						createDataViewBlockMarkup( fixture.collection.id ),
						'<!-- wp:html --><div data-cortext-data-view><pre class="cortext-dv-init">{"views":[]}</pre></div><!-- /wp:html -->',
						`<!-- wp:paragraph --><p><a class="cortext-relation-ref" href="${ fixture.file.source_url }">Notes file</a></p><!-- /wp:paragraph -->`,
					].join( '\n' ),
				},
			} );

			await clearWordPressAuthCookies( page.context() );
			await page.goto( `/cortext/${ fixture.page.slug }/` );

			await expect(
				page.getByRole( 'link', { name: `Sources row ${ suffix }` } )
			).toBeVisible();
			// Text in the page stays text.
			await expect( page.locator( 'pre.cortext-dv-init' ) ).toHaveText(
				'{"views":[]}'
			);

			// A file opens on its own, as any link.
			await page.getByRole( 'link', { name: 'Notes file' } ).click();
			await expect( page ).toHaveURL( fixture.file.source_url );
		} finally {
			for ( const document of [
				fixture.page,
				fixture.row,
				fixture.collection,
			] ) {
				await deleteIfCreated(
					requestUtils,
					document && `/wp/v2/crtxt_documents/${ document.id }`
				);
			}
			await deleteIfCreated(
				requestUtils,
				fixture.file && `/wp/v2/media/${ fixture.file.id }`
			);
		}
	} );

	test( 'private page returns 404 for anonymous visitors', async ( {
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		let createdPage;

		await withExpectedConsoleError(
			/the server responded with a status of 404/,
			async () => {
				try {
					createdPage = await requestUtils.rest( {
						method: 'POST',
						path: '/wp/v2/crtxt_documents',
						data: {
							title: `Private page ${ suffix }`,
							status: 'private',
						},
					} );

					await clearWordPressAuthCookies( page.context() );
					const response = await page.goto(
						`/cortext/${ createdPage.slug }/`
					);

					expect( response?.status() ).toBe( 404 );
				} finally {
					await deleteIfCreated(
						requestUtils,
						createdPage &&
							`/wp/v2/crtxt_documents/${ createdPage.id }`
					);
				}
			}
		);
	} );
} );
