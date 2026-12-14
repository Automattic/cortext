import { getSettings, setSettings } from '@wordpress/date';

import {
	agendaDays,
	calendarEntries,
	calendarWeeks,
	layoutWeek,
	layoutWeekWithDrop,
	shownDays,
	stepAnchor,
} from '../../../../src/components/calendar/calendarGrid';
import { startOfWeek } from '../../../../src/utils/siteDay';
import {
	resolveDateField,
	rowDays,
} from '../../../../src/components/dateLayouts/dateRows';

const defaultSettings = getSettings();

function setTimezone( timezone ) {
	setSettings( {
		...defaultSettings,
		timezone: { ...defaultSettings.timezone, ...timezone },
	} );
}

const dateField = {
	id: 'field-1',
	type: 'date',
	getValue: ( { item } ) => item.meta?.[ 'field-1' ],
};
const datetimeField = { ...dateField, type: 'datetime' };

function row( id, value ) {
	return { id, meta: { 'field-1': value } };
}

describe( 'calendarWeeks', () => {
	it( 'covers the month in whole weeks starting on Sunday', () => {
		const weeks = calendarWeeks( '2026-12-10', 'month', 0 );
		expect( weeks ).toHaveLength( 5 );
		expect( weeks[ 0 ][ 0 ] ).toBe( '2026-11-29' );
		expect( weeks[ 4 ][ 6 ] ).toBe( '2027-01-02' );
	} );

	it( 'starts weeks on the site’s first day', () => {
		const monday = calendarWeeks( '2026-12-10', 'month', 1 );
		expect( monday[ 0 ][ 0 ] ).toBe( '2026-11-30' );
		expect( monday[ monday.length - 1 ][ 6 ] ).toBe( '2027-01-03' );

		const saturday = calendarWeeks( '2026-12-10', 'month', 6 );
		expect( saturday[ 0 ][ 0 ] ).toBe( '2026-11-28' );
	} );

	it( 'shows four to six weeks', () => {
		// February 2026 starts on a Sunday and has 28 days.
		expect( calendarWeeks( '2026-02-01', 'month', 0 ) ).toHaveLength( 4 );
		// August 2026 starts on a Saturday and has 31 days.
		expect( calendarWeeks( '2026-08-01', 'month', 0 ) ).toHaveLength( 6 );
	} );

	it( 'shows one week on the week scale', () => {
		expect( calendarWeeks( '2026-12-10', 'week', 1 ) ).toEqual( [
			[
				'2026-12-07',
				'2026-12-08',
				'2026-12-09',
				'2026-12-10',
				'2026-12-11',
				'2026-12-12',
				'2026-12-13',
			],
		] );
	} );

	it( 'steps by months and weeks across years', () => {
		expect( stepAnchor( '2026-12-31', 'month', 1 ) ).toBe( '2027-01-01' );
		expect( stepAnchor( '2026-01-15', 'month', -1 ) ).toBe( '2025-12-01' );
		expect( stepAnchor( '2026-12-28', 'week', 1 ) ).toBe( '2027-01-04' );
		expect( startOfWeek( '2027-01-01', 1 ) ).toBe( '2026-12-28' );
	} );

	it( 'steps a day over a hidden weekend', () => {
		const weekends = false;
		// Friday, December 11, to Monday and back.
		expect( stepAnchor( '2026-12-11', 'day', 1, { weekends } ) ).toBe(
			'2026-12-14'
		);
		expect( stepAnchor( '2026-12-14', 'day', -1, { weekends } ) ).toBe(
			'2026-12-11'
		);
		// A Saturday shows the Monday after it.
		expect( stepAnchor( '2026-12-12', 'day', 0, { weekends } ) ).toBe(
			'2026-12-14'
		);
	} );
} );

describe( 'rowDays', () => {
	afterEach( () => setSettings( defaultSettings ) );

	it( 'reads a date and a date with an end', () => {
		expect( rowDays( row( 1, '2026-12-03' ), dateField ) ).toMatchObject( {
			start: '2026-12-03',
			end: '2026-12-03',
			time: null,
		} );
		expect(
			rowDays( row( 1, '2026-12-03/2026-12-09' ), dateField )
		).toMatchObject( {
			start: '2026-12-03',
			end: '2026-12-09',
			time: null,
		} );
	} );

	it( 'puts a datetime on the site’s day', () => {
		setTimezone( { string: 'Pacific/Auckland', offset: 13 } );
		expect(
			rowDays( row( 1, '2026-12-31T20:00:00+00:00' ), datetimeField )
		).toMatchObject( {
			start: '2027-01-01',
			end: '2027-01-01',
			time: '09:00',
		} );

		setTimezone( { string: 'America/Los_Angeles', offset: -8 } );
		expect(
			rowDays( row( 1, '2027-01-01T03:00:00+00:00' ), datetimeField )
		).toMatchObject( {
			start: '2026-12-31',
			end: '2026-12-31',
			time: '19:00',
		} );
	} );

	it( 'spans the site days a datetime range covers', () => {
		setTimezone( { string: 'Europe/Madrid', offset: 1 } );
		expect(
			rowDays(
				row( 1, '2026-12-03T22:30:00+00:00/2026-12-04T23:30:00+00:00' ),
				datetimeField
			)
		).toMatchObject( {
			start: '2026-12-03',
			end: '2026-12-05',
			time: '23:30',
		} );
	} );

	it( 'keeps the last day of whole days on a datetime property', () => {
		expect(
			rowDays(
				row( 1, '2026-12-01T00:00:00+00:00/2026-12-03T00:00:00+00:00' ),
				datetimeField
			)
		).toMatchObject( { start: '2026-12-01', end: '2026-12-03' } );
	} );

	it( 'reads midnight with no end as a day without a time', () => {
		expect(
			rowDays( row( 1, '2026-12-03T00:00:00+00:00' ), datetimeField )
		).toMatchObject( { start: '2026-12-03', time: null } );
		expect(
			rowDays(
				row( 1, '2026-12-03T00:00:00+00:00/2026-12-03T01:00:00+00:00' ),
				datetimeField
			)
		).toMatchObject( { time: '00:00', endTime: '01:00' } );
	} );

	it( 'ends a range that ends at midnight on the day before', () => {
		expect(
			rowDays(
				row( 1, '2026-12-03T22:00:00+00:00/2026-12-04T00:00:00+00:00' ),
				datetimeField
			)
		).toMatchObject( {
			start: '2026-12-03',
			end: '2026-12-03',
			time: '22:00',
		} );
	} );

	it( 'reads a day alone on a datetime property', () => {
		expect(
			rowDays( row( 1, '2026-12-03' ), datetimeField )
		).toMatchObject( {
			start: '2026-12-03',
			end: '2026-12-03',
			time: null,
		} );
	} );

	it( 'ends on a second property when there is one', () => {
		const dueField = {
			id: 'field-2',
			type: 'date',
			getValue: ( { item } ) => item.meta?.[ 'field-2' ],
		};
		const kickoff = {
			id: 7,
			meta: { 'field-1': '2026-12-03', 'field-2': '2026-12-09' },
		};
		expect( rowDays( kickoff, dateField, dueField ) ).toMatchObject( {
			start: '2026-12-03',
			end: '2026-12-09',
			time: null,
		} );
		// An end before the start, or none, is the start.
		expect(
			rowDays(
				{
					...kickoff,
					meta: { 'field-1': '2026-12-03', 'field-2': '' },
				},
				dateField,
				dueField
			).end
		).toBe( '2026-12-03' );
		expect(
			rowDays(
				{
					...kickoff,
					meta: { 'field-1': '2026-12-03', 'field-2': '2026-12-01' },
				},
				dateField,
				dueField
			).end
		).toBe( '2026-12-03' );
	} );

	it( 'says whether the date has an end', () => {
		expect( rowDays( row( 1, '2026-12-03' ), dateField ).hasEnd ).toBe(
			false
		);
		expect(
			rowDays( row( 1, '2026-12-03/2026-12-04' ), dateField ).hasEnd
		).toBe( true );
	} );

	it( 'skips rows without a date', () => {
		expect( rowDays( row( 1, '' ), dateField ) ).toBeNull();
		expect( rowDays( row( 1, undefined ), dateField ) ).toBeNull();
	} );
} );

describe( 'resolveDateField', () => {
	const created = {
		id: 'created_at',
		type: 'datetime',
		editable: false,
	};
	const due = { id: 'field-2', type: 'date' };
	const title = { id: 'title', type: 'text' };

	it( 'keeps the view’s date property', () => {
		expect(
			resolveDateField( [ title, created, due ], 'created_at' )
		).toBe( created );
	} );

	it( 'falls back to an editable date, then to Created', () => {
		expect( resolveDateField( [ created, due ], 'gone' ) ).toBe( due );
		expect( resolveDateField( [ title, created ] ) ).toBe( created );
		expect( resolveDateField( [ title ] ) ).toBeNull();
	} );
} );

describe( 'calendarEntries', () => {
	it( 'puts ranges first, longest first, and keeps the rest in order', () => {
		const rows = [
			row( 1, '2026-12-08' ),
			row( 2, '2026-12-07/2026-12-08' ),
			row( 3, '' ),
			row( 4, '2026-12-07/2026-12-10' ),
			row( 5, '2026-12-08' ),
		];
		const { entries, undated } = calendarEntries( rows, dateField );
		expect( entries.map( ( entry ) => entry.row.id ) ).toEqual( [
			4, 2, 1, 5,
		] );
		expect( undated.map( ( item ) => item.id ) ).toEqual( [ 3 ] );
	} );

	it( 'orders a day by time without a sort', () => {
		const rows = [
			row( 1, '2026-12-08T15:00:00' ),
			row( 2, '2026-12-08T09:00:00' ),
		];
		const { entries } = calendarEntries( rows, datetimeField, {
			byTime: true,
		} );
		expect( entries.map( ( entry ) => entry.row.id ) ).toEqual( [ 2, 1 ] );
	} );
} );

describe( 'layoutWeek', () => {
	const week = calendarWeeks( '2026-12-07', 'week', 1 )[ 0 ];

	function layout( values, options ) {
		const { entries } = calendarEntries(
			values.map( ( value, index ) => row( index + 1, value ) ),
			dateField
		);
		return layoutWeek( week, entries, options );
	}

	it( 'cuts a range at the edges of the week', () => {
		const { segments } = layout( [ '2026-12-03/2026-12-15' ] );
		expect( segments ).toEqual( [
			expect.objectContaining( {
				column: 0,
				span: 7,
				lane: 0,
				continuesBefore: true,
				continuesAfter: true,
			} ),
		] );
	} );

	it( 'splits a range that crosses into the next month by week', () => {
		const { entries } = calendarEntries(
			[ row( 1, '2026-12-30/2027-01-05' ) ],
			dateField
		);
		const weeks = calendarWeeks( '2026-12-01', 'month', 1 );
		const lastWeek = weeks[ weeks.length - 1 ];
		expect( lastWeek[ 0 ] ).toBe( '2026-12-28' );
		expect( layoutWeek( lastWeek, entries ).segments[ 0 ] ).toEqual(
			expect.objectContaining( {
				column: 2,
				span: 5,
				continuesBefore: false,
				continuesAfter: true,
			} )
		);
		const january = calendarWeeks( '2027-01-01', 'month', 1 );
		expect( layoutWeek( january[ 1 ], entries ).segments[ 0 ] ).toEqual(
			expect.objectContaining( {
				column: 0,
				span: 2,
				continuesBefore: true,
				continuesAfter: false,
			} )
		);
	} );

	it( 'stacks overlapping rows in lanes and reuses free ones', () => {
		const { segments, lanes } = layout( [
			'2026-12-07/2026-12-09',
			'2026-12-08/2026-12-10',
			'2026-12-11',
			'2026-12-07',
		] );
		expect(
			segments.map( ( { entry, lane } ) => [ entry.row.id, lane ] )
		).toEqual( [
			[ 1, 0 ],
			[ 2, 1 ],
			[ 3, 0 ],
			[ 4, 1 ],
		] );
		expect( lanes ).toBe( 2 );
	} );

	it( 'shows a "more" for the rows a full day can’t fit', () => {
		const { segments, more, lanes } = layout(
			[ '2026-12-08', '2026-12-08', '2026-12-08', '2026-12-08' ],
			{ maxLanes: 3 }
		);
		expect( segments.map( ( segment ) => segment.lane ) ).toEqual( [
			0, 1,
		] );
		expect( more[ 1 ] ).toEqual(
			expect.objectContaining( { hidden: 2, lane: 2 } )
		);
		expect( more[ 1 ].entries ).toHaveLength( 4 );
		expect( more[ 0 ].hidden ).toBe( 0 );
		expect( lanes ).toBe( 3 );
	} );

	it( 'keeps a day that fits whole', () => {
		const { segments, more } = layout(
			[ '2026-12-08', '2026-12-08', '2026-12-08' ],
			{ maxLanes: 3 }
		);
		expect( segments ).toHaveLength( 3 );
		expect( more[ 1 ].hidden ).toBe( 0 );
	} );

	it( 'keeps ranges on top of a full day', () => {
		const { segments, more } = layout(
			[
				'2026-12-08',
				'2026-12-08',
				'2026-12-07/2026-12-09',
				'2026-12-08',
			],
			{ maxLanes: 3 }
		);
		expect( segments[ 0 ].entry.row.id ).toBe( 3 );
		expect( more[ 1 ].hidden ).toBe( 2 );
		expect( more[ 0 ].hidden ).toBe( 0 );
	} );

	it( 'counts a hidden range in every day it covers', () => {
		const { segments, more } = layout(
			[
				'2026-12-07/2026-12-09',
				'2026-12-07/2026-12-09',
				'2026-12-09/2026-12-10',
			],
			{ maxLanes: 2 }
		);
		expect( segments.map( ( segment ) => segment.entry.row.id ) ).toEqual( [
			1,
		] );
		expect(
			more.slice( 0, 4 ).map( ( { hidden, lane } ) => [ hidden, lane ] )
		).toEqual( [
			[ 1, 1 ],
			[ 1, 1 ],
			[ 2, 1 ],
			[ 1, 1 ],
		] );
	} );

	it( 'keeps the "more" within the day’s lanes', () => {
		const entry = ( id, start, end = start ) => ( {
			row: { id },
			start,
			end,
		} );
		const { lanes, more } = layoutWeek(
			week,
			[
				entry( 1, '2026-12-08' ),
				entry( 2, '2026-12-08' ),
				entry( 3, '2026-12-08' ),
				entry( 4, '2026-12-07' ),
				entry( 5, '2026-12-07' ),
				// Lanes 0 to 2 are taken on the 8th, so this one goes on 3.
				entry( 6, '2026-12-07', '2026-12-08' ),
			],
			{ maxLanes: 3 }
		);
		expect( more[ 0 ] ).toEqual(
			expect.objectContaining( { hidden: 1, lane: 2 } )
		);
		expect( lanes ).toBe( 3 );
	} );
} );

describe( 'weekends', () => {
	const week = calendarWeeks( '2026-12-07', 'week', 1 )[ 0 ];

	it( 'shows Monday to Friday without them', () => {
		expect( shownDays( week, { weekends: false } ) ).toEqual( [
			'2026-12-07',
			'2026-12-08',
			'2026-12-09',
			'2026-12-10',
			'2026-12-11',
		] );
		expect( shownDays( week ) ).toHaveLength( 7 );
	} );

	it( 'keeps a range across hidden days and drops one only on them', () => {
		const { entries } = calendarEntries(
			[
				row( 1, '2026-12-10/2026-12-15' ),
				row( 2, '2026-12-12/2026-12-13' ),
			],
			dateField
		);
		const { segments } = layoutWeek(
			shownDays( week, { weekends: false } ),
			entries
		);
		expect( segments ).toEqual( [
			expect.objectContaining( {
				column: 3,
				span: 2,
				continuesBefore: false,
				continuesAfter: true,
			} ),
		] );
	} );
} );

describe( 'agendaDays', () => {
	it( 'lists the days of the month with documents, ranges on each day', () => {
		const { entries } = calendarEntries(
			[
				row( 1, '2026-12-04/2026-12-07' ),
				row( 2, '2026-12-20' ),
				row( 3, '2027-01-02' ),
			],
			dateField
		);
		expect(
			agendaDays( entries, '2026-12-10' ).map(
				( { day, entries: e } ) => [
					day,
					e.map( ( entry ) => entry.row.id ),
				]
			)
		).toEqual( [
			[ '2026-12-04', [ 1 ] ],
			[ '2026-12-05', [ 1 ] ],
			[ '2026-12-06', [ 1 ] ],
			[ '2026-12-07', [ 1 ] ],
			[ '2026-12-20', [ 2 ] ],
		] );
		expect(
			agendaDays( entries, '2026-12-10', { weekends: false } ).map(
				( { day } ) => day
			)
		).toEqual( [ '2026-12-04', '2026-12-07' ] );
	} );
} );

describe( 'layoutWeekWithDrop', () => {
	const week = Array.from( { length: 7 }, ( _, i ) => `2026-12-${ 14 + i }` );
	const dated = ( id, start, end = start ) => ( {
		row: { id },
		start,
		end,
	} );
	const places = ( { segments, more, lanes } ) => ( {
		segments: segments.map( ( { entry, column, span, lane } ) => [
			entry.row.id,
			column,
			span,
			lane,
		] ),
		more: more
			.map( ( day, column ) => [ column, day.hidden, day.lane ] )
			.filter( ( [ , hidden ] ) => hidden ),
		lanes,
	} );

	it( 'gives the drop its place in order, below a long range', () => {
		const drop = dated( 'drop', '2026-12-16' );
		const entries = [
			dated( 'range', '2026-12-14', '2026-12-18' ),
			dated( 'before', '2026-12-16' ),
			drop,
			dated( 'after', '2026-12-16' ),
		];
		expect(
			places(
				layoutWeekWithDrop( week, entries, drop.row, { maxLanes: 3 } )
			)
		).toEqual( {
			segments: [
				[ 'range', 0, 5, 0 ],
				[ 'before', 2, 1, 1 ],
				[ 'drop', 2, 1, 2 ],
				[ 'after', 2, 1, 3 ],
			],
			more: [],
			lanes: 4,
		} );
	} );

	it( 'makes room on a full day, right above its “more”', () => {
		const drop = dated( 'drop', '2026-12-15' );
		const entries = [
			...[ 1, 2, 3, 4, 5 ].map( ( id ) => dated( id, '2026-12-15' ) ),
			drop,
		];
		expect(
			places(
				layoutWeekWithDrop( week, entries, drop.row, { maxLanes: 3 } )
			)
		).toEqual( {
			segments: [
				[ 1, 1, 1, 0 ],
				[ 2, 1, 1, 1 ],
				[ 'drop', 1, 1, 2 ],
			],
			more: [ [ 1, 3, 3 ] ],
			lanes: 4,
		} );
	} );

	it( 'leaves the other weeks alone', () => {
		const drop = dated( 'drop', '2026-12-22' );
		const entries = [ dated( 1, '2026-12-15' ), drop ];
		expect(
			places( layoutWeekWithDrop( week, entries, drop.row ) ).segments
		).toEqual( [ [ 1, 1, 1, 0 ] ] );
	} );
} );
