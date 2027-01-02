/**
 * E2E coverage for the related property of a new relation: with "Add related
 * property" off, the other collection has it without showing it, until
 * somebody does.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

const SUFFIX = Date.now().toString( 36 ).slice( -4 );
const DOCUMENTS = '/wp/v2/crtxt_documents';

test.describe( 'Related property of a relation', () => {
	const created = [];

	const createDocument = async ( requestUtils, data ) => {
		const record = await requestUtils.rest( {
			method: 'POST',
			path: DOCUMENTS,
			data: { status: 'private', ...data },
		} );
		created.push( record.id );
		return record.id;
	};

	test.afterAll( async ( { requestUtils } ) => {
		for ( const id of created.reverse() ) {
			await requestUtils
				.rest( {
					method: 'DELETE',
					path: `${ DOCUMENTS }/${ id }`,
					params: { force: true },
				} )
				.catch( () => {} );
		}
	} );

	test( 'stays hidden when switched off, and shows its documents once ticked', async ( {
		admin,
		page,
		requestUtils,
	} ) => {
		const projects = `Projects ${ SUFFIX }`;
		const related = `Related Tasks ${ SUFFIX }`;
		const projectsId = await createDocument( requestUtils, {
			title: projects,
		} );
		const tasksId = await createDocument( requestUtils, {
			title: `Tasks ${ SUFFIX }`,
		} );
		for ( const id of [ projectsId, tasksId ] ) {
			await requestUtils.rest( {
				method: 'POST',
				path: `/cortext/v1/collections/${ id }/fields`,
				data: { title: 'Owner', type: 'text' },
			} );
		}
		const projectId = await createDocument( requestUtils, {
			title: 'New website',
			cortext_trait: projectsId,
		} );
		const taskId = await createDocument( requestUtils, {
			title: 'Choose the colors',
			cortext_trait: tasksId,
		} );

		const canvas = page.frameLocator( '[name="editor-canvas"]' );
		const open = ( id ) =>
			admin.visitAdminPage( 'admin.php', `page=cortext&p=/${ id }` );

		await open( tasksId );
		await canvas
			.locator( '.cortext-column-header-actions--add' )
			.first()
			.click();
		await page
			.getByRole( 'button', { name: 'Relation', exact: true } )
			.click();
		const target = page.getByRole( 'combobox', { name: 'Related to' } );
		await target.fill( projects );
		await page.getByRole( 'option', { name: projects } ).click();
		await page.getByLabel( 'Add related property' ).click();
		const [ response ] = await Promise.all( [
			page.waitForResponse(
				( candidate ) =>
					candidate.request().method() === 'POST' &&
					candidate
						.request()
						.postData()
						?.includes( 'related_collection_id' )
			),
			page.getByRole( 'button', { name: 'Add relation' } ).click(),
		] );
		const { id: relationId } = await response.json();
		await requestUtils.rest( {
			method: 'POST',
			path: `${ DOCUMENTS }/${ taskId }`,
			data: { meta: { [ `field-${ relationId }` ]: [ projectId ] } },
		} );

		await open( projectId );
		await expect( canvas.getByText( 'Owner' ).first() ).toBeVisible();
		await expect( canvas.getByText( related ) ).toHaveCount( 0 );

		await open( projectsId );
		const headers = canvas.locator( 'thead' );
		await expect( headers.getByText( 'Owner' ) ).toBeVisible();
		await expect( headers.getByText( related ) ).toHaveCount( 0 );

		const tick = page.getByRole( 'checkbox', { name: related } );
		await expect( tick ).not.toBeChecked();
		await tick.click();
		await expect( headers.getByText( related ) ).toBeVisible();
		await expect(
			canvas.locator( '.cortext-relation-ref', {
				hasText: 'Choose the colors',
			} )
		).toBeVisible();
	} );
} );
