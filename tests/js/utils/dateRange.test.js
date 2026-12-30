import {
	dateRangeEnd,
	dateRangeStart,
	joinDateRange,
	parseDateRange,
	sortByDateRangeStart,
} from '../../../src/utils/dateRange';

describe( 'dateRange', () => {
	it( 'splits ranges and leaves single dates alone', () => {
		expect( parseDateRange( '2026-03-01/2026-06-30' ) ).toEqual( {
			start: '2026-03-01',
			end: '2026-06-30',
		} );
		expect( parseDateRange( '2026-03-01' ) ).toEqual( {
			start: '2026-03-01',
			end: null,
		} );
		expect( parseDateRange( '03/01/2026' ) ).toEqual( {
			start: '03/01/2026',
			end: null,
		} );
		expect( parseDateRange( '' ) ).toBeNull();
		expect( parseDateRange( null ) ).toBeNull();
	} );

	it( 'finds no date in text that names no day', () => {
		for ( const text of [
			'0.00',
			'-3',
			'1.5',
			'10:30',
			'2026',
			'room 12',
			'Maybe 3',
			'8/10',
			'Dec 5',
			'Dec 15',
		] ) {
			expect( parseDateRange( text ) ).toBeNull();
		}
	} );

	it( 'reads dates written in other ways', () => {
		for ( const text of [
			'5 December 2026',
			'December 5, 2026',
			'5 Dec 26',
			'12/05/2026',
			'12/5/26',
			'2026-12',
		] ) {
			expect( parseDateRange( text ) ).toEqual( {
				start: text,
				end: null,
			} );
		}
		expect( parseDateRange( '5th December 2026' ) ).toEqual( {
			start: '5 December 2026',
			end: null,
		} );
	} );

	it( 'joins an end only when it differs from the start', () => {
		expect( joinDateRange( '2026-03-01', '2026-06-30' ) ).toBe(
			'2026-03-01/2026-06-30'
		);
		expect( joinDateRange( '2026-03-01', '2026-03-01' ) ).toBe(
			'2026-03-01'
		);
		expect( joinDateRange( '2026-03-01', '' ) ).toBe( '2026-03-01' );
		expect( joinDateRange( '', '2026-03-05' ) ).toBe( '2026-03-05' );
	} );

	it( 'reads the edges, with a single date as both', () => {
		expect( dateRangeStart( '2026-03-01/2026-06-30' ) ).toBe(
			'2026-03-01'
		);
		expect( dateRangeEnd( '2026-03-01/2026-06-30' ) ).toBe( '2026-06-30' );
		expect( dateRangeEnd( '2026-03-01' ) ).toBe( '2026-03-01' );
	} );

	it( 'sorts ranges by their start', () => {
		const values = [ '2026-03-05', '2026-03-01/2026-12-31', '2026-03-03' ];
		expect(
			[ ...values ].sort( ( a, b ) =>
				sortByDateRangeStart( a, b, 'asc' )
			)
		).toEqual( [ '2026-03-01/2026-12-31', '2026-03-03', '2026-03-05' ] );
	} );
} );
