import {
	NO_VALUE_COLUMN_ID,
	boardColumns,
	resolveBoardGroupField,
} from '../../../../src/components/board/boardColumns';

const getValue =
	( id ) =>
	( { item } ) =>
		item.meta?.[ id ] ?? null;

const statusField = {
	id: 'field-1',
	label: 'Status',
	cortextFieldType: 'select',
	cortextOptionGroups: [ { id: 'todo' } ],
	getValue: getValue( 'field-1' ),
	elements: [
		{ value: 'Todo', label: 'Todo', group: 'todo', color: 'gray' },
		{ value: 'Doing', label: 'Doing', group: 'in_progress' },
		{
			value: 'Review',
			label: 'Review',
			group: 'in_progress',
			icon: 'in_review',
		},
		{ value: 'Done', label: 'Done', group: 'done' },
	],
};
const selectField = {
	id: 'field-2',
	label: 'Priority',
	cortextFieldType: 'select',
	cortextOptionGroups: [],
	getValue: getValue( 'field-2' ),
	elements: [
		{ value: 'High', label: 'High' },
		{ value: 'Low', label: 'Low' },
	],
};
const tagsField = {
	id: 'field-3',
	label: 'Tags',
	cortextFieldType: 'multiselect',
	getValue: getValue( 'field-3' ),
	elements: [
		{ value: 'ui', label: 'UI' },
		{ value: 'api', label: 'API' },
	],
};
const textField = { id: 'field-4', label: 'Notes', cortextFieldType: 'text' };

const row = ( id, meta ) => ( { id, meta } );

function summary( columns ) {
	return columns.map( ( column ) => [
		column.label,
		column.rows.map( ( item ) => item.id ),
	] );
}

describe( 'resolveBoardGroupField', () => {
	it( 'keeps the saved property while it can group cards', () => {
		expect(
			resolveBoardGroupField(
				[ textField, tagsField, statusField ],
				'field-3'
			)
		).toBe( tagsField );
	} );

	it( 'prefers a Status, then a select, then a multi-select', () => {
		expect(
			resolveBoardGroupField( [ tagsField, selectField, statusField ] )
		).toBe( statusField );
		expect( resolveBoardGroupField( [ tagsField, selectField ] ) ).toBe(
			selectField
		);
		expect( resolveBoardGroupField( [ textField, tagsField ] ) ).toBe(
			tagsField
		);
	} );

	it( 'falls back when the saved property can no longer group cards', () => {
		expect(
			resolveBoardGroupField( [ textField, selectField ], 'field-4' )
		).toBe( selectField );
	} );

	it( 'returns null without a property to group by', () => {
		expect( resolveBoardGroupField( [ textField ] ) ).toBeNull();
	} );
} );

describe( 'boardColumns', () => {
	it( 'gives every option a column, in option order, even when empty', () => {
		const columns = boardColumns(
			[
				row( 1, { 'field-1': 'Done' } ),
				row( 2, { 'field-1': 'Todo' } ),
				row( 3, { 'field-1': 'Todo' } ),
			],
			statusField
		);

		expect( summary( columns ) ).toEqual( [
			[ 'Todo', [ 2, 3 ] ],
			[ 'Doing', [] ],
			[ 'Review', [] ],
			[ 'Done', [ 1 ] ],
		] );
		expect( columns[ 0 ] ).toMatchObject( {
			kind: 'option',
			value: 'Todo',
			color: 'gray',
			group: 'todo',
			statusIcon: 'not_started',
		} );
		expect( columns[ 2 ].statusIcon ).toBe( 'in_review' );
	} );

	it( 'puts rows without a value first, in a column shown only when used', () => {
		const columns = boardColumns(
			[
				row( 1, { 'field-2': 'Low' } ),
				row( 2, {} ),
				row( 3, { 'field-2': '' } ),
			],
			selectField
		);

		expect( summary( columns ) ).toEqual( [
			[ 'No Priority', [ 2, 3 ] ],
			[ 'High', [] ],
			[ 'Low', [ 1 ] ],
		] );
		expect( columns[ 0 ] ).toMatchObject( {
			id: NO_VALUE_COLUMN_ID,
			kind: 'none',
			value: null,
		} );
		expect(
			boardColumns( [ row( 1, { 'field-2': 'Low' } ) ], selectField ).map(
				( column ) => column.id
			)
		).not.toContain( NO_VALUE_COLUMN_ID );
	} );

	it( 'keeps a value that is no longer an option in a column of its own', () => {
		const columns = boardColumns(
			[
				row( 1, { 'field-2': 'Urgent' } ),
				row( 2, { 'field-2': 'Urgent' } ),
			],
			selectField
		);

		expect( summary( columns ) ).toEqual( [
			[ 'High', [] ],
			[ 'Low', [] ],
			[ 'Urgent', [ 1, 2 ] ],
		] );
		expect( columns[ 2 ].kind ).toBe( 'unknown' );
	} );

	it( 'shows a multi-select row in the column of each of its values', () => {
		const columns = boardColumns(
			[
				row( 1, { 'field-3': [ 'ui', 'api' ] } ),
				row( 2, { 'field-3': [ 'api', 'api' ] } ),
				row( 3, { 'field-3': [] } ),
			],
			tagsField
		);

		expect( summary( columns ) ).toEqual( [
			[ 'No Tags', [ 3 ] ],
			[ 'UI', [ 1 ] ],
			[ 'API', [ 1, 2 ] ],
		] );
	} );

	it( 'groups a Status by workflow group when asked', () => {
		const columns = boardColumns(
			[
				row( 1, { 'field-1': 'Review' } ),
				row( 2, { 'field-1': 'Doing' } ),
				row( 3, { 'field-1': 'Done' } ),
			],
			statusField,
			{ statusColumns: 'groups' }
		);

		expect( summary( columns ) ).toEqual( [
			[ 'To-do', [] ],
			[ 'In progress', [ 1, 2 ] ],
			[ 'Done', [ 3 ] ],
		] );
		expect( columns[ 1 ] ).toMatchObject( {
			kind: 'group',
			value: 'in_progress',
			group: 'in_progress',
			statusIcon: 'in_progress',
		} );
	} );

	it( 'reverses the columns and leaves out the empty ones when asked', () => {
		const rows = [
			row( 1, { 'field-1': 'Doing' } ),
			row( 2, { 'field-1': 'Done' } ),
			row( 3, {} ),
		];
		const labels = ( cards, options ) =>
			boardColumns( cards, statusField, options ).map(
				( column ) => column.label
			);

		expect(
			labels( rows, { reverseColumns: true, hideEmptyColumns: true } )
		).toEqual( [ 'No Status', 'Done', 'Doing' ] );
		// A board without cards keeps its columns, to add the first one.
		expect( labels( [], { hideEmptyColumns: true } ) ).toEqual(
			labels( [] )
		);
	} );

	it( 'ignores the group setting for a plain select', () => {
		const columns = boardColumns( [], selectField, {
			statusColumns: 'groups',
		} );

		expect( columns.map( ( column ) => column.label ) ).toEqual( [
			'High',
			'Low',
		] );
	} );

	it( 'leaves a Status’s group filter entries out of the columns', () => {
		const columns = boardColumns( [], {
			...statusField,
			elements: [
				{ value: 'group:todo', label: 'To-do group' },
				...statusField.elements,
			],
			cortextElements: statusField.elements,
		} );

		expect( columns.map( ( column ) => column.label ) ).toEqual( [
			'Todo',
			'Doing',
			'Review',
			'Done',
		] );
	} );

	it( 'reads the options it is given over the field’s own', () => {
		const columns = boardColumns( [], selectField, {
			elements: [ { value: 'Medium', label: 'Medium' } ],
		} );

		expect( columns.map( ( column ) => column.label ) ).toEqual( [
			'Medium',
		] );
	} );
} );
