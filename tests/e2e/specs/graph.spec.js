/**
 * E2E coverage for the graph: the links the endpoint reads from the database
 * (a mention, a two-way relation and a subpage), the workspace map opened
 * from the sidebar, and the map around one document in the inspector.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const SUFFIX = `${ Date.now().toString( 36 ).slice( -5 ) }${ Math.random()
	.toString( 36 )
	.slice( 2, 4 ) }`;
const HUB_TITLE = `E2E Graph Hub ${ SUFFIX }`;
const MENTIONED_TITLE = `E2E Graph Mentioned ${ SUFFIX }`;
const SUBPAGE_TITLE = `E2E Graph Subpage ${ SUFFIX }`;

async function deleteIfCreated( requestUtils, id ) {
	try {
		await requestUtils.rest( {
			method: 'DELETE',
			path: `/wp/v2/crtxt_documents/${ id }`,
			params: { force: true },
		} );
	} catch {
		// Best-effort cleanup; failures here should not mask the test result.
	}
}

function mentionParagraph( id, title ) {
	return `<!-- wp:paragraph --><p><a class="cortext-mention" data-crtxt-mention="${ id }" href="#">${ title }</a></p><!-- /wp:paragraph -->`;
}

function edgeKeys( graph ) {
	return graph.edges.map(
		( { type, source, target } ) => `${ type }:${ source }-${ target }`
	);
}

test.describe( 'Graph', () => {
	const created = [];

	test.afterEach( async ( { requestUtils } ) => {
		for ( const id of created.splice( 0 ).reverse() ) {
			await deleteIfCreated( requestUtils, id );
		}
	} );

	test( 'maps mentions, relations and subpages, and opens a document', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const post = ( path, data ) =>
			requestUtils.rest( { method: 'POST', path, data } );

		const mentioned = await post( '/wp/v2/crtxt_documents', {
			title: MENTIONED_TITLE,
			status: 'private',
		} );
		created.push( mentioned.id );
		const hub = await post( '/wp/v2/crtxt_documents', {
			title: HUB_TITLE,
			status: 'private',
			content: mentionParagraph( mentioned.id, MENTIONED_TITLE ),
		} );
		created.push( hub.id );
		const subpage = await post( '/wp/v2/crtxt_documents', {
			title: SUBPAGE_TITLE,
			status: 'private',
			parent: hub.id,
		} );
		created.push( subpage.id );
		// Adding a subpage leaves a mention of it in the parent, like this.
		await post( `/wp/v2/crtxt_documents/${ hub.id }`, {
			content:
				mentionParagraph( mentioned.id, MENTIONED_TITLE ) +
				mentionParagraph( subpage.id, SUBPAGE_TITLE ),
		} );

		const tasks = await post( '/wp/v2/crtxt_documents', {
			title: `E2E Graph Tasks ${ SUFFIX }`,
			status: 'private',
		} );
		created.push( tasks.id );
		const people = await post( '/wp/v2/crtxt_documents', {
			title: `E2E Graph People ${ SUFFIX }`,
			status: 'private',
		} );
		created.push( people.id );
		// A field makes the page a collection a relation can point at.
		const role = await post(
			`/cortext/v1/collections/${ people.id }/fields`,
			{
				title: 'Role',
				type: 'text',
			}
		);
		const owner = await post(
			`/cortext/v1/collections/${ tasks.id }/fields`,
			{
				title: 'Owner',
				type: 'relation',
				related_collection_id: people.id,
			}
		);
		const person = await post( '/wp/v2/crtxt_documents', {
			title: `E2E Graph Person ${ SUFFIX }`,
			status: 'private',
			cortext_trait: people.id,
		} );
		created.push( person.id );
		const task = await post( '/wp/v2/crtxt_documents', {
			title: `E2E Graph Task ${ SUFFIX }`,
			status: 'private',
			cortext_trait: tasks.id,
		} );
		created.push( task.id );
		await post( `/wp/v2/crtxt_documents/${ task.id }`, {
			meta: { [ `field-${ owner.id }` ]: [ person.id ] },
		} );

		await post( `/wp/v2/crtxt_documents/${ person.id }`, {
			meta: { [ `field-${ role.id }` ]: 'Engineer' },
		} );

		const around = ( center ) =>
			requestUtils.rest( {
				path: '/cortext/v1/graph',
				params: { center },
			} );

		// The mention and the subpage hang off the hub. The mention of its own
		// subpage isn't a second link: the subpage link already joins them.
		const hubGraph = await around( hub.id );
		expect( hubGraph.nodes.map( ( node ) => node.id ).sort() ).toEqual(
			[ hub.id, mentioned.id, subpage.id ].sort()
		);
		expect( edgeKeys( hubGraph ).sort() ).toEqual(
			[
				`mention:${ hub.id }-${ mentioned.id }`,
				`parent:${ hub.id }-${ subpage.id }`,
			].sort()
		);

		// Two links away from the mentioned page, the hub's subpage shows up.
		const wider = await requestUtils.rest( {
			path: '/cortext/v1/graph',
			params: { center: mentioned.id, depth: 2 },
		} );
		expect( wider.nodes.map( ( node ) => node.id ).sort() ).toEqual(
			[ hub.id, mentioned.id, subpage.id ].sort()
		);

		// Without a center, it's the whole workspace.
		const workspace = await requestUtils.rest( {
			path: '/cortext/v1/graph',
		} );
		expect( workspace.nodes.map( ( node ) => node.id ) ).toEqual(
			expect.arrayContaining( [ hub.id, task.id, person.id ] )
		);

		// The relation is stored on both rows but comes back as one link.
		const taskGraph = await around( task.id );
		expect( edgeKeys( taskGraph ) ).toHaveLength( 1 );
		expect( taskGraph.edges[ 0 ].type ).toBe( 'relation' );
		// It's named from the task's side by its field.
		expect( taskGraph.edges[ 0 ].names[ task.id ] ).toEqual( [ 'Owner' ] );
		expect( taskGraph.nodes.map( ( node ) => node.id ).sort() ).toEqual(
			[ task.id, person.id ].sort()
		);

		// Its card on the map lists the collection's first properties.
		expect(
			await requestUtils.rest( {
				path: `/cortext/v1/graph/${ person.id }/properties`,
			} )
		).toEqual( [ { label: 'Role', value: 'Engineer' } ] );

		await admin.visitAdminPage( 'admin.php', 'page=cortext' );
		await page
			.getByRole( 'button', { name: 'Graph', exact: true } )
			.click();

		const pane = page.locator( '.cortext-graph-pane' );
		await expect(
			pane.getByRole( 'application', {
				name: 'Graph of linked documents',
			} )
		).toBeVisible();

		await expect(
			pane
				.getByRole( 'group', { name: 'Collection colors' } )
				.getByRole( 'button', { name: 'Outside collections' } )
		).toBeVisible();

		// Finding a document brings it into focus; the button opens it.
		const search = pane.getByRole( 'searchbox', {
			name: 'Find a document',
		} );
		await search.fill( MENTIONED_TITLE );
		await search.press( 'Enter' );

		// The map can stay around it: the hub and its subpage are two links
		// away at most, and the rows' collections leave the color key.
		const tasksColor = pane
			.getByRole( 'group', { name: 'Collection colors' } )
			.getByRole( 'button', { name: `E2E Graph Tasks ${ SUFFIX }` } );
		await pane.getByRole( 'radio', { name: '2 links' } ).click();
		await expect( tasksColor ).toBeHidden();
		await pane.getByRole( 'radio', { name: 'All' } ).click();
		await pane
			.getByRole( 'button', {
				name: `Open “${ MENTIONED_TITLE }”`,
				exact: true,
			} )
			.click();
		await expect( page ).toHaveURL(
			new RegExp( `p=%2F[^&]*-${ mentioned.id }` )
		);

		// The inspector maps the documents around the open one.
		const inspector = page.locator( '.cortext-document-inspector' );
		await inspector
			.getByRole( 'button', { name: 'Graph', exact: true } )
			.click();
		await expect(
			page.getByRole( 'application', {
				name: 'Graph of documents linked to this one',
			} )
		).toBeVisible();

		// From there, the full graph opens on this document.
		await inspector
			.getByRole( 'button', { name: 'Open the full graph' } )
			.click();
		await expect(
			pane.getByRole( 'button', {
				name: `Open “${ MENTIONED_TITLE }”`,
				exact: true,
			} )
		).toBeVisible();

		// The keyboard moves around the map and opens documents in a peek.
		const map = pane.getByRole( 'application', {
			name: 'Graph of linked documents',
		} );
		await map.focus();
		await page.keyboard.press( 'ArrowRight' );
		await expect(
			pane.locator( '.cortext-graph-canvas [aria-live="polite"]' )
		).not.toBeEmpty();
		await page.keyboard.press( 'Enter' );
		await expect( page ).toHaveURL( /peek=/ );

		// With the inspector's map open, dropping a relation asks for the
		// links again.
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ task.id }`
		);
		// The map is a canvas, so check the links it was answered with.
		const linksAnswered = ( count ) =>
			page.waitForResponse(
				async ( response ) =>
					/cortext\/v1\/graph\?/.test(
						decodeURIComponent( response.url() )
					) && ( await response.json() ).edges.length === count
			);
		await Promise.all( [
			linksAnswered( 1 ),
			inspector
				.getByRole( 'button', { name: 'Graph', exact: true } )
				.click(),
		] );
		await page
			.frameLocator( '[name="editor-canvas"]' )
			.locator( '.cortext-relation-edit__toggle' )
			.click();
		await Promise.all( [
			linksAnswered( 0 ),
			page.getByRole( 'button', { name: 'Remove relation' } ).click(),
		] );
	} );
} );
