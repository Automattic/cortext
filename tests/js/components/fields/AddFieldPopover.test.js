import { fireEvent, render, screen, waitFor } from '@testing-library/react';

jest.mock( '@wordpress/core-data', () => ( {
	useEntityRecord: jest.fn(),
	useEntityRecords: jest.fn(),
} ) );

jest.mock( '../../../../src/collections', () => ( {
	...jest.requireActual( '../../../../src/collections' ),
	buildFieldListQuery: jest.fn( ( ids ) => ( { include: ids } ) ),
} ) );

jest.mock( '../../../../src/components/CollectionFieldsContext', () => ( {
	useCollectionFieldsContext: jest.fn(),
} ) );

jest.mock( '../../../../src/hooks/useFieldMutations', () => ( {
	useCreateField: jest.fn(),
} ) );

import { useEntityRecord, useEntityRecords } from '@wordpress/core-data';
import AddFieldPopover from '../../../../src/components/fields/AddFieldPopover';
import { useCollectionFieldsContext } from '../../../../src/components/CollectionFieldsContext';
import { useCreateField } from '../../../../src/hooks/useFieldMutations';

const run = jest.fn();
let targetFields;

beforeEach( () => {
	jest.clearAllMocks();
	targetFields = [
		{
			id: 88,
			title: { raw: 'Amount', rendered: 'Amount' },
			meta: { type: 'number' },
		},
	];
	run.mockResolvedValue( { id: 100, type: 'rollup' } );
	useCreateField.mockReturnValue( {
		run,
		isBusy: false,
		error: null,
	} );
	useCollectionFieldsContext.mockReturnValue( {
		fields: [
			{
				id: 'field-77',
				recordId: 77,
				cortextType: 'relation',
				label: 'Invoices',
				relatedCollectionId: 9,
			},
		],
	} );
	useEntityRecord.mockImplementation( ( kind, name, id ) => ( {
		record:
			kind === 'postType' && name === 'crtxt_trait' && id === 9
				? {
						id: 9,
						title: { raw: 'Invoices', rendered: 'Invoices' },
						meta: {
							fields: targetFields.map( ( field ) => field.id ),
						},
				  }
				: null,
	} ) );
	useEntityRecords.mockImplementation( ( kind, name ) => {
		if ( kind === 'postType' && name === 'crtxt_field' ) {
			return { records: targetFields };
		}
		return { records: [] };
	} );
} );

describe( 'AddFieldPopover rollup config', () => {
	it( 'shows type icons in the picker', () => {
		render( <AddFieldPopover collectionId={ 5 } /> );

		const numberButton = screen.getByRole( 'button', { name: 'Number' } );
		expect(
			numberButton.querySelector(
				'.cortext-add-field-popover__type-icon[data-cortext-field-type="number"]'
			)
		).toBeInTheDocument();
	} );

	it( 'creates a Status as a select with one option per group', async () => {
		render( <AddFieldPopover collectionId={ 5 } /> );

		fireEvent.click( screen.getByRole( 'button', { name: 'Status' } ) );

		await waitFor( () => expect( run ).toHaveBeenCalledTimes( 1 ) );
		const payload = run.mock.calls[ 0 ][ 0 ];
		expect( payload ).toMatchObject( {
			title: 'Status',
			type: 'select',
			status_groups: true,
		} );
		expect( payload.options.map( ( o ) => o.group ) ).toEqual( [
			'todo',
			'in_progress',
			'done',
		] );
	} );

	it( 'orders rollup controls as relation, target field, then calculate', async () => {
		render( <AddFieldPopover collectionId={ 5 } /> );

		fireEvent.click( screen.getByRole( 'button', { name: 'Rollup' } ) );

		const relation = await screen.findByLabelText( 'Relation' );
		const target = screen.getByLabelText( 'Target property' );
		const calculate = screen.getByLabelText( 'Calculate' );
		const controls = screen.getAllByRole( 'combobox' );

		expect( controls[ 0 ] ).toBe( relation );
		expect( controls[ 1 ] ).toBe( target );
		expect( controls[ 2 ] ).toBe( calculate );
	} );

	it( 'defaults value rollup names to the related collection, target, and aggregator', async () => {
		render( <AddFieldPopover collectionId={ 5 } /> );

		fireEvent.click( screen.getByRole( 'button', { name: 'Rollup' } ) );

		await waitFor( () =>
			expect( screen.getByLabelText( 'Target property' ) ).toHaveValue(
				'88'
			)
		);

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create rollup' } )
		);

		await waitFor( () =>
			expect( run ).toHaveBeenCalledWith( {
				title: 'Invoices / Amount (Show original)',
				type: 'rollup',
				rollup_relation_field_id: 77,
				rollup_target_field_id: 88,
				rollup_aggregator: 'show_original',
			} )
		);
	} );

	it( 'preselects the only relation and only target field', async () => {
		render( <AddFieldPopover collectionId={ 5 } /> );

		fireEvent.click( screen.getByRole( 'button', { name: 'Rollup' } ) );

		await waitFor( () =>
			expect( screen.getByLabelText( 'Target property' ) ).toHaveValue(
				'88'
			)
		);

		fireEvent.change( screen.getByLabelText( 'Calculate' ), {
			target: { value: 'sum' },
		} );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create rollup' } )
		);

		await waitFor( () =>
			expect( run ).toHaveBeenCalledWith( {
				title: 'Invoices / Amount (Sum)',
				type: 'rollup',
				rollup_relation_field_id: 77,
				rollup_target_field_id: 88,
				rollup_aggregator: 'sum',
			} )
		);
	} );

	it( "rolls up the related documents' titles", async () => {
		render( <AddFieldPopover collectionId={ 5 } /> );

		fireEvent.click( screen.getByRole( 'button', { name: 'Rollup' } ) );

		await screen.findByLabelText( 'Target property' );
		fireEvent.change( screen.getByLabelText( 'Target property' ), {
			target: { value: 'title' },
		} );
		expect( screen.queryByRole( 'option', { name: 'Sum' } ) ).toBeNull();
		fireEvent.change( screen.getByLabelText( 'Calculate' ), {
			target: { value: 'count_unique' },
		} );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create rollup' } )
		);

		await waitFor( () =>
			expect( run ).toHaveBeenCalledWith( {
				title: 'Invoices / Title (Count unique values)',
				type: 'rollup',
				rollup_relation_field_id: 77,
				rollup_target_field_id: 'title',
				rollup_aggregator: 'count_unique',
			} )
		);
	} );

	it( 'creates Count all rollups without a target field', async () => {
		targetFields = [];
		render( <AddFieldPopover collectionId={ 5 } /> );

		fireEvent.click( screen.getByRole( 'button', { name: 'Rollup' } ) );

		await waitFor( () =>
			expect( screen.getByLabelText( 'Calculate' ) ).toHaveValue(
				'count'
			)
		);

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Create rollup' } )
		);

		await waitFor( () =>
			expect( run ).toHaveBeenCalledWith( {
				title: 'Invoices (Count all)',
				type: 'rollup',
				rollup_relation_field_id: 77,
				rollup_aggregator: 'count',
			} )
		);
	} );

	it( 'adds number calculations only after selecting a number target', async () => {
		targetFields = [
			{
				id: 88,
				title: { raw: 'Amount', rendered: 'Amount' },
				meta: { type: 'number' },
			},
			{
				id: 89,
				title: { raw: 'Due', rendered: 'Due' },
				meta: { type: 'date' },
			},
		];
		render( <AddFieldPopover collectionId={ 5 } /> );

		fireEvent.click( screen.getByRole( 'button', { name: 'Rollup' } ) );

		await screen.findByLabelText( 'Target property' );
		expect( screen.queryByRole( 'option', { name: 'Sum' } ) ).toBeNull();
		expect(
			screen.queryByRole( 'option', { name: 'Latest date' } )
		).toBeNull();

		fireEvent.change( screen.getByLabelText( 'Target property' ), {
			target: { value: '88' },
		} );

		expect( screen.getByRole( 'option', { name: 'Sum' } ) ).toBeTruthy();
		expect(
			screen.queryByRole( 'option', { name: 'Latest date' } )
		).toBeNull();
	} );

	it( 'adds date calculations only after selecting a date target', async () => {
		targetFields = [
			{
				id: 88,
				title: { raw: 'Amount', rendered: 'Amount' },
				meta: { type: 'number' },
			},
			{
				id: 89,
				title: { raw: 'Due', rendered: 'Due' },
				meta: { type: 'date' },
			},
		];
		render( <AddFieldPopover collectionId={ 5 } /> );

		fireEvent.click( screen.getByRole( 'button', { name: 'Rollup' } ) );

		await screen.findByLabelText( 'Target property' );
		expect(
			screen.queryByRole( 'option', { name: 'Earliest date' } )
		).toBeNull();

		fireEvent.change( screen.getByLabelText( 'Target property' ), {
			target: { value: '89' },
		} );

		expect(
			screen.getByRole( 'option', { name: 'Earliest date' } )
		).toBeTruthy();
		expect(
			screen.getByRole( 'option', { name: 'Latest date' } )
		).toBeTruthy();
		expect(
			screen.getByRole( 'option', { name: 'Date range' } )
		).toBeTruthy();
		expect( screen.queryByRole( 'option', { name: 'Sum' } ) ).toBeNull();
	} );

	it( 'adds checkbox calculations only after selecting a checkbox target', async () => {
		targetFields = [
			{
				id: 88,
				title: { raw: 'Amount', rendered: 'Amount' },
				meta: { type: 'number' },
			},
			{
				id: 90,
				title: { raw: 'Done', rendered: 'Done' },
				meta: { type: 'checkbox' },
			},
		];
		render( <AddFieldPopover collectionId={ 5 } /> );

		fireEvent.click( screen.getByRole( 'button', { name: 'Rollup' } ) );

		await screen.findByLabelText( 'Target property' );
		expect(
			screen.queryByRole( 'option', { name: 'Percent checked' } )
		).toBeNull();

		fireEvent.change( screen.getByLabelText( 'Target property' ), {
			target: { value: '90' },
		} );

		for ( const name of [
			'Checked',
			'Unchecked',
			'Percent checked',
			'Percent unchecked',
		] ) {
			expect( screen.getByRole( 'option', { name } ) ).toBeTruthy();
		}
		expect( screen.queryByRole( 'option', { name: 'Sum' } ) ).toBeNull();
	} );
} );

describe( 'AddFieldPopover relation config', () => {
	const collectionRecords = ( search ) =>
		search === 'Archive'
			? [ { id: 140, title: { raw: 'Archive', rendered: 'Archive' } } ]
			: [ { id: 12, title: { raw: 'Clients', rendered: 'Clients' } } ];

	beforeEach( () => {
		// The combobox scrolls the highlighted suggestion into view; jsdom
		// does not implement it.
		window.Element.prototype.scrollIntoView = jest.fn();
		useEntityRecords.mockImplementation( ( kind, name, query ) => {
			if ( name === 'crtxt_document' && query?.cortext_collections ) {
				return {
					records: collectionRecords( query.search ),
					isResolving: false,
					hasResolved: true,
				};
			}
			return { records: [] };
		} );
		useEntityRecord.mockImplementation( ( kind, name, id ) => ( {
			record:
				name === 'crtxt_document' && id === 5
					? { id: 5, title: { raw: 'Projects' } }
					: null,
		} ) );
	} );

	it( 'relates to a collection found by search and names the reverse field after the source', async () => {
		render( <AddFieldPopover collectionId={ 5 } /> );
		fireEvent.click( screen.getByRole( 'button', { name: 'Relation' } ) );

		const target = screen.getByRole( 'combobox', { name: 'Related to' } );
		fireEvent.focus( target );
		fireEvent.change( target, { target: { value: 'Archive' } } );

		const option = await screen.findByRole( 'option', {
			name: 'Archive',
		} );
		fireEvent.click( option );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Add relation' } )
		);

		await waitFor( () =>
			expect( run ).toHaveBeenCalledWith(
				expect.objectContaining( {
					type: 'relation',
					related_collection_id: 140,
					reverse_title: 'Related Projects',
					reverse_hidden: false,
				} )
			)
		);
	} );

	it( 'starts the related property hidden when it is switched off', async () => {
		render( <AddFieldPopover collectionId={ 5 } /> );
		fireEvent.click( screen.getByRole( 'button', { name: 'Relation' } ) );

		const target = screen.getByRole( 'combobox', { name: 'Related to' } );
		fireEvent.focus( target );
		fireEvent.click(
			await screen.findByRole( 'option', { name: 'Clients' } )
		);
		fireEvent.click( screen.getByLabelText( 'Add related property' ) );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Add relation' } )
		);

		await waitFor( () =>
			expect( run ).toHaveBeenCalledWith(
				expect.objectContaining( {
					related_collection_id: 12,
					reverse_hidden: true,
				} )
			)
		);
	} );
} );

describe( 'AddFieldPopover built-in properties', () => {
	it( 'leaves them out, since they are shown from the view options', () => {
		render( <AddFieldPopover collectionId={ 5 } /> );

		expect( screen.queryByText( 'Built-in' ) ).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Last edited by' } )
		).not.toBeInTheDocument();
	} );
} );

describe( 'AddFieldPopover ID config', () => {
	it( 'creates an ID with the typed prefix', async () => {
		run.mockResolvedValue( { id: 101, type: 'unique_id' } );
		const onCreate = jest.fn();
		render( <AddFieldPopover collectionId={ 5 } onCreate={ onCreate } /> );

		fireEvent.click( screen.getByRole( 'button', { name: 'ID' } ) );
		fireEvent.change( screen.getByLabelText( 'Prefix' ), {
			target: { value: ' TASK ' },
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Add ID' } ) );

		await waitFor( () =>
			expect( run ).toHaveBeenCalledWith( {
				title: 'ID',
				type: 'unique_id',
				id_prefix: 'TASK',
			} )
		);
		expect( onCreate ).toHaveBeenCalledWith( {
			id: 101,
			type: 'unique_id',
		} );
	} );
} );
