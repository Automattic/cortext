/**
 * E2E coverage for the editor's menus while a word is being composed, as
 * Android keyboards do with every word: the `/` and `@` menus filter with each
 * letter instead of waiting for the word to be finished.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const SUFFIX = Date.now().toString( 36 ).slice( -4 );
// A word only this document has, even without its last letter, so the search
// finds exactly it.
const WORD = `Cw${ SUFFIX }x`;

test.describe( 'Menus while composing', () => {
	let target;
	let doc;

	test.beforeEach( async ( { admin, editor, page, requestUtils } ) => {
		const create = ( data ) =>
			requestUtils.rest( {
				method: 'POST',
				path: '/wp/v2/crtxt_documents',
				data: { status: 'private', ...data },
			} );
		target = await create( { title: `${ WORD } target` } );
		doc = await create( {
			title: `E2E Composed Menus ${ SUFFIX }`,
			content: '<!-- wp:paragraph --><p>See</p><!-- /wp:paragraph -->',
		} );
		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ doc.id }`
		);
		await editor.canvas.locator( 'p', { hasText: 'See' } ).click();
		await page.keyboard.press( 'End' );
	} );

	test.afterEach( async ( { requestUtils } ) => {
		for ( const record of [ target, doc ] ) {
			await requestUtils
				.rest( {
					method: 'DELETE',
					path: `/wp/v2/crtxt_documents/${ record?.id }`,
					params: { force: true },
				} )
				.catch( () => {} );
		}
	} );

	// Returns a function that replaces the word being composed.
	async function startComposing( page ) {
		const session = await page.context().newCDPSession( page );
		return ( text ) =>
			session.send( 'Input.imeSetComposition', {
				text,
				selectionStart: text.length,
				selectionEnd: text.length,
			} );
	}

	test( 'the block menu filters with each letter', async ( {
		editor,
		page,
	} ) => {
		const compose = await startComposing( page );
		await page.keyboard.press( 'Enter' );
		await page.keyboard.type( '/' );
		const options = page.locator( '.components-autocomplete__result' );
		await expect( options.first() ).toBeVisible();

		for ( const text of [ 'c', 'ca', 'cal', 'call' ] ) {
			await compose( text );
		}
		await expect( options.first() ).toHaveText( 'Callout' );
		await expect(
			editor.canvas.locator( 'p', { hasText: '/call' } )
		).toHaveText( '/call' );

		// Deleting letters widens the list again.
		await compose( 'pag' );
		await expect( options ).toHaveText( [ 'Page' ] );
		await compose( 'p' );
		await expect.poll( () => options.count() ).toBeGreaterThan( 1 );
	} );

	test( 'the mention menu filters with each letter and takes a pick halfway through a word', async ( {
		editor,
		page,
	} ) => {
		const compose = await startComposing( page );
		const paragraph = editor.canvas.locator( 'p', { hasText: 'See' } );
		await page.keyboard.type( ' @' );
		const options = page.getByRole( 'option' );
		await expect( options.first() ).toBeVisible();

		const typed = WORD.slice( 0, -1 );
		for ( let length = 1; length <= typed.length; length++ ) {
			await compose( typed.slice( 0, length ) );
		}
		await expect( options ).toHaveCount( 1 );
		await expect( options ).toHaveAccessibleName(
			new RegExp( `${ WORD } target` )
		);
		await expect( paragraph ).toHaveText( `See @${ typed }` );

		await options.click();
		await expect( paragraph ).toHaveText(
			new RegExp( `^See\\s+${ WORD } target\\s*$` )
		);

		// The next words are written as usual.
		for ( const text of [ 'n', 'no', 'now' ] ) {
			await compose( text );
		}
		await page.keyboard.insertText( 'now' );
		await expect( paragraph ).toHaveText(
			new RegExp( `^See\\s+${ WORD } target\\s*now$` )
		);
	} );
} );
