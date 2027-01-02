import {
	createReduxStore,
	createRegistry,
	RegistryProvider,
} from '@wordpress/data';
import {
	act,
	renderHook as renderPlainHook,
	waitFor,
} from '@testing-library/react';

jest.mock( '@wordpress/core-data', () => ( {
	store: 'core',
	useEntityRecord: jest.fn(),
} ) );
jest.mock( '../../../src/hooks/useCollectionFields', () => jest.fn() );
jest.mock( '../../../src/templates/actions', () => ( {
	...jest.requireActual( '../../../src/templates/actions' ),
	saveTemplateFieldValues: jest.fn(),
} ) );

import { useEntityRecord } from '@wordpress/core-data';
import useCollectionFields from '../../../src/hooks/useCollectionFields';
import { saveTemplateFieldValues } from '../../../src/templates/actions';
import useTemplateEditing from '../../../src/templates/useTemplateEditing';

const collection = {
	id: 210,
	title: { raw: 'Tasks' },
	meta: { cortext_singular_name: 'Task' },
};
const fields = [
	{ id: 'field-1', label: 'Status' },
	{ id: 'field-2', label: 'Priority' },
	{ id: 'field-3', label: 'Total', editable: false },
];

function rowTemplate( values = {} ) {
	return {
		id: 123,
		type: 'crtxt_template',
		title: { raw: 'Bug report' },
		meta: {
			cortext_template_kind: 'row',
			cortext_template_collection_id: 210,
			cortext_template_field_values: values,
		},
	};
}

// The template as Core Data has it, and its unsaved edits.
let registry, stored, edits;

function renderHook( callback, { initialProps } = {} ) {
	return renderPlainHook( callback, {
		initialProps,
		wrapper: ( { children } ) => (
			<RegistryProvider value={ registry }>{ children }</RegistryProvider>
		),
	} );
}

beforeEach( () => {
	stored = {};
	edits = undefined;
	registry = createRegistry();
	registry.register(
		createReduxStore( 'core', {
			reducer: () => ( {} ),
			selectors: {
				getEditedEntityRecord: () => ( {
					meta: {
						cortext_template_field_values:
							edits?.meta.cortext_template_field_values ?? stored,
					},
				} ),
				getEntityRecordNonTransientEdits: () => edits,
			},
			actions: {
				editEntityRecord: ( _kind, _name, _id, next ) => {
					edits = next;
					return { type: 'EDIT' };
				},
			},
		} )
	);
	useEntityRecord.mockImplementation( ( _kind, _name, id ) => ( {
		record: id === 210 ? collection : null,
	} ) );
	useCollectionFields.mockReturnValue( { fields } );
	saveTemplateFieldValues.mockReset();
} );

describe( 'useTemplateEditing', () => {
	it( 'is off for anything but a template', () => {
		const { result } = renderHook( () => useTemplateEditing( null ) );

		expect( result.current.isTemplate ).toBe( false );
		expect( result.current.collectionId ).toBe( null );
		expect( useCollectionFields ).toHaveBeenLastCalledWith( null );
	} );

	it( "gives a row template its collection's trait and the properties it can fill in", () => {
		const template = rowTemplate( { 'field-1': 'todo' } );
		const { result } = renderHook( () => useTemplateEditing( template ) );

		expect( result.current ).toEqual(
			expect.objectContaining( {
				isTemplate: true,
				isRowTemplate: true,
				collectionId: 210,
				collection,
				traits: [ { id: 210, title: 'Tasks', singular_name: 'Task' } ],
			} )
		);
		// System properties, rollups and formulas can't be filled in.
		expect( result.current.fields.map( ( field ) => field.id ) ).toEqual( [
			'field-1',
			'field-2',
		] );
		expect( result.current.fallbackRecord.meta ).toEqual( {
			'field-1': 'todo',
		} );
	} );

	it( 'gives a template of the sidebar no properties or defaults', () => {
		const { result } = renderHook( () =>
			useTemplateEditing( {
				id: 9,
				type: 'crtxt_template',
				meta: {
					cortext_template_kind: 'page',
					cortext_template_field_values: { 'field-1': 'stale' },
				},
			} )
		);

		expect( result.current.isRowTemplate ).toBe( false );
		expect( result.current.fields ).toEqual( [] );
		expect( result.current.traits ).toEqual( [] );
		expect( result.current.fallbackRecord.meta ).toEqual( {} );
		expect( result.current.mutationContext.saveRowField ).toBe( null );
	} );

	it( 'saves property changes in order, each on top of the one before', async () => {
		let finishFirst;
		saveTemplateFieldValues
			.mockImplementationOnce(
				( _id, values ) =>
					new Promise( ( resolve ) => {
						finishFirst = () => {
							stored = values;
							resolve( { values } );
						};
					} )
			)
			.mockImplementation( async ( _id, values ) => ( { values } ) );
		const template = rowTemplate( { 'field-1': 'todo' } );
		const { result } = renderHook( () => useTemplateEditing( template ) );
		const { saveRowField } = result.current.mutationContext;

		let first;
		let second;
		act( () => {
			first = saveRowField( 123, 'field-1', 'open' );
			second = saveRowField( 123, 'field-2', 'high' );
		} );
		await waitFor( () =>
			expect( saveTemplateFieldValues ).toHaveBeenCalledTimes( 1 )
		);
		expect( saveTemplateFieldValues ).toHaveBeenNthCalledWith( 1, 123, {
			'field-1': 'open',
		} );

		await act( async () => {
			finishFirst();
			await first;
			await second;
		} );
		expect( saveTemplateFieldValues ).toHaveBeenNthCalledWith( 2, 123, {
			'field-1': 'open',
			'field-2': 'high',
		} );
	} );

	it( 'saves people with their guests, and a place with its coordinates and address', async () => {
		const shown = { 'field-1': [ { id: 7, name: 'Ana' } ] };
		saveTemplateFieldValues.mockImplementation( async ( _id, values ) => {
			stored = values;
			return { values, hydrated: shown };
		} );
		const template = rowTemplate();
		const { result } = renderHook( () => useTemplateEditing( template ) );
		const { saveRowField } = result.current.mutationContext;

		let saved;
		await act( async () => {
			saved = await saveRowField( 123, 'field-1', {
				users: [ 7 ],
				guests: [ { name: 'Rosa' } ],
			} );
			await saveRowField( 123, 'field-2', {
				text: 'Lisbon',
				coords: '38.7,-9.1',
				address: 'Lisbon, Portugal',
			} );
		} );

		expect( saveTemplateFieldValues ).toHaveBeenLastCalledWith( 123, {
			'field-1': [ 7 ],
			'person-guests-1': '[{"name":"Rosa"}]',
			'field-2': 'Lisbon',
			'place-coords-2': '38.7,-9.1',
			'place-address-2': 'Lisbon, Portugal',
		} );
		expect( saved.cortext_hydrated_meta ).toEqual( shown );
	} );

	it( 'shows the files and people the template has', () => {
		const shown = { 'field-1': [ { id: 7, name: 'Ana' } ] };
		const template = {
			...rowTemplate( { 'field-1': [ 7 ] } ),
			cortext_hydrated_meta: shown,
		};
		const { result } = renderHook( () => useTemplateEditing( template ) );

		expect( result.current.fallbackRecord.cortext_hydrated_meta ).toEqual(
			shown
		);
	} );

	it( 'shows a property being saved before the save lands', async () => {
		saveTemplateFieldValues.mockReturnValue( new Promise( () => {} ) );
		const template = rowTemplate( { 'field-1': 'todo' } );
		const { result } = renderHook( () => useTemplateEditing( template ) );

		act( () => {
			result.current.mutationContext.saveRowField(
				123,
				'field-1',
				'open'
			);
		} );

		await waitFor( () =>
			expect( result.current.fallbackRecord.meta ).toEqual( {
				'field-1': 'open',
			} )
		);
	} );

	it( 'keeps saving after a failed save', async () => {
		saveTemplateFieldValues
			.mockRejectedValueOnce( new Error( 'Nope' ) )
			.mockImplementation( async ( _id, values ) => ( { values } ) );
		const template = rowTemplate();
		const { result } = renderHook( () => useTemplateEditing( template ) );
		const { saveRowField } = result.current.mutationContext;

		await act( async () => {
			await expect(
				saveRowField( 123, 'field-1', 'open' )
			).rejects.toThrow( 'Nope' );
			await saveRowField( 123, 'field-2', 'high' );
		} );

		// The failed value isn't stored, so the next save leaves it out.
		expect( saveTemplateFieldValues ).toHaveBeenLastCalledWith( 123, {
			'field-2': 'high',
		} );
		expect( result.current.fallbackRecord.meta ).toEqual( {} );
	} );

	it( 'adds a value to the ones that wait as unsaved edits', async () => {
		edits = {
			meta: { cortext_template_field_values: { 'field-1': 'open' } },
		};
		const template = rowTemplate( { 'field-1': 'todo' } );
		const { result } = renderHook( () => useTemplateEditing( template ) );

		await act( async () => {
			await expect(
				result.current.mutationContext.saveRowField(
					123,
					'field-2',
					'high'
				)
			).rejects.toThrow();
		} );

		expect( saveTemplateFieldValues ).not.toHaveBeenCalled();
		expect( edits.meta.cortext_template_field_values ).toEqual( {
			'field-1': 'open',
			'field-2': 'high',
		} );
	} );

	it( "keeps one template's unsaved values out of the next one", async () => {
		saveTemplateFieldValues.mockReturnValue( new Promise( () => {} ) );
		const { result, rerender } = renderHook(
			( { template } ) => useTemplateEditing( template ),
			{ initialProps: { template: rowTemplate( { 'field-1': 'todo' } ) } }
		);

		act( () => {
			result.current.mutationContext.saveRowField(
				123,
				'field-1',
				'open'
			);
		} );
		await waitFor( () =>
			expect( result.current.fallbackRecord.meta ).toEqual( {
				'field-1': 'open',
			} )
		);

		rerender( {
			template: {
				...rowTemplate( { 'field-2': 'low' } ),
				id: 456,
			},
		} );

		expect( result.current.fallbackRecord.meta ).toEqual( {
			'field-2': 'low',
		} );
	} );

	it( 'drops a failed value saved before switching away', async () => {
		let failFirst;
		saveTemplateFieldValues.mockImplementationOnce(
			() =>
				new Promise( ( resolve, reject ) => {
					failFirst = () => reject( new Error( 'Nope' ) );
				} )
		);
		const first = rowTemplate( { 'field-1': 'todo' } );
		const { result, rerender } = renderHook(
			( { template } ) => useTemplateEditing( template ),
			{ initialProps: { template: first } }
		);

		let request;
		act( () => {
			request = result.current.mutationContext.saveRowField(
				123,
				'field-1',
				'open'
			);
		} );
		await waitFor( () =>
			expect( saveTemplateFieldValues ).toHaveBeenCalled()
		);
		rerender( { template: { ...rowTemplate(), id: 456 } } );
		await act( async () => {
			failFirst();
			await expect( request ).rejects.toThrow( 'Nope' );
		} );
		rerender( { template: first } );

		expect( result.current.fallbackRecord.meta ).toEqual( {
			'field-1': 'todo',
		} );
	} );
} );
