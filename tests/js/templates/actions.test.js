import apiFetch from '@wordpress/api-fetch';

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

const mockCore = {
	deleteEntityRecord: jest.fn(),
	invalidateResolution: jest.fn(),
	receiveEntityRecords: jest.fn(),
	saveEntityRecord: jest.fn(),
};

jest.mock( '@wordpress/core-data', () => ( {
	__esModule: true,
	store: 'core',
} ) );

jest.mock( '@wordpress/data', () => ( {
	__esModule: true,
	dispatch: jest.fn( () => mockCore ),
} ) );

import {
	createTemplate,
	deleteTemplate,
	duplicateTemplate,
	instantiateTemplate,
	reorderTemplates,
	saveTemplateFieldValues,
	setTemplateDefault,
} from '../../../src/templates/actions';

function expectListsRefreshed() {
	expect( mockCore.receiveEntityRecords ).toHaveBeenCalledWith(
		'postType',
		'crtxt_template',
		[],
		undefined,
		true
	);
}

beforeEach( () => {
	apiFetch.mockReset();
	Object.values( mockCore ).forEach( ( fn ) => fn.mockReset() );
} );

describe( 'template actions', () => {
	it( 'creates a template and refreshes the lists', async () => {
		apiFetch.mockResolvedValueOnce( { template: { id: 4 } } );

		const template = await createTemplate( { kind: 'page', title: 'A' } );

		expect( template ).toEqual( { id: 4 } );
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/templates',
			method: 'POST',
			data: { kind: 'page', title: 'A' },
		} );
		expectListsRefreshed();
	} );

	it( 'duplicates a template and refreshes the lists', async () => {
		apiFetch.mockResolvedValueOnce( { template: { id: 5 } } );

		expect( await duplicateTemplate( 4 ) ).toEqual( { id: 5 } );
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/templates/4/duplicate',
			method: 'POST',
		} );
		expectListsRefreshed();
	} );

	it( 'sets the default template and refreshes the lists', async () => {
		apiFetch.mockResolvedValueOnce( { template: { id: 4 } } );

		await setTemplateDefault( 4, true );

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/templates/4',
			method: 'POST',
			data: { is_default: true },
		} );
		expectListsRefreshed();
	} );

	it( 'saves defaults through core-data', async () => {
		mockCore.saveEntityRecord.mockResolvedValueOnce( {
			id: 4,
			meta: { cortext_template_field_values: { 'field-1': 'Open' } },
		} );

		const saved = await saveTemplateFieldValues( 4, {
			'field-1': 'Open',
			'field-9': 'dropped by the server',
		} );

		expect( saved ).toEqual( {
			values: { 'field-1': 'Open' },
			hydrated: {},
		} );
		expect( mockCore.saveEntityRecord ).toHaveBeenCalledWith(
			'postType',
			'crtxt_template',
			{
				id: 4,
				meta: {
					cortext_template_field_values: {
						'field-1': 'Open',
						'field-9': 'dropped by the server',
					},
				},
			},
			{ throwOnError: true }
		);
	} );

	it( 'deletes a template through core-data', async () => {
		mockCore.deleteEntityRecord.mockResolvedValueOnce( true );

		await deleteTemplate( 4 );

		expect( mockCore.deleteEntityRecord ).toHaveBeenCalledWith(
			'postType',
			'crtxt_template',
			4,
			{ force: true },
			{ throwOnError: true }
		);
	} );

	it( 'instantiates a template', async () => {
		apiFetch.mockResolvedValueOnce( { document: { id: 9 } } );

		expect( await instantiateTemplate( 4, { parent: 2 } ) ).toEqual( {
			id: 9,
		} );
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/templates/4/instantiate',
			method: 'POST',
			data: { parent: 2 },
		} );
	} );

	it( 'saves the order of a menu and reloads only that menu', async () => {
		apiFetch.mockResolvedValueOnce( { order: { 3: 0, 1: 1 } } );

		await reorderTemplates( [
			{ id: 3, kind: 'row', collection_id: 7 },
			{ id: 1, kind: 'row', collection_id: 7 },
		] );

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/templates/order',
			method: 'POST',
			data: { ids: [ 3, 1 ] },
		} );
		expect( mockCore.invalidateResolution ).toHaveBeenCalledWith(
			'getEntityRecords',
			[
				'postType',
				'crtxt_template',
				expect.objectContaining( {
					cortext_kind: 'row',
					cortext_collection: 7,
				} ),
			]
		);
		// The lists aren't emptied while they reload.
		expect( mockCore.receiveEntityRecords ).not.toHaveBeenCalled();
	} );
} );
