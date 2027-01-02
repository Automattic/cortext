/**
 * Tests for `src/components/GroupSettings.js`.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';

import GroupSettings, {
	movedRange,
} from '../../../src/components/GroupSettings';

const FIELDS = [
	{ id: 'title', label: 'Title', type: 'text', sortable: true },
	{ id: 'field-1', label: 'Due', type: 'date', sortable: true },
	{ id: 'field-2', label: 'Pages', type: 'number', sortable: true },
	{ id: 'field-5', label: 'Type', type: 'select', sortable: true },
	{ id: 'field-3', label: 'Files', type: 'media', sortable: false },
	{
		id: 'field-4',
		label: 'Tags',
		type: 'array',
		cortextFieldType: 'multiselect',
	},
	{
		id: 'field-6',
		label: 'Status',
		type: 'text',
		cortextFieldType: 'select',
		cortextOptionGroups: [ {} ],
		sortable: true,
	},
	{
		id: 'field-7',
		label: 'Cities',
		type: 'array',
		cortextFieldType: 'rollup',
	},
	{ id: 'group-bucket:field-1', label: 'Due', type: 'text' },
];

// The toggle groups measure their options.
beforeAll( () => {
	window.ResizeObserver = class {
		observe() {}
		unobserve() {}
		disconnect() {}
	};
} );

afterAll( () => {
	delete window.ResizeObserver;
} );

async function openPanel( groupBy ) {
	const onChange = jest.fn();
	render(
		<GroupSettings
			fields={ FIELDS }
			groupBy={ groupBy }
			onChange={ onChange }
		/>
	);
	fireEvent.click( screen.getByRole( 'button', { name: /^Group/ } ) );
	// The popover settles its position after opening.
	await act( async () => {} );
	return onChange;
}

describe( 'GroupSettings', () => {
	it( 'offers the properties the server can group by', async () => {
		await openPanel( null );

		expect(
			Array.from(
				screen.getByRole( 'combobox', { name: 'Group by' } ).options
			).map( ( option ) => option.textContent )
		).toEqual( [
			'Nothing',
			'Title',
			'Due',
			'Pages',
			'Type',
			'Tags',
			'Status',
		] );
		expect(
			screen.queryByRole( 'radiogroup', { name: 'Order' } )
		).not.toBeInTheDocument();
	} );

	it( 'starts a date with a group per day', async () => {
		const onChange = await openPanel( null );

		fireEvent.change(
			screen.getByRole( 'combobox', { name: 'Group by' } ),
			{
				target: { value: 'field-1' },
			}
		);

		expect( onChange ).toHaveBeenCalledWith( {
			field: 'field-1',
			direction: 'asc',
			granularity: 'day',
		} );
	} );

	it( 'groups dates by month', async () => {
		const onChange = await openPanel( {
			field: 'field-1',
			direction: 'desc',
			granularity: 'day',
		} );

		fireEvent.change(
			screen.getByRole( 'combobox', { name: 'One group per' } ),
			{ target: { value: 'month' } }
		);

		expect( onChange ).toHaveBeenCalledWith( {
			field: 'field-1',
			direction: 'desc',
			granularity: 'month',
		} );
	} );

	it( 'groups a title by its first letter', async () => {
		const onChange = await openPanel( null );

		fireEvent.change(
			screen.getByRole( 'combobox', { name: 'Group by' } ),
			{ target: { value: 'title' } }
		);

		expect( onChange ).toHaveBeenCalledWith( {
			field: 'title',
			direction: 'asc',
			granularity: 'letter',
		} );
	} );

	it( 'groups a Status by its groups', async () => {
		const onChange = await openPanel( { field: 'field-6' } );

		fireEvent.click(
			screen.getByRole( 'radio', { name: 'Status group' } )
		);

		expect( onChange ).toHaveBeenCalledWith( {
			field: 'field-6',
			direction: 'asc',
			granularity: 'group',
		} );
	} );

	it( 'groups numbers by range', async () => {
		const onChange = await openPanel( {
			field: 'field-2',
			direction: 'asc',
		} );

		fireEvent.click( screen.getByRole( 'radio', { name: 'Range' } ) );
		expect( onChange ).toHaveBeenLastCalledWith( {
			field: 'field-2',
			direction: 'asc',
			range: { start: 0, end: 100, size: 10 },
		} );
	} );

	it( 'takes the other end of a range along when one passes it', async () => {
		const onChange = await openPanel( {
			field: 'field-2',
			direction: 'asc',
			range: { start: 0, end: 100, size: 10 },
		} );

		const from = screen.getByRole( 'spinbutton', { name: 'From' } );
		fireEvent.change( from, { target: { value: '200' } } );
		fireEvent.blur( from );

		expect( onChange ).toHaveBeenLastCalledWith( {
			field: 'field-2',
			direction: 'asc',
			range: { start: 200, end: 300, size: 10 },
		} );
	} );

	it( 'waits for a number typed digit by digit before moving anything', async () => {
		const onChange = await openPanel( {
			field: 'field-2',
			direction: 'asc',
			range: { start: 20, end: 100, size: 10 },
		} );

		// On the way from 100 to 80, To reads 10 for a moment.
		const to = screen.getByRole( 'spinbutton', { name: 'To' } );
		fireEvent.change( to, { target: { value: '10' } } );
		fireEvent.change( to, { target: { value: '80' } } );
		expect( onChange ).not.toHaveBeenCalled();
		fireEvent.blur( to );

		expect( onChange ).toHaveBeenLastCalledWith( {
			field: 'field-2',
			direction: 'asc',
			range: { start: 20, end: 80, size: 10 },
		} );
	} );

	it( 'puts the size back when it isn’t above zero, keeping focus', async () => {
		const onChange = await openPanel( {
			field: 'field-2',
			direction: 'asc',
			range: { start: 0, end: 100, size: 10 },
		} );

		const size = screen.getByRole( 'spinbutton', { name: 'Size' } );
		size.focus();
		fireEvent.change( size, { target: { value: '0' } } );
		fireEvent.keyDown( size, { key: 'Enter' } );
		await act( async () => {} );

		expect( onChange ).not.toHaveBeenCalled();
		expect( size ).toHaveValue( 10 );
		expect( size ).toHaveFocus();
	} );

	it( 'keeps focus moving on when an emptied field is left', async () => {
		const onChange = await openPanel( {
			field: 'field-2',
			direction: 'asc',
			range: { start: 0, end: 100, size: 10 },
		} );

		const from = screen.getByRole( 'spinbutton', { name: 'From' } );
		const to = screen.getByRole( 'spinbutton', { name: 'To' } );
		from.focus();
		fireEvent.change( from, { target: { value: '' } } );
		await act( async () => to.focus() );

		expect( onChange ).not.toHaveBeenCalled();
		expect( from ).toHaveValue( 0 );
		expect( to ).toHaveFocus();
	} );

	it( 'names the property a view groups by on the button', async () => {
		await openPanel( { field: 'field-2', direction: 'asc' } );

		expect(
			screen.getByRole( 'button', { name: 'Group: Pages' } )
		).toBeInTheDocument();
	} );

	it( 'leaves a range out once the property is no longer a number', async () => {
		const onChange = await openPanel( {
			field: 'field-5',
			direction: 'asc',
			range: { start: 0, end: 100, size: 10 },
		} );

		expect(
			screen.queryByRole( 'spinbutton', { name: 'From' } )
		).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'radio', { name: 'Descending' } ) );
		expect( onChange ).toHaveBeenCalledWith( {
			field: 'field-5',
			direction: 'desc',
		} );
	} );

	it( 'puts groups in descending order', async () => {
		const onChange = await openPanel( {
			field: 'field-5',
			direction: 'asc',
		} );

		fireEvent.click( screen.getByRole( 'radio', { name: 'Descending' } ) );

		expect( onChange ).toHaveBeenCalledWith( {
			field: 'field-5',
			direction: 'desc',
		} );
	} );

	it( 'stops grouping', async () => {
		const onChange = await openPanel( {
			field: 'field-1',
			granularity: 'week',
		} );

		fireEvent.change(
			screen.getByRole( 'combobox', { name: 'Group by' } ),
			{
				target: { value: '' },
			}
		);

		expect( onChange ).toHaveBeenCalledWith( null );
	} );
} );

describe( 'movedRange', () => {
	const range = { start: 0, end: 100, size: 10 };

	it( 'keeps the other end when it still fits', () => {
		expect( movedRange( range, 'start', '40' ) ).toEqual( {
			start: 40,
			end: 100,
			size: 10,
		} );
		expect( movedRange( range, 'end', '60.5' ) ).toEqual( {
			start: 0,
			end: 60.5,
			size: 10,
		} );
	} );

	it( 'moves the other end along, keeping the width', () => {
		expect( movedRange( range, 'start', '100' ) ).toEqual( {
			start: 100,
			end: 200,
			size: 10,
		} );
		expect( movedRange( range, 'end', '-20' ) ).toEqual( {
			start: -120,
			end: -20,
			size: 10,
		} );
	} );

	it( 'ignores an empty number or a size that isn’t above zero', () => {
		expect( movedRange( range, 'start', '' ) ).toBeNull();
		expect( movedRange( range, 'size', '0' ) ).toBeNull();
		expect( movedRange( range, 'size', '0.5' ) ).toEqual( {
			...range,
			size: 0.5,
		} );
	} );
} );
