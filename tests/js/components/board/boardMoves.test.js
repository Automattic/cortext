import {
	canDropInColumn,
	nextValueForMove,
} from '../../../../src/components/board/boardMoves';

const getValue =
	( id ) =>
	( { item } ) =>
		item.meta?.[ id ] ?? null;
const select = {
	id: 'field-1',
	cortextFieldType: 'select',
	getValue: getValue( 'field-1' ),
};
const tags = {
	id: 'field-2',
	cortextFieldType: 'multiselect',
	getValue: getValue( 'field-2' ),
};
const statusOptions = [
	{ value: 'Todo', group: 'todo' },
	{ value: 'Doing', group: 'in_progress' },
	{ value: 'Review', group: 'in_progress' },
	{ value: 'Done', group: 'done' },
];
const column = ( kind, value ) => ( {
	id: `${ kind }:${ value }`,
	kind,
	value,
} );
const noValue = { id: '__no_value', kind: 'none', value: null };

describe( 'nextValueForMove', () => {
	it( 'gives a select row the option of the column it lands in', () => {
		expect(
			nextValueForMove( {
				field: select,
				row: { meta: { 'field-1': 'Todo' } },
				from: column( 'option', 'Todo' ),
				to: column( 'option', 'Done' ),
			} )
		).toBe( 'Done' );
	} );

	it( 'clears a select row dropped in the "No" column', () => {
		expect(
			nextValueForMove( {
				field: select,
				row: { meta: { 'field-1': 'Todo' } },
				from: column( 'option', 'Todo' ),
				to: noValue,
			} )
		).toBeNull();
	} );

	it( 'gives a Status row the first option of the group it lands in', () => {
		expect(
			nextValueForMove( {
				field: select,
				elements: statusOptions,
				row: { meta: { 'field-1': 'Done' } },
				from: column( 'group', 'done' ),
				to: column( 'group', 'in_progress' ),
			} )
		).toBe( 'Doing' );
	} );

	it( 'swaps only the value a multi-select card was dragged from', () => {
		expect(
			nextValueForMove( {
				field: tags,
				row: { meta: { 'field-2': [ 'ui', 'api' ] } },
				from: column( 'option', 'ui' ),
				to: column( 'option', 'docs' ),
			} )
		).toEqual( [ 'api', 'docs' ] );
	} );

	it( 'keeps one copy when a multi-select card lands on a value it has', () => {
		expect(
			nextValueForMove( {
				field: tags,
				row: { meta: { 'field-2': [ 'ui', 'api' ] } },
				from: column( 'option', 'ui' ),
				to: column( 'option', 'api' ),
			} )
		).toEqual( [ 'api' ] );
	} );

	it( 'adds the value to a multi-select card that had none', () => {
		expect(
			nextValueForMove( {
				field: tags,
				row: { meta: {} },
				from: noValue,
				to: column( 'option', 'ui' ),
			} )
		).toEqual( [ 'ui' ] );
	} );

	it( 'drops only the source value in the "No" column', () => {
		expect(
			nextValueForMove( {
				field: tags,
				row: { meta: { 'field-2': [ 'ui', 'api' ] } },
				from: column( 'option', 'ui' ),
				to: noValue,
			} )
		).toEqual( [ 'api' ] );
	} );

	it( 'changes nothing within the same column or outside any column', () => {
		const from = column( 'option', 'Todo' );
		const row = { meta: { 'field-1': 'Todo' } };

		expect(
			nextValueForMove( { field: select, row, from, to: from } )
		).toBeUndefined();
		expect(
			nextValueForMove( { field: select, row, from, to: undefined } )
		).toBeUndefined();
	} );

	it( 'refuses columns that take no cards', () => {
		const row = { meta: { 'field-1': 'Todo' } };
		const from = column( 'option', 'Todo' );

		expect(
			nextValueForMove( {
				field: select,
				row,
				from,
				to: column( 'unknown', 'Gone' ),
			} )
		).toBeUndefined();
		expect(
			nextValueForMove( {
				field: select,
				elements: [ { value: 'Todo', group: 'todo' } ],
				row,
				from,
				to: column( 'group', 'done' ),
			} )
		).toBeUndefined();
	} );
} );

describe( 'canDropInColumn', () => {
	it( 'takes cards in option, "No" and non-empty group columns', () => {
		expect( canDropInColumn( column( 'option', 'Todo' ) ) ).toBe( true );
		expect( canDropInColumn( noValue ) ).toBe( true );
		expect(
			canDropInColumn( column( 'group', 'done' ), statusOptions )
		).toBe( true );
	} );

	it( 'refuses stale values and groups with no options', () => {
		expect( canDropInColumn( column( 'unknown', 'Gone' ) ) ).toBe( false );
		expect( canDropInColumn( column( 'group', 'done' ), [] ) ).toBe(
			false
		);
	} );
} );
