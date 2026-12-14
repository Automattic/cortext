import { getSettings, setSettings } from '@wordpress/date';

import {
	canMoveOnCalendar,
	dateValueForDay,
	shiftDateEdge,
	shiftDatePair,
	shiftDateTime,
	shiftDateValue,
	timeRangeValue,
} from '../../../../src/components/dateLayouts/dateMoves';
import { grabbedDay } from '../../../../src/components/calendar/CalendarLayout';
import { nextDayRect } from '../../../../src/components/calendar/calendarKeyboard';

const defaultSettings = getSettings();

function setTimezone( timezone ) {
	setSettings( {
		...defaultSettings,
		timezone: { ...defaultSettings.timezone, ...timezone },
	} );
}

describe( 'shiftDateValue', () => {
	afterEach( () => setSettings( defaultSettings ) );

	it( 'moves a date across months and years', () => {
		expect( shiftDateValue( '2026-12-30', 'date', 3 ) ).toBe(
			'2027-01-02'
		);
		expect( shiftDateValue( '2026-03-01', 'date', -1 ) ).toBe(
			'2026-02-28'
		);
	} );

	it( 'moves a range whole and keeps its length', () => {
		expect( shiftDateValue( '2026-12-28/2027-01-03', 'date', 7 ) ).toBe(
			'2027-01-04/2027-01-10'
		);
	} );

	it( 'keeps a datetime’s time on the site’s clock', () => {
		setTimezone( { string: 'Europe/Madrid', offset: 1 } );
		// 23:30 in Madrid on December 3 is 22:30 UTC.
		expect(
			shiftDateValue( '2026-12-03T22:30:00+00:00', 'datetime', 1 )
		).toBe( '2026-12-04T23:30:00' );
	} );

	it( 'keeps the clock time across a change to summer time', () => {
		setTimezone( { string: 'Europe/Madrid', offset: 1 } );
		// 10:00 in Madrid the day before clocks go forward on March 29.
		expect(
			shiftDateValue(
				'2026-03-28T09:00:00+00:00/2026-03-28T10:00:00+00:00',
				'datetime',
				2
			)
		).toBe( '2026-03-30T10:00:00/2026-03-30T11:00:00' );
	} );

	it( 'leaves an empty value alone', () => {
		expect( shiftDateValue( '', 'date', 1 ) ).toBe( '' );
		expect( shiftDateValue( null, 'date', 1 ) ).toBeNull();
	} );
} );

describe( 'shiftDateEdge', () => {
	afterEach( () => setSettings( defaultSettings ) );

	it( 'moves the start or the end of a range', () => {
		expect(
			shiftDateEdge( '2026-12-08/2026-12-12', 'date', 'start', -2 )
		).toBe( '2026-12-06/2026-12-12' );
		expect(
			shiftDateEdge( '2026-12-08/2026-12-12', 'date', 'end', 3 )
		).toBe( '2026-12-08/2026-12-15' );
	} );

	it( 'turns a single date into a range', () => {
		expect( shiftDateEdge( '2026-12-08', 'date', 'end', 2 ) ).toBe(
			'2026-12-08/2026-12-10'
		);
	} );

	it( 'never moves one end past the other', () => {
		expect(
			shiftDateEdge( '2026-12-08/2026-12-10', 'date', 'start', 5 )
		).toBe( '2026-12-10' );
		expect(
			shiftDateEdge( '2026-12-08/2026-12-10', 'date', 'end', -9 )
		).toBe( '2026-12-08' );
	} );

	it( 'keeps each end’s time on the site’s clock', () => {
		setTimezone( { string: 'Europe/Madrid', offset: 1 } );
		expect(
			shiftDateEdge(
				'2026-12-08T08:00:00+00:00/2026-12-09T16:00:00+00:00',
				'datetime',
				'end',
				1
			)
		).toBe( '2026-12-08T09:00:00/2026-12-10T17:00:00' );
	} );
} );

describe( 'shiftDatePair', () => {
	const types = { startType: 'date', endType: 'date' };
	const pair = { start: '2026-12-08', end: '2026-12-12' };
	const entry = { start: '2026-12-08', end: '2026-12-12' };

	it( 'moves both dates', () => {
		expect( shiftDatePair( pair, types, entry, 'move', 3 ) ).toEqual( {
			start: '2026-12-11',
			end: '2026-12-15',
		} );
	} );

	it( 'moves one end, never past the other', () => {
		expect( shiftDatePair( pair, types, entry, 'start', 9 ) ).toEqual( {
			start: '2026-12-12',
			end: '2026-12-12',
		} );
		expect( shiftDatePair( pair, types, entry, 'end', -9 ) ).toEqual( {
			start: '2026-12-08',
			end: '2026-12-08',
		} );
	} );

	it( 'gives an empty end a date when it moves', () => {
		expect(
			shiftDatePair(
				{ start: '2026-12-08', end: null },
				types,
				{ start: '2026-12-08', end: '2026-12-08' },
				'end',
				2
			)
		).toEqual( { start: '2026-12-08', end: '2026-12-10' } );
		expect(
			shiftDatePair(
				{ start: '2026-12-08', end: null },
				types,
				{ start: '2026-12-08', end: '2026-12-08' },
				'start',
				-2
			)
		).toEqual( { start: '2026-12-06', end: '2026-12-08' } );
	} );
} );

describe( 'shiftDateTime', () => {
	afterEach( () => setSettings( defaultSettings ) );

	it( 'moves a datetime range by days and minutes on the site’s clock', () => {
		setTimezone( { string: 'Europe/Madrid', offset: 1 } );
		expect(
			shiftDateTime(
				'2026-12-08T09:00:00+00:00/2026-12-08T10:00:00+00:00',
				'move',
				1,
				-45
			)
		).toBe( '2026-12-09T09:15:00/2026-12-09T10:15:00' );
	} );

	it( 'keeps a row within its day on the hours', () => {
		expect(
			shiftDateTime(
				'2026-12-08T22:00:00/2026-12-08T23:30:00',
				'move',
				0,
				120
			)
		).toBe( '2026-12-08T22:30:00/2026-12-09T00:00:00' );
		expect(
			shiftDateTime(
				'2026-12-08T22:00:00/2026-12-08T23:30:00',
				'end',
				0,
				120
			)
		).toBe( '2026-12-08T22:00:00/2026-12-09T00:00:00' );
	} );

	it( 'carries minutes past midnight into the next day', () => {
		expect( shiftDateTime( '2026-12-08T23:30:00', 'move', 0, 60 ) ).toBe(
			'2026-12-09T00:30:00'
		);
	} );

	it( 'moves the end, never before the start, and gives one an end', () => {
		expect(
			shiftDateTime(
				'2026-12-08T09:00:00/2026-12-08T10:00:00',
				'end',
				0,
				30
			)
		).toBe( '2026-12-08T09:00:00/2026-12-08T10:30:00' );
		expect(
			shiftDateTime(
				'2026-12-08T09:00:00/2026-12-08T10:00:00',
				'end',
				0,
				-120
			)
		).toBe( '2026-12-08T09:00:00/2026-12-08T09:15:00' );
		expect( shiftDateTime( '2026-12-08T09:00:00', 'end', 0, 15 ) ).toBe(
			'2026-12-08T09:00:00/2026-12-08T10:15:00'
		);
	} );

	it( 'writes a range of times on a day', () => {
		expect( timeRangeValue( '2026-12-08', '10:00', '11:30' ) ).toBe(
			'2026-12-08T10:00:00/2026-12-08T11:30:00'
		);
	} );
} );

describe( 'dateValueForDay', () => {
	it( 'gives a date its day and a datetime its midnight', () => {
		expect( dateValueForDay( '2026-12-16', 'date' ) ).toBe( '2026-12-16' );
		expect( dateValueForDay( '2026-12-16', 'datetime' ) ).toBe(
			'2026-12-16T00:00:00'
		);
	} );
} );

describe( 'canMoveOnCalendar', () => {
	it( 'moves rows only by a date people edit', () => {
		expect( canMoveOnCalendar( { id: 'field-1', type: 'date' } ) ).toBe(
			true
		);
		expect(
			canMoveOnCalendar( {
				id: 'created_at',
				type: 'datetime',
				editable: false,
			} )
		).toBe( false );
		expect( canMoveOnCalendar( null ) ).toBe( false );
	} );
} );

describe( 'grabbedDay', () => {
	const week = [
		'2026-12-07',
		'2026-12-08',
		'2026-12-09',
		'2026-12-10',
		'2026-12-11',
		'2026-12-12',
		'2026-12-13',
	];
	const entry = { row: { id: 1 }, start: '2026-12-08', end: '2026-12-11' };
	const segment = { column: 1, span: 4 };
	const rect = { left: 100, width: 400 };

	it( 'reads the day under the pointer on a range', () => {
		expect( grabbedDay( { entry, segment, week }, 110, rect ) ).toBe(
			'2026-12-08'
		);
		expect( grabbedDay( { entry, segment, week }, 350, rect ) ).toBe(
			'2026-12-10'
		);
		expect( grabbedDay( { entry, segment, week }, 499, rect ) ).toBe(
			'2026-12-11'
		);
	} );

	it( 'skips a hidden weekend inside a range', () => {
		// A week from Wednesday without its weekend.
		const shown = [
			'2026-12-09',
			'2026-12-10',
			'2026-12-11',
			'2026-12-14',
			'2026-12-15',
		];
		expect(
			grabbedDay(
				{
					entry: { ...entry, start: '2026-12-10', end: '2026-12-14' },
					segment: { column: 1, span: 3 },
					week: shown,
				},
				490,
				rect
			)
		).toBe( '2026-12-14' );
	} );

	it( 'falls back to the first day shown without a pointer', () => {
		expect( grabbedDay( { entry, segment, week } ) ).toBe( '2026-12-08' );
	} );

	it( 'takes the day of the list a card was in', () => {
		expect( grabbedDay( { entry, day: '2026-12-10' } ) ).toBe(
			'2026-12-10'
		);
	} );

	it( 'has no day for a row without a date', () => {
		expect( grabbedDay( { entry: { row: { id: 2 } } } ) ).toBeNull();
	} );
} );

describe( 'nextDayRect', () => {
	// Two weeks of three days, 100 wide and 100 tall.
	const rects = [ 0, 1 ].flatMap( ( row ) =>
		[ 0, 1, 2 ].map( ( column ) => ( {
			id: `${ row }-${ column }`,
			left: column * 100,
			top: row * 100,
			width: 100,
			height: 100,
		} ) )
	);
	const from = { x: 150, y: 50 };

	it( 'goes to the day beside', () => {
		expect( nextDayRect( from, rects, { axis: 'x', sign: 1 } ).id ).toBe(
			'0-2'
		);
		expect( nextDayRect( from, rects, { axis: 'x', sign: -1 } ).id ).toBe(
			'0-0'
		);
	} );

	it( 'goes to the same weekday a week away', () => {
		expect( nextDayRect( from, rects, { axis: 'y', sign: 1 } ).id ).toBe(
			'1-1'
		);
		expect(
			nextDayRect( from, rects, { axis: 'y', sign: -1 } )
		).toBeUndefined();
	} );
} );
