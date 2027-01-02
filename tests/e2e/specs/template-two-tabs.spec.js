/**
 * E2E coverage for the same template open twice: what was saved first stays,
 * and the other tab asks before replacing it.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );
const { uniqueSuffix } = require( '../utils' );

const DOCUMENTS = '/wp/v2/crtxt_documents';
const TEMPLATES = '/wp/v2/crtxt_templates';

test.describe( 'The same template in two tabs', () => {
	let created;
	let second;

	const create = async ( requestUtils, data ) => {
		const { template } = await requestUtils.rest( {
			method: 'POST',
			path: '/cortext/v1/templates',
			data: {
				content:
					'<!-- wp:paragraph --><p>Old</p><!-- /wp:paragraph -->',
				...data,
			},
		} );
		created.push( `${ TEMPLATES }/${ template.id }` );
		return template.id;
	};
	const saved = async ( requestUtils, id ) => {
		const { content, meta } = await requestUtils.rest( {
			path: `${ TEMPLATES }/${ id }`,
			params: { context: 'edit' },
		} );
		return {
			text: content.raw.match( /<p>.*?<\/p>/g )?.join( '' ),
			values: meta.cortext_template_field_values,
		};
	};
	const canvas = ( page ) =>
		page.locator( 'iframe[name="editor-canvas"]' ).first().contentFrame();
	const paragraph = ( page ) =>
		canvas( page ).locator( '[data-type="core/paragraph"]' ).first();
	const keep = ( page ) =>
		page.getByRole( 'button', { name: 'Keep my changes' } );
	const discard = ( page ) =>
		page.getByRole( 'button', { name: 'Discard my changes' } );

	// Waits for the lock too, since nothing can be edited before.
	const open = async ( page, id ) => {
		const lock = page.waitForResponse( ( response ) =>
			decodeURIComponent( response.url() ).includes( `/${ id }/lock` )
		);
		await page.goto(
			`/wp-admin/admin.php?page=cortext&p=/templates/${ id }`
		);
		await lock;
		await expect( paragraph( page ) ).toHaveText( 'Old' );
	};
	const openBoth = async ( page, id ) => {
		second = await page.context().newPage();
		await open( page, id );
		await open( second, id );
	};
	const type = async ( page, text ) => {
		await paragraph( page ).click();
		await page.keyboard.press( 'End' );
		await page.keyboard.type( text );
	};
	const expectText = ( requestUtils, id, text ) =>
		expect
			.poll( async () => ( await saved( requestUtils, id ) ).text )
			.toBe( text );

	test.beforeEach( () => {
		created = [];
		second = null;
	} );

	test.afterEach( async ( { requestUtils } ) => {
		await second?.close();
		for ( const path of created.reverse() ) {
			await requestUtils
				.rest( { method: 'DELETE', path, params: { force: true } } )
				.catch( () => {} );
		}
	} );

	test( 'asks before replacing the text, and keeps the other version as a copy', async ( {
		page,
		requestUtils,
	} ) => {
		const name = `Trip ${ uniqueSuffix() }`;
		const id = await create( requestUtils, { kind: 'page', title: name } );
		await openBoth( page, id );
		await type( page, ' one' );
		await expectText( requestUtils, id, '<p>Old one</p>' );

		await type( second, ' two' );
		await expect( keep( second ) ).toBeVisible();
		await expectText( requestUtils, id, '<p>Old one</p>' );

		await keep( second ).click();
		await expectText( requestUtils, id, '<p>Old two</p>' );
		const [ copy ] = await requestUtils.rest( {
			path: TEMPLATES,
			params: { search: `Copy of ${ name }`, status: 'private' },
		} );
		created.push( `${ TEMPLATES }/${ copy.id }` );
		await expectText( requestUtils, copy.id, '<p>Old one</p>' );

		// The tab goes on as usual, on top of what was kept.
		await type( second, ' more' );
		await expectText( requestUtils, id, '<p>Old two more</p>' );
	} );

	test( 'shows what the other tab saved when its own changes are discarded', async ( {
		page,
		requestUtils,
	} ) => {
		const id = await create( requestUtils, {
			kind: 'page',
			title: `Trip ${ uniqueSuffix() }`,
		} );
		await openBoth( page, id );
		await type( page, ' one' );
		await expectText( requestUtils, id, '<p>Old one</p>' );
		await type( second, ' two' );

		await discard( second ).click();
		await expect( paragraph( second ) ).toHaveText( 'Old one' );
		await type( second, ' more' );
		await expectText( requestUtils, id, '<p>Old one more</p>' );
	} );

	test( 'saves two properties changed in two tabs without asking', async ( {
		page,
		requestUtils,
	} ) => {
		const suffix = uniqueSuffix();
		const collection = await requestUtils.rest( {
			method: 'POST',
			path: DOCUMENTS,
			data: { title: `Trips ${ suffix }`, status: 'private' },
		} );
		created.push( `${ DOCUMENTS }/${ collection.id }` );
		const keys = {};
		for ( const title of [ 'City', 'Owner' ] ) {
			const field = await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ collection.id }/fields`,
				data: { title, type: 'text' },
			} );
			keys[ title ] = `field-${ field.id }`;
			created.push( `/wp/v2/crtxt_fields/${ field.id }` );
		}
		const id = await create( requestUtils, {
			kind: 'row',
			collection_id: collection.id,
			title: `Trip ${ suffix }`,
		} );
		await openBoth( page, id );
		const fill = async ( tab, name, value ) => {
			const input = canvas( tab ).getByRole( 'textbox', {
				name,
				exact: true,
			} );
			await input.fill( value );
			await input.press( 'Tab' );
		};
		const expectValues = ( values ) =>
			expect
				.poll( async () => ( await saved( requestUtils, id ) ).values )
				.toEqual( values );

		await fill( page, 'City', 'Lisbon' );
		await expectValues( { [ keys.City ]: 'Lisbon' } );
		await fill( second, 'Owner', 'Ada' );
		await expectValues( {
			[ keys.City ]: 'Lisbon',
			[ keys.Owner ]: 'Ada',
		} );
		await expect( keep( second ) ).toHaveCount( 0 );
	} );
} );
