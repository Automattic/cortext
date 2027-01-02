/**
 * E2E coverage for what the question before deleting a relation says. The
 * server deletes its other side and the rollups of both, so the dialog has to
 * name them.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const SUFFIX = Date.now().toString( 36 ).slice( -4 );
const ALBUMS = `E2E Albums ${ SUFFIX }`;
const LABELS = `E2E Labels ${ SUFFIX }`;

test.describe( 'Deleting a relation', () => {
	const created = [];

	test.afterAll( async ( { requestUtils } ) => {
		// Documents go before the collection they're in.
		for ( const id of created.reverse() ) {
			await requestUtils.rest( {
				method: 'DELETE',
				path: `/wp/v2/crtxt_documents/${ id }`,
				params: { force: true },
			} );
		}
	} );

	test( 'says what goes in both collections, and deletes just that', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const post = ( path, data ) =>
			requestUtils.rest( { method: 'POST', path, data } );
		const addDocument = async ( title, data ) => {
			const document = await post( '/wp/v2/crtxt_documents', {
				title,
				status: 'private',
				...data,
			} );
			created.push( document.id );
			return document;
		};
		const addProperty = ( collection, data ) =>
			post( `/cortext/v1/collections/${ collection.id }/fields`, data );
		const propertyNames = async () =>
			(
				await requestUtils.rest( {
					path: '/wp/v2/crtxt_fields',
					params: {
						include: made,
						status: 'any',
						context: 'edit',
					},
				} )
			)
				.map( ( { title } ) => title.raw )
				.sort();

		const labels = await addDocument( LABELS );
		const city = await addProperty( labels, {
			title: 'City',
			type: 'text',
		} );
		const albums = await addDocument( ALBUMS );
		const label = await addProperty( albums, {
			title: 'Label',
			type: 'relation',
			related_collection_id: labels.id,
			reverse_title: 'Albums',
			reverse_multiple: true,
		} );
		const { meta } = await requestUtils.rest( {
			path: `/wp/v2/crtxt_fields/${ label.id }`,
			params: { context: 'edit' },
		} );
		const reverseId = Number( meta.relation_reverse_field_id );
		const labelCity = await addProperty( albums, {
			title: 'Label city',
			type: 'rollup',
			rollup_relation_field_id: label.id,
			rollup_target_field_id: city.id,
			rollup_aggregator: 'show_original',
		} );
		const albumCount = await addProperty( labels, {
			title: 'Album count',
			type: 'rollup',
			rollup_relation_field_id: reverseId,
			rollup_aggregator: 'count',
		} );
		const made = [
			city.id,
			label.id,
			reverseId,
			labelCity.id,
			albumCount.id,
		];
		await addDocument( 'Blue Note', { cortext_trait: labels.id } );

		await admin.visitAdminPage(
			'admin.php',
			`page=cortext&p=/${ labels.id }`
		);
		await page
			.frameLocator( '[name="editor-canvas"]' )
			.locator( 'thead th .cortext-column-header-trigger', {
				hasText: 'Albums',
			} )
			.press( 'Enter' );
		await page.getByRole( 'menuitem', { name: /^Delete/ } ).click();

		const dialog = page.getByRole( 'dialog' );
		await expect( dialog ).toContainText(
			`This also deletes the property “Label” in ${ ALBUMS }, and its values.`
		);
		await expect( dialog ).toContainText(
			'This also deletes 2 rollups that use it:'
		);
		await expect( dialog ).toContainText( `Label city (in ${ ALBUMS })` );
		await expect( dialog ).toContainText( 'Album count' );

		await dialog.getByRole( 'button', { name: 'Delete' } ).click();
		await expect( dialog ).toHaveCount( 0 );
		await expect.poll( propertyNames ).toEqual( [ 'City' ] );
	} );
} );
