import { renderHook } from '@testing-library/react';

jest.mock( '@wordpress/core-data', () => ( {
	store: 'core',
	useEntityRecord: jest.fn(),
	useEntityRecords: jest.fn(),
} ) );

const mockCurrentUser = { current: { id: 1, name: 'Admin' } };
jest.mock( '@wordpress/data', () => ( {
	useSelect: ( selector ) =>
		selector( () => ( {
			getCurrentUser: () => mockCurrentUser.current,
		} ) ),
} ) );

const mockSystemFieldsPeople = { current: null };

jest.mock( '../../../src/hooks/fieldMapping', () => ( {
	mapField: ( field ) => ( {
		id: `field-${ field.id }`,
		recordId: field.id,
		label: field.title?.raw ?? String( field.id ),
		cortextType: field.meta?.type ?? 'text',
		editable: true,
	} ),
	systemFields: ( people ) => {
		mockSystemFieldsPeople.current = people;
		return [
			{
				id: 'created_at',
				label: 'Created',
				cortextType: 'datetime',
				editable: false,
			},
		];
	},
} ) );

import { useEntityRecord, useEntityRecords } from '@wordpress/core-data';
import useCollectionFields from '../../../src/hooks/useCollectionFields';

const collectionRecord = {
	id: 5,
	meta: { fields: [ 10 ], slug: 'projects' },
};
const fieldRecords = [
	{
		id: 10,
		title: { raw: 'Status', rendered: 'Status' },
		meta: { type: 'text' },
	},
];

describe( 'useCollectionFields', () => {
	let collectionState;
	let fieldsState;

	beforeEach( () => {
		collectionState = {
			record: collectionRecord,
			isResolving: false,
			hasResolved: true,
		};
		fieldsState = {
			records: fieldRecords,
			isResolving: false,
			hasResolved: true,
		};
		useEntityRecord.mockImplementation( () => collectionState );
		useEntityRecords.mockImplementation( () => fieldsState );
	} );

	it( 'keeps stable fields visible while the collection record refetches', () => {
		const { result, rerender } = renderHook( () =>
			useCollectionFields( 5 )
		);

		expect( result.current.isResolving ).toBe( false );
		expect( result.current.fields.map( ( field ) => field.id ) ).toEqual( [
			'field-10',
			'created_at',
		] );

		collectionState = {
			record: collectionRecord,
			isResolving: true,
			hasResolved: false,
		};
		rerender();

		expect( result.current.isResolving ).toBe( false );
		expect( result.current.fields.map( ( field ) => field.id ) ).toEqual( [
			'field-10',
			'created_at',
		] );
	} );

	it( 'still reports resolving before the first collection record arrives', () => {
		collectionState = {
			record: null,
			isResolving: true,
			hasResolved: false,
		};
		fieldsState = {
			records: [],
			isResolving: false,
			hasResolved: false,
		};

		const { result } = renderHook( () => useCollectionFields( 5 ) );

		expect( result.current.isResolving ).toBe( true );
	} );

	it.each( [ null, undefined, 0 ] )(
		'requests nothing and reports no loading for the ID %s',
		( id ) => {
			// What core-data returns while the hook is disabled.
			collectionState = {
				record: null,
				isResolving: false,
				hasResolved: false,
			};
			fieldsState = { ...collectionState, records: null };

			const { result } = renderHook( () => useCollectionFields( id ) );

			expect( useEntityRecord ).toHaveBeenLastCalledWith(
				'postType',
				'crtxt_document',
				0,
				{ enabled: false }
			);
			expect( result.current.isResolving ).toBe( false );
			expect( result.current.fieldsResolved ).toBe( false );
			expect( result.current.collection ).toBeNull();
		}
	);

	it( 'offers the current user in the person filters', () => {
		collectionState = {
			...collectionState,
			record: {
				...collectionRecord,
				cortext_people: [ { id: 2, name: 'Ana' } ],
			},
		};
		renderHook( () => useCollectionFields( 5 ) );
		expect( mockSystemFieldsPeople.current ).toEqual( [
			{ id: 2, name: 'Ana' },
			{ id: 1, name: 'Admin' },
		] );

		mockCurrentUser.current = { id: 2, name: 'Ana' };
		renderHook( () => useCollectionFields( 5 ) );
		expect( mockSystemFieldsPeople.current ).toEqual( [
			{ id: 2, name: 'Ana' },
		] );
		mockCurrentUser.current = { id: 1, name: 'Admin' };
	} );
} );
