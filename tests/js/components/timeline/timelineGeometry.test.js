import {
	barGeometry,
	dayAtOffset,
	dayOffset,
	timelineGroups,
	timelineHeader,
	timelineSpan,
	timelineWeekends,
} from '../../../../src/components/timeline/timelineGeometry';

describe( 'timelineSpan', () => {
	it( 'reaches around today in whole months', () => {
		expect( timelineSpan( [], '2026-12-10', 'month' ) ).toEqual( {
			start: '2026-10-01',
			end: '2027-02-28',
			days: 151,
			dayWidth: 16,
		} );
	} );

	it( 'reaches out to every row', () => {
		const span = timelineSpan(
			[ { start: '2026-03-02', end: '2027-08-30' } ],
			'2026-12-10',
			'quarter'
		);
		expect( span.start ).toBe( '2026-03-01' );
		expect( span.end ).toBe( '2027-08-31' );
		expect( span.dayWidth ).toBe( 6 );
	} );

	it( 'keeps whole weeks on the week scale', () => {
		const span = timelineSpan( [], '2026-12-10', 'week', 1 );
		expect( span.start ).toBe( '2026-11-23' );
		expect( span.end ).toBe( '2026-12-27' );
		expect( span.dayWidth ).toBe( 48 );
	} );
} );

describe( 'bar geometry', () => {
	const span = timelineSpan( [], '2026-12-10', 'month' );

	it( 'puts a bar from its first day to the end of its last', () => {
		expect(
			barGeometry( span, { start: '2026-10-03', end: '2026-10-05' } )
		).toEqual( { offset: 32, width: 48 } );
	} );

	it( 'gives a single day a bar one day wide', () => {
		expect(
			barGeometry( span, { start: '2026-10-01', end: '2026-10-01' } )
		).toEqual( { offset: 0, width: 16 } );
	} );

	it( 'reads the day under a point', () => {
		expect( dayOffset( span, '2026-11-01' ) ).toBe( 31 * 16 );
		expect( dayAtOffset( span, 31 * 16 + 15 ) ).toBe( '2026-11-01' );
		expect( dayAtOffset( span, -40 ) ).toBe( span.start );
		expect( dayAtOffset( span, 1e6 ) ).toBe( span.end );
	} );
} );

describe( 'timelineHeader', () => {
	it( 'marks months and the days of the week scale', () => {
		const span = timelineSpan( [], '2026-12-30', 'week', 1 );
		const { months, units } = timelineHeader( span, 'week', 1 );
		expect( months.map( ( month ) => month.day ) ).toEqual( [
			'2026-12-01',
			'2027-01-01',
		] );
		// December starts before the span; its piece starts with it.
		expect( months[ 0 ].offset ).toBe( 0 );
		expect( units ).toHaveLength( span.days );
		expect( units[ 1 ] ).toEqual( {
			day: '2026-12-15',
			offset: 48,
			width: 48,
		} );
	} );

	it( 'marks weeks on the month and quarter scales', () => {
		const span = timelineSpan( [], '2026-12-10', 'quarter', 1 );
		const { units } = timelineHeader( span, 'quarter', 1 );
		expect( units[ 0 ].day ).toBe( '2026-06-01' );
		expect( units[ 1 ].day ).toBe( '2026-06-08' );
		expect( units[ 1 ].width ).toBe( 42 );
	} );
} );

describe( 'timelineGroups', () => {
	const status = {
		id: 'field-1',
		elements: [
			{ value: 'todo', label: 'Todo' },
			{ value: 'done', label: 'Done' },
		],
		getValue: ( { item } ) => item.status,
	};
	const rows = [
		{ id: 1, status: 'done' },
		{ id: 2, status: '' },
		{ id: 3, status: 'todo' },
		{ id: 4, status: 'done' },
	];

	it( 'groups rows in the order of the options, with no value last', () => {
		expect(
			timelineGroups( rows, status ).map( ( group ) => [
				group.label,
				group.rows.map( ( row ) => row.id ),
			] )
		).toEqual( [
			[ 'Todo', [ 3 ] ],
			[ 'Done', [ 1, 4 ] ],
			[ '', [ 2 ] ],
		] );
	} );

	it( 'reverses the groups for a descending group by', () => {
		expect(
			timelineGroups( rows, status, 'desc' ).map(
				( group ) => group.label
			)
		).toEqual( [ 'Done', 'Todo', '' ] );
	} );

	it( 'keeps groups without options in the order the rows come in', () => {
		const effort = {
			id: 'field-3',
			getValue: ( { item } ) => item.effort,
		};
		expect(
			timelineGroups(
				[ { effort: 2 }, { effort: 5 }, { effort: 10 } ],
				effort
			).map( ( group ) => group.label )
		).toEqual( [ '2', '5', '10' ] );
	} );

	it( 'puts values that aren’t options after the options', () => {
		expect(
			timelineGroups(
				[
					{ id: 1, status: 'done' },
					{ id: 2, status: 'gone' },
					{ id: 3, status: 'todo' },
				],
				status
			).map( ( group ) => group.label )
		).toEqual( [ 'Todo', 'Done', 'gone' ] );
	} );

	it( 'keeps every row in one group without a property', () => {
		expect( timelineGroups( rows, undefined ) ).toEqual( [
			{ key: '', label: null, rows },
		] );
	} );
} );

describe( 'timelineWeekends', () => {
	it( 'shades each Saturday and Sunday as one span', () => {
		const span = timelineSpan( [], '2026-12-10', 'week', 1 );
		const weekends = timelineWeekends( span );
		expect( weekends[ 0 ] ).toEqual( {
			day: '2026-11-28',
			end: '2026-11-29',
			offset: 5 * 48,
			width: 2 * 48,
		} );
		expect( weekends ).toHaveLength( 5 );
	} );
} );
