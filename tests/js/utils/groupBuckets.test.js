import { getSettings, setSettings } from '@wordpress/date';

import {
	groupBucketField,
	groupBucketFieldId,
	restoreGroupBucket,
	viewWithGroupBucket,
	withGroupBucketField,
} from '../../../src/utils/groupBuckets';
import { isDefaultVisibleField } from '../../../src/components/dataViewColumns';
import {
	adaptViewForDataViews,
	mergeDataViewsChange,
} from '../../../src/components/dataViewAdapter';

const settings = getSettings();

afterEach( () => setSettings( settings ) );

function field( id, type ) {
	return {
		id,
		type,
		label: 'Due',
		recordId: 1,
		editable: true,
		getValue: ( { item } ) => item.meta[ id ],
	};
}

function labels( bucket, values ) {
	return values.map( ( value ) =>
		bucket.getValue( {
			item: { meta: { [ bucket.id.slice( 13 ) ]: value } },
		} )
	);
}

// Groups in the order the field's sort puts them.
function sortedLabels( bucket, values, direction = 'asc' ) {
	return [ ...new Set( labels( bucket, values ) ) ].sort( ( a, b ) =>
		bucket.sort( a, b, direction )
	);
}

describe( 'groupBucketField', () => {
	it( 'groups dates by month and year, in calendar order', () => {
		const due = field( 'field-1', 'date' );
		const months = groupBucketField( due, {
			field: 'field-1',
			granularity: 'month',
		} );
		expect(
			sortedLabels( months, [
				'2026-12-24',
				'2026-02-01/2026-02-03',
				'2026-12-01',
				'',
			] )
		).toEqual( [ 'February 2026', 'December 2026', '' ] );
		expect(
			sortedLabels( months, [ '2026-12-24', '2026-02-01', '' ], 'desc' )
		).toEqual( [ 'December 2026', 'February 2026', '' ] );

		const years = groupBucketField( due, {
			field: 'field-1',
			granularity: 'year',
		} );
		expect( labels( years, [ '2025-12-31', '2026-01-01' ] ) ).toEqual( [
			'2025',
			'2026',
		] );
	} );

	it( 'starts weeks on the site’s first day of the week', () => {
		const due = field( 'field-1', 'date' );
		const weeks = groupBucketField( due, {
			field: 'field-1',
			granularity: 'week',
		} );
		// 2026-12-15 is a Tuesday.
		expect( labels( weeks, [ '2026-12-15' ] ) ).toEqual( [
			'Week of Dec 13, 2026',
		] );

		setSettings( {
			...settings,
			l10n: { ...settings.l10n, startOfWeek: 1 },
		} );
		const mondayWeeks = groupBucketField( due, {
			field: 'field-1',
			granularity: 'week',
		} );
		expect( labels( mondayWeeks, [ '2026-12-15', '2026-12-13' ] ) ).toEqual(
			[ 'Week of Dec 14, 2026', 'Week of Dec 7, 2026' ]
		);
	} );

	it( 'puts a date and time in the month of the site’s clock', () => {
		setSettings( {
			...settings,
			timezone: { offset: -5, string: 'America/New_York' },
		} );
		const due = field( 'field-1', 'datetime' );
		const months = groupBucketField( due, {
			field: 'field-1',
			granularity: 'month',
		} );
		// Two in the morning UTC on New Year's Day is still December in
		// New York.
		expect( labels( months, [ '2027-01-01T02:00:00Z' ] ) ).toEqual( [
			'December 2026',
		] );
	} );

	it( 'writes a range’s ends the way the property shows its numbers', () => {
		const range = { start: 2000, end: 2030, size: 10 };
		const year = groupBucketField( field( 'field-2', 'number' ), {
			field: 'field-2',
			range,
		} );
		expect( labels( year, [ 2014 ] ) ).toEqual( [ '2010 to 2020' ] );

		const withCommas = groupBucketField(
			{
				...field( 'field-2', 'number' ),
				getValueFormatted: ( { item, field: { getValue } } ) =>
					new Intl.NumberFormat( 'en', { useGrouping: true } ).format(
						getValue( { item } )
					),
			},
			{ field: 'field-2', range }
		);
		expect( labels( withCommas, [ 2014 ] ) ).toEqual( [
			'2,010 to 2,020',
		] );
	} );

	it( 'groups numbers by range, with the ones outside at either end', () => {
		const pages = field( 'field-2', 'number' );
		const ranges = groupBucketField( pages, {
			field: 'field-2',
			range: { start: 0, end: 1000, size: 250 },
		} );
		expect(
			sortedLabels( ranges, [ 304, 1200, -5, 250, 249.5, null, 999 ] )
		).toEqual( [
			'Under 0',
			'0 to 250',
			'250 to 500',
			'750 to 1000',
			'1000 and up',
			'',
		] );
	} );

	it( 'puts a date and time in its day, ranges by their start', () => {
		const due = field( 'field-1', 'datetime' );
		const days = groupBucketField( due, {
			field: 'field-1',
			granularity: 'day',
		} );
		expect(
			labels( days, [
				'2026-12-15T09:00:00Z',
				'2026-12-15T17:30:00Z',
				'2026-12-15T09:00:00Z/2026-12-17T09:00:00Z',
			] )
		).toEqual( [ 'Dec 15, 2026', 'Dec 15, 2026', 'Dec 15, 2026' ] );
	} );

	it( 'groups by each value when the field no longer fits its bucket', () => {
		const notes = field( 'field-1', 'text' );
		const bucket = groupBucketField( notes, {
			field: 'field-1',
			granularity: 'month',
		} );
		expect( bucket.id ).toBe( 'group-bucket:field-1' );
		expect( isDefaultVisibleField( bucket ) ).toBe( false );
		expect( labels( bucket, [ 'Draft' ] ) ).toEqual( [ 'Draft' ] );
		expect(
			withGroupBucketField( [ field( 'field-1', 'date' ) ], {
				field: 'field-1',
			} )
		).toHaveLength( 1 );
	} );
} );

describe( 'bucketed views', () => {
	const groupBy = {
		field: 'field-1',
		direction: 'desc',
		granularity: 'month',
	};

	it( 'point DataViews at the bucket field and keep the bucket when saved', () => {
		expect( groupBucketFieldId( groupBy ) ).toBe( 'group-bucket:field-1' );
		expect( viewWithGroupBucket( { groupBy } ).groupBy ).toEqual( {
			field: 'group-bucket:field-1',
			direction: 'desc',
		} );

		const shown = adaptViewForDataViews( { type: 'table', groupBy } );
		expect( shown.groupBy.field ).toBe( 'group-bucket:field-1' );

		const saved = mergeDataViewsChange(
			{ type: 'table', groupBy },
			{ ...shown, groupBy: { ...shown.groupBy, direction: 'asc' } }
		);
		expect( saved.groupBy ).toEqual( { ...groupBy, direction: 'asc' } );
	} );

	it( 'keep the same saved grouping when nothing about it changed', () => {
		expect(
			restoreGroupBucket( groupBy, {
				field: 'group-bucket:field-1',
				direction: 'desc',
			} )
		).toBe( groupBy );
	} );

	it( 'let another grouping replace the bucket', () => {
		expect(
			restoreGroupBucket( groupBy, {
				field: 'field-3',
				direction: 'asc',
			} )
		).toEqual( { field: 'field-3', direction: 'asc' } );
	} );
} );
