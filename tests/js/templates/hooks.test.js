import { act, renderHook } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

jest.mock( '@wordpress/core-data', () => ( {
	__esModule: true,
	store: 'core',
	useEntityRecords: jest.fn(),
} ) );

jest.mock( '@wordpress/data', () => ( {
	__esModule: true,
	dispatch: jest.fn( () => ( { receiveEntityRecords: jest.fn() } ) ),
	useDispatch: jest.fn(),
} ) );

import { useEntityRecords } from '@wordpress/core-data';
import { useDispatch } from '@wordpress/data';
import { afterDocumentTrash } from '../../../src/documents/invalidation';
import {
	useInstantiateTemplate,
	useReorderTemplates,
	useTemplates,
} from '../../../src/templates/hooks';

beforeEach( () => {
	apiFetch.mockReset();
	useDispatch.mockReset();
	useEntityRecords.mockReset();
	useEntityRecords.mockReturnValue( { records: null, hasResolved: false } );
} );

describe( 'useTemplates', () => {
	it( 'asks core-data for a collection’s templates without their bodies', () => {
		renderHook( () => useTemplates( { kind: 'row', collectionId: 7 } ) );

		expect( useEntityRecords ).toHaveBeenCalledWith(
			'postType',
			'crtxt_template',
			expect.objectContaining( {
				cortext_kind: 'row',
				cortext_collection: 7,
				per_page: -1,
				_fields: [
					'id',
					'title',
					'meta',
					'modified_gmt',
					'cortext_is_default',
					'menu_order',
				],
			} ),
			{ enabled: true }
		);
	} );

	it( 'leaves the collection out to list every collection’s templates', () => {
		renderHook( () => useTemplates( { kind: 'row', enabled: false } ) );

		const [ , , query, options ] = useEntityRecords.mock.calls[ 0 ];
		expect( query ).not.toHaveProperty( 'cortext_collection' );
		expect( query ).not.toHaveProperty( 'context' );
		expect( options ).toEqual( { enabled: false } );
	} );

	it( 'gives each template its title, defaults and default flag', () => {
		useEntityRecords.mockReturnValue( {
			hasResolved: true,
			records: [
				{
					id: 5,
					title: { raw: 'Weekly sync' },
					modified_gmt: '2026-12-01T10:00:00',
					cortext_is_default: true,
					menu_order: 3,
					meta: {
						cortext_template_kind: 'row',
						cortext_template_collection_id: 7,
						cortext_template_field_values: { 'field-1': 'Open' },
					},
				},
			],
		} );

		const { result } = renderHook( () =>
			useTemplates( { kind: 'row', collectionId: 7 } )
		);

		expect( result.current ).toEqual( {
			isResolving: false,
			templates: [
				{
					id: 5,
					title: 'Weekly sync',
					kind: 'row',
					collection_id: 7,
					field_values: { 'field-1': 'Open' },
					is_default: true,
					modified: '2026-12-01T10:00:00',
					menu_order: 3,
				},
			],
		} );
	} );

	it( 'is resolving until the first list arrives', () => {
		const { result } = renderHook( () => useTemplates( { kind: 'page' } ) );

		expect( result.current ).toEqual( {
			isResolving: true,
			templates: [],
		} );
	} );
} );

describe( 'useInstantiateTemplate', () => {
	it( 'invalidates document lists after instantiating a template', async () => {
		const invalidateResolution = jest.fn();
		useDispatch.mockReturnValue( { invalidateResolution } );
		apiFetch.mockResolvedValueOnce( { document: { id: 11 } } );

		const { result } = renderHook( () => useInstantiateTemplate() );

		await act( async () => {
			await result.current( 9, { parent: 3 } );
		} );

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/templates/9/instantiate',
			method: 'POST',
			data: { parent: 3 },
		} );
		expect( invalidateResolution ).toHaveBeenCalledTimes(
			afterDocumentTrash.length
		);
	} );
} );

describe( 'useReorderTemplates', () => {
	it( 'saves only the templates whose place changed', async () => {
		const saveEntityRecord = jest.fn().mockResolvedValue( {} );
		useDispatch.mockReturnValue( { saveEntityRecord } );

		const { result } = renderHook( () => useReorderTemplates() );

		await act( async () => {
			await result.current( [
				{ id: 3, menu_order: 0 },
				{ id: 1, menu_order: 0 },
				{ id: 2, menu_order: 2 },
			] );
		} );

		expect( saveEntityRecord ).toHaveBeenCalledTimes( 1 );
		expect( saveEntityRecord ).toHaveBeenCalledWith(
			'postType',
			'crtxt_template',
			{ id: 1, menu_order: 1 },
			{ throwOnError: true }
		);
	} );
} );
