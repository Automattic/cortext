import {
	dayEvents,
	isTimed,
	layoutDayEvents,
	minutesOf,
	snap,
	timeOf,
} from '../../../../src/components/calendar/hours';

const entry = ( id, time, endTime = null, start = '2026-12-08' ) => ( {
	row: { id },
	start,
	end: start,
	time,
	endTime,
} );

describe( 'hours', () => {
	it( 'converts between times and minutes', () => {
		expect( minutesOf( '09:30' ) ).toBe( 570 );
		expect( timeOf( 570 ) ).toBe( '09:30' );
		expect( timeOf( -10 ) ).toBe( '00:00' );
		expect( timeOf( 2000 ) ).toBe( '23:59' );
		expect( snap( 52 ) ).toBe( 45 );
		expect( snap( 53 ) ).toBe( 60 );
	} );

	it( 'puts only rows with a time within one day on the hours', () => {
		expect( isTimed( entry( 1, '09:00' ) ) ).toBe( true );
		expect( isTimed( entry( 1, null ) ) ).toBe( false );
		expect( isTimed( { ...entry( 1, '09:00' ), end: '2026-12-09' } ) ).toBe(
			false
		);
	} );

	it( 'gives a row without an end an hour', () => {
		expect( dayEvents( [ entry( 1, '09:00' ) ], '2026-12-08' ) ).toEqual( [
			expect.objectContaining( { start: 540, end: 600 } ),
		] );
		expect(
			dayEvents( [ entry( 1, '09:00', '09:30' ) ], '2026-12-09' )
		).toEqual( [] );
	} );

	it( 'puts overlapping rows side by side', () => {
		const placed = layoutDayEvents(
			dayEvents(
				[
					entry( 1, '09:00', '11:00' ),
					entry( 2, '10:00', '10:30' ),
					entry( 3, '10:30', '12:00' ),
					entry( 4, '13:00', '14:00' ),
				],
				'2026-12-08'
			)
		);
		expect(
			placed.map( ( { entry: e, column, columns } ) => [
				e.row.id,
				column,
				columns,
			] )
		).toEqual( [
			[ 1, 0, 2 ],
			[ 2, 1, 2 ],
			[ 3, 1, 2 ],
			[ 4, 0, 1 ],
		] );
	} );
} );
