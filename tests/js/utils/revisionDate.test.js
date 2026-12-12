jest.mock( '@wordpress/date', () => ( {
	getDate: ( value ) => new Date( value ),
	getSettings: () => ( {
		timezone: { string: 'UTC', offset: 0 },
		l10n: { locale: 'en_US' },
	} ),
} ) );

import {
	fullRevisionDate,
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
} );
