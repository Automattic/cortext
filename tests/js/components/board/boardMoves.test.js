import {
	canDropInColumn,
	cardPlacement,
	neighborsForDrop,
	nextValueForMove,
	placeRow,
	valueForNewRow,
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

describe( 'neighborsForDrop', () => {
	const rows = [ { id: 1 }, { id: 2 }, { id: 3 } ];

	it( 'places a card from another column between the cards around the drop', () => {
		expect( neighborsForDrop( rows, 9, 0 ) ).toEqual( {
			after_id: null,
			before_id: 1,
		} );
		expect( neighborsForDrop( rows, 9, 2 ) ).toEqual( {
			after_id: 2,
			before_id: 3,
		} );
		expect( neighborsForDrop( rows, 9, 3 ) ).toEqual( {
			after_id: 3,
			before_id: null,
		} );
	} );

	it( 'moves a card within its own column', () => {
		expect( neighborsForDrop( rows, 1, 3 ) ).toEqual( {
			after_id: 3,
			before_id: null,
		} );
		expect( neighborsForDrop( rows, 3, 0 ) ).toEqual( {
			after_id: null,
			before_id: 1,
		} );
		expect( neighborsForDrop( rows, 1, 2 ) ).toEqual( {
			after_id: 2,
			before_id: 3,
		} );
	} );

	it( 'leaves a card dropped where it already is', () => {
		expect( neighborsForDrop( rows, 2, 1 ) ).toBeNull();
		expect( neighborsForDrop( rows, 2, 2 ) ).toBeNull();
	} );

	it( 'has no neighbors in an otherwise empty column', () => {
		expect( neighborsForDrop( [], 9, 0 ) ).toBeNull();
		expect( neighborsForDrop( [ { id: 9 } ], 9, 1 ) ).toBeNull();
	} );
} );

describe( 'placeRow', () => {
	const rows = [ { id: 1 }, { id: 2 }, { id: 3 }, { id: 4 } ];
	const ids = ( list ) => list.map( ( row ) => row.id );

	it( 'puts the row right before its next neighbor', () => {
		expect(
			ids( placeRow( rows, 4, { before_id: 2, after_id: 1 } ) )
		).toEqual( [ 1, 4, 2, 3 ] );
	} );

	it( 'puts the row right after its previous neighbor when it goes last', () => {
		expect(
			ids( placeRow( rows, 1, { before_id: null, after_id: 3 } ) )
		).toEqual( [ 2, 3, 1, 4 ] );
	} );

	it( 'leaves the rows alone when the row is not among them', () => {
		expect( placeRow( rows, 9, { before_id: 1, after_id: null } ) ).toBe(
			rows
		);
	} );
} );

describe( 'valueForNewRow', () => {
	it( 'starts a row with the value of the column it is created in', () => {
		expect(
			valueForNewRow( {
				field: select,
				column: column( 'option', 'Done' ),
			} )
		).toBe( 'Done' );
		expect(
			valueForNewRow( { field: tags, column: column( 'option', 'ui' ) } )
		).toEqual( [ 'ui' ] );
		expect(
			valueForNewRow( {
				field: select,
				elements: statusOptions,
				column: column( 'group', 'in_progress' ),
			} )
		).toBe( 'Doing' );
	} );

	it( 'gives an empty value in the "No" column', () => {
		expect(
			valueForNewRow( { field: select, column: noValue } )
		).toBeNull();
		expect( valueForNewRow( { field: tags, column: noValue } ) ).toEqual(
			[]
		);
	} );
} );

describe( 'cardPlacement', () => {
	const a = { id: 1 };
	const b = { id: 2 };
	const c = { id: 3 };
	const d = { id: 4 };
	const todo = {
		id: 'todo',
		kind: 'option',
		value: 'Todo',
		rows: [ a, b, c ],
		gapIndex: null,
	};
	const done = {
		id: 'done',
		kind: 'option',
		value: 'Done',
		rows: [ d ],
		gapIndex: null,
	};
	const rows = [ a, b, c, d ];
	const dragging = ( row ) => ( { row, column: todo } );

	it( 'keeps the card in its own place with no landing', () => {
		expect(
			cardPlacement( { activeCard: dragging( b ), landing: null, rows } )
		).toEqual( { columnId: 'todo', index: 1, isPastGap: false } );
	} );

	it( 'keeps the card in its own place when the drop would not move it', () => {
		expect(
			cardPlacement( {
				activeCard: dragging( b ),
				landing: { column: todo, index: 2 },
				rows,
				canPlaceByHand: true,
			} )
		).toEqual( { columnId: 'todo', index: 1, isPastGap: false } );
	} );

	it( 'counts the place among the other cards when placed by hand', () => {
		expect(
			cardPlacement( {
				activeCard: dragging( a ),
				landing: { column: todo, index: 3 },
				rows,
				canPlaceByHand: true,
			} )
		).toEqual( { columnId: 'todo', index: 2, isPastGap: false } );
		expect(
			cardPlacement( {
				activeCard: dragging( a ),
				landing: { column: done, index: 0 },
				rows,
				canPlaceByHand: true,
			} )
		).toEqual( { columnId: 'done', index: 0, isPastGap: false } );
	} );

	it( 'counts a multi-select copy in the target column', () => {
		const tagged = {
			id: 'tagged',
			kind: 'option',
			value: 'Tagged',
			rows: [ d, a, c ],
			gapIndex: null,
		};
		// `a` also shows in "Tagged"; dropping its "Todo" copy below `c`
		// there leaves the other copy where it is.
		expect(
			cardPlacement( {
				activeCard: dragging( a ),
				landing: { column: tagged, index: 3 },
				rows,
				canPlaceByHand: true,
			} )
		).toEqual( { columnId: 'tagged', index: 3, isPastGap: false } );
	} );

	it( 'keeps the view’s order on a sorted board', () => {
		expect(
			cardPlacement( {
				activeCard: dragging( c ),
				landing: { column: done, index: 0 },
				rows,
				canPlaceByHand: false,
			} )
		).toEqual( { columnId: 'done', index: 0, isPastGap: false } );
		expect(
			cardPlacement( {
				activeCard: dragging( b ),
				landing: { column: todo, index: 0 },
				rows,
				canPlaceByHand: false,
			} )
		).toEqual( { columnId: 'todo', index: 1, isPastGap: false } );
	} );

	it( 'keeps the card in its own place over a column that takes no cards', () => {
		const unknown = {
			id: 'gone',
			kind: 'unknown',
			value: 'Gone',
			rows: [],
		};
		expect(
			cardPlacement( {
				activeCard: dragging( c ),
				landing: { column: unknown, index: 0 },
				rows,
				canPlaceByHand: true,
			} )
		).toEqual( { columnId: 'todo', index: 2, isPastGap: false } );
	} );

	it( 'goes after the cards that aren’t loaded on a sorted board', () => {
		const far = { id: 9, position: 40 };
		const near = { id: 8, position: 1.5 };
		const partly = {
			id: 'partly',
			kind: 'option',
			value: 'Partly',
			rows: [
				{ id: 11, position: 1 },
				{ id: 12, position: 7 },
			],
			gapIndex: 2,
			until: 7,
		};
		const all = [ partly.rows[ 0 ], near, partly.rows[ 1 ], far ];
		const from = { ...todo, rows: [ near, far ] };
		const place = ( row ) =>
			cardPlacement( {
				activeCard: { row, column: from },
				landing: { column: partly, index: 0 },
				rows: all,
				canPlaceByHand: false,
			} );

		expect( place( near ) ).toEqual( {
			columnId: 'partly',
			index: 1,
			isPastGap: false,
		} );
		expect( place( far ) ).toEqual( {
			columnId: 'partly',
			index: 2,
			isPastGap: true,
		} );
	} );
} );

describe( 'a column that is only partly loaded', () => {
	const cards = [ { id: 1 }, { id: 2 }, { id: 3 } ];

	it( 'puts a card dropped at the end right after the last loaded one', () => {
		expect( neighborsForDrop( cards, 9, 2, 2 ) ).toEqual( {
			after_id: 2,
			before_id: null,
			right_next: true,
		} );
		// The first card after the gap comes back before it.
		expect( neighborsForDrop( cards, 3, 2, 2 ) ).toEqual( {
			after_id: 2,
			before_id: null,
			right_next: true,
		} );
		// The last loaded card is already there.
		expect( neighborsForDrop( cards, 2, 2, 2 ) ).toBeNull();
	} );

	it( 'keeps the card in the loaded part of the column', () => {
		const rows = [
			{ id: 1, position: 0 },
			{ id: 2, position: 4 },
			{ id: 5, position: 6 },
			{ id: 9, position: 90 },
		];
		const placed = ( position ) =>
			placeRow( rows, 9, position ).map( ( row ) => [
				row.id,
				row.position,
			] );

		expect(
			placed( { after_id: 2, before_id: null, right_next: true } )
		).toEqual( [
			[ 1, 0 ],
			[ 2, 4 ],
			[ 9, 4 ],
			[ 5, 6 ],
		] );
		expect( placed( { after_id: 1, before_id: 2 } )[ 1 ] ).toEqual( [
			9, 2,
		] );
	} );
} );
