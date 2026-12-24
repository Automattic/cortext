/**
 * Tests for `src/components/SortSettings.js`.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';

import SortSettings from '../../../src/components/SortSettings';

const FIELDS = [
	{ id: 'title', label: 'Title' },
	{ id: 'field-1', label: 'Due' },
	{ id: 'field-2', label: 'Tags', enableSorting: false },
	{ id: 'group-bucket:field-1', label: 'Due' },
];
const BOTH = {
	field: 'field-1',
	direction: 'desc',
	then: [ { field: 'title', direction: 'asc' } ],
};

async function openPanel( sort ) {
	const onChange = jest.fn();
	render(
		<SortSettings fields={ FIELDS } sort={ sort } onChange={ onChange } />
	);
	fireEvent.click( screen.getByRole( 'button', { name: /^Sort/ } ) );
	await act( async () => {} );
	return onChange;
}

describe( 'SortSettings', () => {
	it( 'adds a sort by a property that is not in use', async () => {
		const onChange = await openPanel( {
			field: 'title',
			direction: 'asc',
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Add sort' } ) );
		expect( onChange ).toHaveBeenCalledWith( {
			field: 'title',
			direction: 'asc',
			then: [ { field: 'field-1', direction: 'asc' } ],
		} );
	} );

	it( 'changes the direction of one sort and keeps the others', async () => {
		const onChange = await openPanel( BOTH );
		fireEvent.change(
			screen.getAllByRole( 'combobox', { name: 'Order' } )[ 1 ],
			{ target: { value: 'desc' } }
		);
		expect( onChange ).toHaveBeenCalledWith( {
			...BOTH,
			then: [ { field: 'title', direction: 'desc' } ],
		} );
	} );

	it( 'moves and removes sorts', async () => {
		const onChange = await openPanel( BOTH );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Actions for sort by Title' } )
		);
		await act( async () => {} );
		fireEvent.click( screen.getByRole( 'menuitem', { name: 'Move up' } ) );
		expect( onChange ).toHaveBeenLastCalledWith( {
			field: 'title',
			direction: 'asc',
			then: [ { field: 'field-1', direction: 'desc' } ],
		} );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Actions for sort by Due' } )
		);
		await act( async () => {} );
		fireEvent.click( screen.getByRole( 'menuitem', { name: 'Remove' } ) );
		expect( onChange ).toHaveBeenLastCalledWith( {
			field: 'title',
			direction: 'asc',
		} );
	} );

	it( 'names the sorts on the button and leaves the manual order out', async () => {
		await openPanel( { field: 'manual', direction: 'asc' } );
		expect(
			screen.getByRole( 'button', { name: 'Sort' } )
		).toBeInTheDocument();
		expect(
			screen.queryByRole( 'combobox', { name: 'Property' } )
		).not.toBeInTheDocument();
	} );
} );
