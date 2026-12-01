/**
 * E2E coverage for a row's traits in its properties: each trait heads its own
 * property group, folds from that header, and is added or removed from there.
 * Every header's menu opens its trait's collection; an inherited one's says
 * why it can't be removed.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const FOLDS_STORAGE_KEY = 'cortext.collapsedTraitGroups';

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

// Popovers opened from the properties render inside the editor iframe or in the
// admin page around it, depending on where WordPress mounts the popover slot.
// Wait for the element in whichever one shows it.
async function inEditor( page, canvas, getLocator ) {
	let found;
	await expect( async () => {
		for ( const root of [ canvas, page ] ) {
			const candidate = getLocator( root );
			if ( await candidate.count() ) {
				found = candidate;
				return;
			}
		}
		throw new Error( 'Not rendered yet.' );
	} ).toPass( { timeout: 10_000 } );
	return found;
}

async function createCollection( requestUtils, title, fieldTitle ) {
	const collection = await requestUtils.rest( {
		method: 'POST',
		path: '/wp/v2/crtxt_documents',
		data: { title, status: 'private' },
	} );
	const field = await requestUtils.rest( {
		method: 'POST',
		path: `/cortext/v1/collections/${ collection.id }/fields`,
		data: { title: fieldTitle, type: 'text' },
	} );
	return { collection, field };
}

test.describe( 'Trait headers', () => {
	test( 'adds, folds and removes a trait from its property group header', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		const booksTitle = `E2E Books ${ suffix }`;
		const readingTitle = `E2E Reading ${ suffix }`;
		let books;
		let reading;
		let row;

		try {
			books = await createCollection(
				requestUtils,
				booksTitle,
				'Author'
			);
			reading = await createCollection(
				requestUtils,
				readingTitle,
				'Priority'
			);
			row = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'The Dispossessed',
					status: 'private',
					cortext_trait: books.collection.id,
				},
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ row.id }`
			);
			await waitForEditorPost( page, row.id );
			await page.evaluate( ( key ) => {
				window.localStorage.removeItem( key );
			}, FOLDS_STORAGE_KEY );

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			const header = ( title ) =>
				canvas.getByRole( 'button', {
					name: new RegExp( `^${ title }` ),
				} );

			// The last trait keeps its menu, with "Remove trait" off.
			const expectLastTrait = async ( title ) => {
				await header( title ).hover();
				await canvas
					.getByRole( 'button', { name: `Actions for ${ title }` } )
					.click();
				await expect(
					await inEditor( page, canvas, ( root ) =>
						root.getByRole( 'menuitem', { name: /Remove trait/ } )
					)
				).toBeDisabled();
				await page.keyboard.press( 'Escape' );
			};

			// The only trait heads its group and cannot be removed.
			await expect( header( booksTitle ) ).toHaveAttribute(
				'aria-expanded',
				'true',
				{ timeout: 15_000 }
			);
			await expect(
				canvas.getByRole( 'textbox', { name: 'Author', exact: true } )
			).toBeVisible();
			await expectLastTrait( booksTitle );

			// Adding a trait from the picker brings its own group.
			await canvas.getByRole( 'button', { name: 'Add trait' } ).click();
			const search = await inEditor( page, canvas, ( root ) =>
				root.getByPlaceholder( 'Search traits' )
			);
			await search.fill( readingTitle );
			const suggestion = await inEditor( page, canvas, ( root ) =>
				root.locator( '.cortext-add-trait__suggestion', {
					hasText: readingTitle,
				} )
			);
			await suggestion.click();
			await expect( header( readingTitle ) ).toHaveAttribute(
				'aria-expanded',
				'true',
				{ timeout: 15_000 }
			);
			await expect(
				canvas.getByRole( 'textbox', { name: 'Priority', exact: true } )
			).toBeVisible();

			// Folding a group keeps only its header, with its count, across
			// a reload.
			await header( readingTitle ).click();
			await expect( header( readingTitle ) ).toHaveAttribute(
				'aria-expanded',
				'false'
			);
			await expect(
				canvas.getByRole( 'textbox', { name: 'Priority', exact: true } )
			).toHaveCount( 0 );
			await page.reload();
			await waitForEditorPost( page, row.id );
			await expect( header( readingTitle ) ).toHaveAttribute(
				'aria-expanded',
				'false',
				{ timeout: 15_000 }
			);
			await expect( header( booksTitle ) ).toHaveAttribute(
				'aria-expanded',
				'true'
			);

			// Removing a trait from its header menu drops its group, and the
			// last one left offers no removal.
			await header( readingTitle ).hover();
			await canvas
				.getByRole( 'button', {
					name: `Actions for ${ readingTitle }`,
				} )
				.click();
			const remove = await inEditor( page, canvas, ( root ) =>
				root.getByRole( 'menuitem', { name: 'Remove trait' } )
			);
			await remove.click();
			await expect( header( readingTitle ) ).toHaveCount( 0, {
				timeout: 15_000,
			} );
			await expect( header( booksTitle ) ).toBeVisible();
			await expectLastTrait( booksTitle );

			const traits = await requestUtils.rest( {
				path: `/cortext/v1/documents/${ row.id }/traits`,
			} );
			expect(
				traits.collections.map( ( collection ) => collection.id )
			).toEqual( [ books.collection.id ] );
		} finally {
			await page
				.evaluate( ( key ) => {
					window.localStorage.removeItem( key );
				}, FOLDS_STORAGE_KEY )
				.catch( () => {} );
			await deleteIfCreated(
				requestUtils,
				row && `/wp/v2/crtxt_documents/${ row.id }`
			);
			for ( const fixture of [ books, reading ] ) {
				await deleteIfCreated(
					requestUtils,
					fixture?.field &&
						`/wp/v2/crtxt_fields/${ fixture.field.id }`
				);
				await deleteIfCreated(
					requestUtils,
					fixture?.collection &&
						`/wp/v2/crtxt_documents/${ fixture.collection.id }`
				);
			}
		}
	} );

	test( 'keeps a trait removed in one tab from coming back when another tab adds one', async ( {
		context,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		const booksTitle = `E2E Books ${ suffix }`;
		const readingTitle = `E2E Reading ${ suffix }`;
		const notesTitle = `E2E Notes ${ suffix }`;
		let books;
		let reading;
		let notes;
		let row;
		let otherTab;

		try {
			books = await createCollection(
				requestUtils,
				booksTitle,
				'Author'
			);
			reading = await createCollection(
				requestUtils,
				readingTitle,
				'Priority'
			);
			notes = await createCollection( requestUtils, notesTitle, 'Note' );
			row = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'The Dispossessed',
					status: 'private',
					cortext_trait: books.collection.id,
				},
			} );
			await requestUtils.rest( {
				method: 'PUT',
				path: `/cortext/v1/documents/${ row.id }/traits`,
				data: {
					collection_ids: [
						books.collection.id,
						reading.collection.id,
					],
				},
			} );

			const openRow = async ( tab ) => {
				await tab.goto(
					`/wp-admin/admin.php?page=cortext&p=/${ row.id }`
				);
				await waitForEditorPost( tab, row.id );
			};
			const header = ( tab, title ) =>
				tab
					.frameLocator( '[name="editor-canvas"]' )
					.getByRole( 'button', {
						name: new RegExp( `^${ title }` ),
					} );

			// Both tabs show the row with Books and Reading.
			otherTab = await context.newPage();
			await openRow( otherTab );
			await expect( header( otherTab, readingTitle ) ).toBeVisible( {
				timeout: 15_000,
			} );
			await openRow( page );
			await expect( header( page, readingTitle ) ).toBeVisible( {
				timeout: 15_000,
			} );

			// The other tab adds Notes, and its write is held back until
			// this tab has removed Reading.
			let releaseWrite;
			const writeHeld = new Promise( ( resolve ) => {
				releaseWrite = resolve;
			} );
			let markWriteSent;
			const writeSent = new Promise( ( resolve ) => {
				markWriteSent = resolve;
			} );
			await otherTab.route(
				( url ) =>
					decodeURIComponent( url.href ).includes(
						`/documents/${ row.id }/traits`
					),
				async ( route ) => {
					if ( route.request().method() !== 'GET' ) {
						markWriteSent();
						await writeHeld;
					}
					await route.continue();
				}
			);
			const otherCanvas = otherTab.frameLocator(
				'[name="editor-canvas"]'
			);
			await otherTab.bringToFront();
			await otherCanvas
				.getByRole( 'button', { name: 'Add trait' } )
				.click();
			const search = await inEditor( otherTab, otherCanvas, ( root ) =>
				root.getByPlaceholder( 'Search traits' )
			);
			await search.fill( notesTitle );
			const suggestion = await inEditor(
				otherTab,
				otherCanvas,
				( root ) =>
					root.locator( '.cortext-add-trait__suggestion', {
						hasText: notesTitle,
					} )
			);
			await suggestion.click();
			await writeSent;

			await page.bringToFront();
			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			await header( page, readingTitle ).hover();
			await canvas
				.getByRole( 'button', {
					name: `Actions for ${ readingTitle }`,
				} )
				.click();
			const remove = await inEditor( page, canvas, ( root ) =>
				root.getByRole( 'menuitem', { name: 'Remove trait' } )
			);
			await remove.click();
			await expect( header( page, readingTitle ) ).toHaveCount( 0, {
				timeout: 15_000,
			} );
			await expect( page.getByTestId( 'snackbar' ) ).toContainText(
				`Removed “${ readingTitle }”. Its values are saved and come back if you add it again.`
			);

			releaseWrite();
			await expect( header( otherTab, notesTitle ) ).toBeVisible( {
				timeout: 15_000,
			} );
			await expect( header( otherTab, readingTitle ) ).toHaveCount( 0 );

			const traits = await requestUtils.rest( {
				path: `/cortext/v1/documents/${ row.id }/traits`,
			} );
			expect(
				traits.collections
					.map( ( collection ) => collection.id )
					.sort( ( a, b ) => a - b )
			).toEqual(
				[ books.collection.id, notes.collection.id ].sort(
					( a, b ) => a - b
				)
			);
		} finally {
			await otherTab?.close().catch( () => {} );
			await deleteIfCreated(
				requestUtils,
				row && `/wp/v2/crtxt_documents/${ row.id }`
			);
			for ( const fixture of [ books, reading, notes ] ) {
				await deleteIfCreated(
					requestUtils,
					fixture?.field &&
						`/wp/v2/crtxt_fields/${ fixture.field.id }`
				);
				await deleteIfCreated(
					requestUtils,
					fixture?.collection &&
						`/wp/v2/crtxt_documents/${ fixture.collection.id }`
				);
			}
		}
	} );

	test( 'names a trait by the singular name of its collection', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		const booksTitle = `E2E Books ${ suffix }`;
		const peopleTitle = `E2E People ${ suffix }`;
		const personName = `E2E Person ${ suffix }`;
		let books;
		let people;
		let row;

		try {
			books = await createCollection(
				requestUtils,
				booksTitle,
				'Author'
			);
			people = await createCollection(
				requestUtils,
				peopleTitle,
				'Role'
			);
			row = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'Ursula',
					status: 'private',
					cortext_trait: books.collection.id,
				},
			} );

			// The collection's settings take the name, and the editor saves it.
			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ people.collection.id }`
			);
			await waitForEditorPost( page, people.collection.id );
			const nameField = page.getByRole( 'textbox', {
				name: 'Singular name',
			} );
			await expect( nameField ).toHaveAttribute(
				'placeholder',
				peopleTitle
			);
			await nameField.fill( personName );
			await expect
				.poll(
					async () => {
						const saved = await requestUtils.rest( {
							path: `/wp/v2/crtxt_documents/${ people.collection.id }`,
							params: { context: 'edit' },
						} );
						return saved.meta.cortext_singular_name;
					},
					{ timeout: 15_000 }
				)
				.toBe( personName );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ row.id }`
			);
			await waitForEditorPost( page, row.id );
			await page.evaluate( ( key ) => {
				window.localStorage.removeItem( key );
			}, FOLDS_STORAGE_KEY );

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			const header = ( name ) =>
				canvas.getByRole( 'button', {
					name: new RegExp( `^${ name }` ),
				} );

			// A collection without a singular name keeps its title.
			await expect( header( booksTitle ) ).toHaveAttribute(
				'aria-expanded',
				'true',
				{ timeout: 15_000 }
			);

			// The picker finds the collection by its singular name and lists
			// it under that name.
			await canvas.getByRole( 'button', { name: 'Add trait' } ).click();
			const search = await inEditor( page, canvas, ( root ) =>
				root.getByPlaceholder( 'Search traits' )
			);
			await search.fill( personName );
			const suggestion = await inEditor( page, canvas, ( root ) =>
				root.locator( '.cortext-add-trait__suggestion' )
			);
			await expect( suggestion ).toHaveText( personName );
			await suggestion.click();

			// The new group is headed by the singular name, not the title.
			await expect( header( personName ) ).toHaveAttribute(
				'aria-expanded',
				'true',
				{ timeout: 15_000 }
			);
			await expect( header( peopleTitle ) ).toHaveCount( 0 );
			await header( personName ).hover();
			await expect(
				canvas.getByRole( 'button', {
					name: `Actions for ${ personName }`,
				} )
			).toBeVisible();
		} finally {
			await deleteIfCreated(
				requestUtils,
				row && `/wp/v2/crtxt_documents/${ row.id }`
			);
			for ( const fixture of [ books, people ] ) {
				await deleteIfCreated(
					requestUtils,
					fixture?.field &&
						`/wp/v2/crtxt_fields/${ fixture.field.id }`
				);
				await deleteIfCreated(
					requestUtils,
					fixture?.collection &&
						`/wp/v2/crtxt_documents/${ fixture.collection.id }`
				);
			}
		}
	} );
	test( 'adds a property to the trait whose header it comes from', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		const booksTitle = `E2E Books ${ suffix }`;
		const readingTitle = `E2E Reading ${ suffix }`;
		const propertyTitle = `Shelf ${ suffix }`;
		let books;
		let reading;
		let row;

		const fieldIdsOf = async ( collectionId ) => {
			const saved = await requestUtils.rest( {
				path: `/wp/v2/crtxt_documents/${ collectionId }`,
				params: { context: 'edit' },
			} );
			return saved.meta.cortext_fields ?? [];
		};

		try {
			books = await createCollection(
				requestUtils,
				booksTitle,
				'Author'
			);
			reading = await createCollection(
				requestUtils,
				readingTitle,
				'Priority'
			);
			row = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: 'The Left Hand of Darkness',
					status: 'private',
					cortext_trait: books.collection.id,
				},
			} );
			await requestUtils.rest( {
				method: 'PUT',
				path: `/cortext/v1/documents/${ row.id }/traits`,
				data: {
					collection_ids: [
						books.collection.id,
						reading.collection.id,
					],
				},
			} );
			const booksFieldIds = await fieldIdsOf( books.collection.id );
			const readingFieldIds = await fieldIdsOf( reading.collection.id );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ row.id }`
			);
			await waitForEditorPost( page, row.id );

			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			await canvas
				.getByRole( 'button', {
					name: new RegExp( `^${ readingTitle }` ),
				} )
				.hover();
			await canvas
				.getByRole( 'button', {
					name: `Actions for ${ readingTitle }`,
				} )
				.click();
			const addProperty = await inEditor( page, canvas, ( root ) =>
				root.getByRole( 'menuitem', { name: 'Add property' } )
			);
			await addProperty.click();

			// The form says the whole collection gets the property.
			await expect(
				(
					await inEditor( page, canvas, ( root ) =>
						root.getByText(
							`Every document in ${ readingTitle } gets this property.`
						)
					)
				).first()
			).toBeVisible();
			const name = await inEditor( page, canvas, ( root ) =>
				root.getByRole( 'textbox', { name: 'Name', exact: true } )
			);
			await name.fill( propertyTitle );
			await name.press( 'Enter' );

			await expect(
				canvas.getByRole( 'textbox', {
					name: propertyTitle,
					exact: true,
				} )
			).toBeVisible( { timeout: 15_000 } );
			await expect
				.poll(
					async () =>
						( await fieldIdsOf( reading.collection.id ) ).length
				)
				.toBe( readingFieldIds.length + 1 );
			expect( await fieldIdsOf( books.collection.id ) ).toEqual(
				booksFieldIds
			);
		} finally {
			await deleteIfCreated(
				requestUtils,
				row && `/wp/v2/crtxt_documents/${ row.id }`
			);
			if ( reading?.collection ) {
				for ( const id of await fieldIdsOf( reading.collection.id ) ) {
					await deleteIfCreated(
						requestUtils,
						`/wp/v2/crtxt_fields/${ id }`
					);
				}
			}
			for ( const fixture of [ books, reading ] ) {
				await deleteIfCreated(
					requestUtils,
					fixture?.field &&
						`/wp/v2/crtxt_fields/${ fixture.field.id }`
				);
				await deleteIfCreated(
					requestUtils,
					fixture?.collection &&
						`/wp/v2/crtxt_documents/${ fixture.collection.id }`
				);
			}
		}
	} );

	test( 'keeps an inherited trait and opens its collection', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const suffix = Date.now().toString( 36 ).slice( -4 );
		const notesTitle = `E2E Notes ${ suffix }`;
		const meetingsTitle = `E2E Meetings ${ suffix }`;
		const note = `E2E Note ${ suffix }`;
		const meeting = `E2E Meeting ${ suffix }`;
		let notes;
		let meetings;
		let doc;

		try {
			notes = await createCollection(
				requestUtils,
				notesTitle,
				'Summary'
			);
			meetings = await createCollection(
				requestUtils,
				meetingsTitle,
				'Date'
			);
			for ( const [ fixture, singular ] of [
				[ notes, note ],
				[ meetings, meeting ],
			] ) {
				await requestUtils.rest( {
					method: 'POST',
					path: `/wp/v2/crtxt_documents/${ fixture.collection.id }`,
					data: { meta: { cortext_singular_name: singular } },
				} );
			}
			await requestUtils.rest( {
				method: 'PUT',
				path: `/cortext/v1/documents/${ meetings.collection.id }/kind-of`,
				data: { collection_ids: [ notes.collection.id ] },
			} );
			doc = await requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: {
					title: `E2E Weekly sync ${ suffix }`,
					status: 'private',
				},
			} );
			await requestUtils.rest( {
				method: 'PATCH',
				path: `/cortext/v1/documents/${ doc.id }/traits`,
				data: { add: [ meetings.collection.id ] },
			} );

			await admin.visitAdminPage(
				'admin.php',
				`page=cortext&p=/${ doc.id }`
			);
			await waitForEditorPost( page, doc.id );
			const canvas = page.frameLocator( '[name="editor-canvas"]' );
			const noteHeader = canvas.getByRole( 'button', {
				name: new RegExp( `^${ note }` ),
			} );
			await expect( noteHeader ).toContainText(
				`inherited from ${ meeting }`,
				{ timeout: 15_000 }
			);

			// The inherited header has the same menu as the others.
			await noteHeader.hover();
			await canvas
				.getByRole( 'button', { name: `Actions for ${ note }` } )
				.click();
			const remove = await inEditor( page, canvas, ( root ) =>
				root.getByRole( 'menuitem', { name: /Remove trait/ } )
			);
			await expect( remove ).toBeDisabled();
			await expect( remove ).toContainText(
				`Inherited from ${ meeting }. Remove ${ meeting } first.`
			);
			// The menu acts on its own trait: it opens that collection only.
			const openNotes = await inEditor( page, canvas, ( root ) =>
				root.getByRole( 'menuitem', { name: `Open ${ notesTitle }` } )
			);
			for ( const root of [ canvas, page ] ) {
				await expect(
					root.getByRole( 'menuitem', {
						name: `Open ${ meetingsTitle }`,
					} )
				).toHaveCount( 0 );
			}
			await openNotes.click();
			await waitForEditorPost( page, notes.collection.id );
		} finally {
			await deleteIfCreated(
				requestUtils,
				doc && `/wp/v2/crtxt_documents/${ doc.id }`
			);
			for ( const fixture of [ meetings, notes ] ) {
				await deleteIfCreated(
					requestUtils,
					fixture?.field &&
						`/wp/v2/crtxt_fields/${ fixture.field.id }`
				);
				await deleteIfCreated(
					requestUtils,
					fixture?.collection &&
						`/wp/v2/crtxt_documents/${ fixture.collection.id }`
				);
			}
		}
	} );
} );
