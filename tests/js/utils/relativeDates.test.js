import { getSettings, setSettings } from '@wordpress/date';

import {
	hasRelativeDates,
	relativeDate,
	relativeDateParts,
	relativeDays,
} from '../../../src/utils/relativeDates';

// A Wednesday. The server's test has the same table.
const TODAY = '2026-01-28';

describe( 'relativeDays', () => {
	it.each( [
		[ 'today', '2026-01-28', '2026-01-28' ],
		[ 'yesterday', '2026-01-27', '2026-01-27' ],
		[ 'tomorrow', '2026-01-29', '2026-01-29' ],
		[ 'this_month', '2026-01-01', '2026-01-31' ],
		[ 'this_year', '2026-01-01', '2026-12-31' ],
		[ 'past_7_days', '2026-01-21', '2026-01-28' ],
		[ 'next_2_weeks', '2026-01-28', '2026-02-11' ],
		[ 'next_1_months', '2026-01-28', '2026-02-28' ],
		[ 'past_1_years', '2025-01-28', '2026-01-28' ],
		[ '3_days_ago', '2026-01-25', '2026-01-25' ],
		[ '1_months_from_now', '2026-02-28', '2026-02-28' ],
	] )( 'reads %s', ( name, first, last ) => {
		expect( relativeDays( `relative:${ name }`, TODAY ) ).toEqual( [
			first,
			last,
		] );
	} );

	it( 'stops at the end of a shorter month', () => {
		expect(
			relativeDays( 'relative:1_months_from_now', '2026-01-31' )
		).toEqual( [ '2026-02-28', '2026-02-28' ] );
		expect( relativeDays( 'relative:1_years_ago', '2024-02-29' ) ).toEqual(
			[ '2023-02-28', '2023-02-28' ]
		);
	} );

	it( 'starts the week on the day the site says', () => {
		const settings = getSettings();
		const withStart = ( startOfWeek ) =>
			setSettings( {
				...settings,
				l10n: { ...settings.l10n, startOfWeek },
			} );

		withStart( 1 );
		expect( relativeDays( 'relative:this_week', TODAY ) ).toEqual( [
			'2026-01-26',
			'2026-02-01',
		] );
		withStart( 0 );
		expect( relativeDays( 'relative:this_week', TODAY ) ).toEqual( [
			'2026-01-25',
			'2026-01-31',
		] );
		setSettings( settings );
	} );

	it( 'is null for text it does not know', () => {
		expect( relativeDays( 'relative:someday', TODAY ) ).toBeNull();
	} );
} );

it.each( [ 'today', 'past_7_days', '2_weeks_ago', '1_months_from_now' ] )(
	'takes %s apart and back',
	( name ) => {
		const value = `relative:${ name }`;
		expect( relativeDate( relativeDateParts( value ) ) ).toBe( value );
	}
);

it( 'finds relative dates inside groups', () => {
	const due = { field: 'field-1', operator: 'on', value: 'relative:today' };
	expect( hasRelativeDates( [ { relation: 'OR', filters: [ due ] } ] ) ).toBe(
		true
	);
	expect( hasRelativeDates( [ { ...due, value: '2026-01-28' } ] ) ).toBe(
		false
	);
	expect( hasRelativeDates( undefined ) ).toBe( false );
} );
