import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from '@wordpress/element';

import FilterSettings from '../../../src/components/FilterSettings';

const fields = [
	{
		id: 'title',
		label: 'Name',
		type: 'text',
		filterable: true,
		operators: [ 'is', 'contains', 'endsWith', 'isEmpty' ],
		filterBy: { operators: [ 'is', 'contains' ] },
	},
	{
		id: 'field-1',
		label: 'Status',
		type: 'text',
		cortextQueryType: 'select',
		filterable: true,
		operators: [ 'is', 'isNot', 'isAny', 'isNone' ],
		filterBy: { operators: [ 'isAny', 'isNone' ] },
		elements: [
			{ value: 'todo', label: 'To do' },
			{ value: 'done', label: 'Done' },
		],
	},
	{
		id: 'field-3',
		label: 'Due',
		type: 'date',
		filterable: true,
		operators: [ 'on', 'before', 'between' ],
	},
	{
		id: 'field-4',
		label: 'Contract',
		cortextQueryType: 'files',
		filterable: true,
		operators: [ 'isEmpty', 'isNotEmpty' ],
	},
	{
		id: 'field-5',
		label: 'Task count',
		cortextQueryType: 'rollup',
		cortextFilterType: 'number',
		filterable: true,
		operators: [ 'is', 'greaterThanOrEqual' ],
	},
	{ id: 'field-2', label: 'Files', filterable: false, operators: [] },
];

let saved;
function Harness( { initial } ) {
	const [ filters, setFilters ] = useState( initial );
	saved = filters;
	return (
		<FilterSettings
			fields={ fields }
			filters={ filters }
			onChange={ setFilters }
		/>
	);
}

async function open( initial = [] ) {
	render( <Harness initial={ initial } /> );
	await act( async () =>
		fireEvent.click(
			screen.getByRole( 'button', { name: /^Advanced filter/ } )
		)
	);
}
const button = ( name ) => screen.getByRole( 'button', { name } );

describe( 'FilterSettings', () => {
	it( 'adds conditions and matches any of them', async () => {
		await open();
		fireEvent.click( button( 'Add condition' ) );

		const property = screen.getByRole( 'combobox', { name: 'Property' } );
		expect( property ).toHaveFocus();
		expect(
			within( property )
				.getAllByRole( 'option' )
				.map( ( option ) => option.textContent )
		).toEqual( [ 'Name', 'Status', 'Due', 'Contract', 'Task count' ] );

		fireEvent.change( property, { target: { value: 'field-1' } } );
		fireEvent.click( button( 'Value' ) );
		fireEvent.click(
			await screen.findByRole( 'checkbox', { name: 'Done' } )
		);
		fireEvent.click( button( 'Add condition' ) );
		fireEvent.change( screen.getByRole( 'combobox', { name: 'Match' } ), {
			target: { value: 'OR' },
		} );

		expect( saved ).toEqual( [
			{
				relation: 'OR',
				filters: [
					{ field: 'field-1', operator: 'isAny', value: [ 'done' ] },
					{ field: 'title', operator: 'contains', value: undefined },
				],
			},
		] );
	} );

	it( 'puts a group that matches the other way inside', async () => {
		const first = { field: 'title', operator: 'is', value: 'A' };
		await open( [ first ] );
		fireEvent.click( button( 'Add group' ) );

		expect( saved ).toEqual( [
			first,
			{
				relation: 'OR',
				filters: [
					{ field: 'title', operator: 'contains', value: undefined },
				],
			},
		] );
		const group = screen.getByRole( 'group', {
			name: 'Group of conditions',
		} );
		fireEvent.click(
			within( group ).getByRole( 'button', { name: 'Remove group' } )
		);
		expect( saved ).toEqual( [ first ] );
	} );

	it( 'saves what is typed on leaving the field', async () => {
		await open( [ { field: 'title', operator: 'endsWith', value: 'a' } ] );
		const input = screen.getByRole( 'textbox', { name: 'Value' } );
		fireEvent.change( input, { target: { value: 'ab' } } );
		expect( saved[ 0 ].value ).toBe( 'a' );
		fireEvent.blur( input );
		expect( saved[ 0 ].value ).toBe( 'ab' );
	} );

	it( 'drops the value when the next question takes another kind', async () => {
		await open( [ { field: 'title', operator: 'contains', value: 'a' } ] );
		const operator = screen.getByRole( 'combobox', { name: 'Condition' } );
		fireEvent.change( operator, { target: { value: 'endsWith' } } );
		expect( saved[ 0 ].value ).toBe( 'a' );
		fireEvent.change( operator, { target: { value: 'isEmpty' } } );
		expect( saved[ 0 ].value ).toBeUndefined();
	} );

	it( 'asks each kind of property what it can answer', async () => {
		await open( [
			{ field: 'field-4', operator: 'isEmpty' },
			{ field: 'field-5', operator: 'greaterThanOrEqual', value: 2 },
		] );
		const [ files, count ] = screen
			.getAllByRole( 'combobox', { name: 'Condition' } )
			.map( ( select ) =>
				within( select )
					.getAllByRole( 'option' )
					.map( ( option ) => option.textContent )
			);

		expect( files ).toEqual( [ 'is empty', 'is not empty' ] );
		expect( count ).toEqual( [ 'is', 'is at least' ] );
		expect(
			screen.getByRole( 'spinbutton', { name: 'Value' } )
		).toHaveValue( 2 );
	} );

	it( 'picks days that move with today', async () => {
		await open( [
			{ field: 'field-3', operator: 'on', value: undefined },
		] );
		const pick = ( name, value ) =>
			fireEvent.change( screen.getByRole( 'combobox', { name } ), {
				target: { value },
			} );

		pick( 'Day', 'today' );
		expect( saved[ 0 ].value ).toBe( 'relative:today' );

		pick( 'Day', 'past' );
		expect( saved[ 0 ].value ).toBe( 'relative:past_7_days' );
		pick( 'Unit', 'weeks' );
		const count = screen.getByRole( 'spinbutton', { name: 'How many' } );
		fireEvent.change( count, { target: { value: '2' } } );
		fireEvent.blur( count );
		expect( saved[ 0 ].value ).toBe( 'relative:past_2_weeks' );

		pick( 'Day', 'exact' );
		expect( saved[ 0 ].value ).toBeUndefined();
	} );

	it( 'keeps the focus in the panel when a condition goes', async () => {
		await open( [ { field: 'title', operator: 'contains', value: 'a' } ] );
		fireEvent.click( button( 'Remove condition' ) );
		expect( saved ).toEqual( [] );
		expect( button( 'Add condition' ) ).toHaveFocus();
	} );
} );
