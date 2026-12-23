jest.mock( '@wordpress/date', () => ( {
	getDate: ( value ) => new Date( value ),
	getSettings: () => ( {
		timezone: { string: 'UTC', offset: 0 },
		l10n: { locale: 'en_US' },
	} ),
} ) );

import {
	fullRevisionDate,
	revisionDay,
	revisionDayAndTime,
	revisionTime,
	shortRevisionDate,
} from '../../../src/utils/revisionDate';

describe( 'revision dates', () => {
	const now = new Date( '2026-12-12T22:00:00Z' );

	it( 'shows the day and time, leaving out the current year', () => {
		expect( shortRevisionDate( '2026-12-12T20:23:00Z', now ) ).toBe(
			'Dec 12, 8:23 PM'
		);
	} );

	it( 'keeps the year of an older version', () => {
		expect( shortRevisionDate( '2025-03-04T09:05:00Z', now ) ).toMatch(
			/^Mar 4, 2025/
		);
	} );

	it( 'has nothing to show without a date', () => {
		expect( shortRevisionDate( null, now ) ).toBe( '' );
		expect( fullRevisionDate( null ) ).toBe( '' );
	} );

	it( 'spells the full date out for a tooltip', () => {
		expect( fullRevisionDate( '2026-12-12T20:23:00Z' ) ).toMatch(
			/^December 12, 2026/
		);
	} );

	it( 'gives a version its time of day for its row', () => {
		expect( revisionTime( '2026-12-12T20:23:00Z' ) ).toBe( '8:23 PM' );
		expect( revisionTime( null ) ).toBe( '' );
	} );

	it( 'puts the day and the time together', () => {
		expect( revisionDayAndTime( '2025-03-04T09:05:00Z' ) ).toBe(
			'Mar 4, 2025, 9:05 AM'
		);
	} );

	it( 'names the day a version belongs to, today and yesterday by name', () => {
		expect( revisionDay( '2026-12-12T01:00:00Z', now ) ).toEqual( {
			key: '2026-12-12',
			label: 'Today',
		} );
		expect( revisionDay( '2026-12-11T23:00:00Z', now ).label ).toBe(
			'Yesterday'
		);
		expect( revisionDay( '2026-12-02T10:00:00Z', now ).label ).toBe(
			'Dec 2'
		);
		expect( revisionDay( '2025-03-04T10:00:00Z', now ).label ).toBe(
			'Mar 4, 2025'
		);
		expect( revisionDay( null, now ) ).toEqual( { key: '', label: '' } );
	} );
} );
