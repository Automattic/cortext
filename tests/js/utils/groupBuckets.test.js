import {
	groupBucketField,
	groupBucketFieldId,
	placeId,
	restoreGroupBucket,
	selectedDocuments,
	viewWithGroupBucket,
	withGroupBucketField,
} from '../../../src/utils/groupBuckets';
import { isDefaultVisibleField } from '../../../src/components/dataViewColumns';
import {
	adaptViewForDataViews,
	mergeDataViewsChange,
} from '../../../src/components/dataViewAdapter';

function field( type, extra = {} ) {
	return {
		id: 'field-1',
		type,
		cortextFieldType: type,
		label: 'Due',
		getValue: ( { item } ) => item.meta[ 'field-1' ],
		...extra,
	};
}

// The names of groups as the rows endpoint sends them.
function names( base, groupBy, groups ) {
	const grouped = groupBucketField( base, { field: base.id, ...groupBy } );
	return groups.map( ( group ) =>
		grouped.getValue( { item: { group: { field: base.id, ...group } } } )
	);
}

describe( 'groupBucketField', () => {
	it.each( [
		[ 'day', '2026-12-15', 'Dec 15, 2026' ],
		[ 'week', '2026-12-13', 'Week of Dec 13, 2026' ],
		[ 'month', '2026-12-01', 'December 2026' ],
		[ 'year', '2026-01-01', '2026' ],
		[ 'relative', 'next_7_days', 'Next 7 days' ],
		[ 'relative', '2026-09-01', 'September 2026' ],
	] )( 'names dates by %s', ( by, value, name ) => {
		expect(
			names( field( 'date' ), { granularity: by }, [
				{ by, value },
				{ by, value: null },
			] )
		).toEqual( [ name, 'Empty' ] );
	} );

	it( 'writes a range’s ends the way the property shows its numbers', () => {
		const range = { start: 2000, end: 2030, size: 10 };
		const groups = [
			{ by: 'range', value: [ null, 2000 ] },
			{ by: 'range', value: [ 2010, 2020 ] },
			{ by: 'range', value: [ 2030, null ] },
		];
		expect( names( field( 'number' ), { range }, groups ) ).toEqual( [
			'Under 2000',
			'2010 to 2020',
			'2030 and up',
		] );

		const withCommas = field( 'number', {
			getValueFormatted: ( { item, field: { getValue } } ) =>
				new Intl.NumberFormat( 'en', { useGrouping: true } ).format(
					getValue( { item } )
				),
		} );
		expect( names( withCommas, { range }, groups )[ 1 ] ).toBe(
			'2,010 to 2,020'
		);
	} );

	it( 'names options, Status groups and what only the server knows', () => {
		const elements = [ { value: 'a', label: 'Alpha' } ];
		expect(
			names( field( 'multiselect', { elements } ), {}, [
				{ by: 'option', value: 'a' },
				{ by: 'option', value: 'gone' },
			] )
		).toEqual( [ 'Alpha', 'gone' ] );
		expect(
			names(
				field( 'select', { cortextOptionGroups: [ {} ] } ),
				{ granularity: 'group' },
				[ { by: 'group', value: 'in_progress' } ]
			)
		).toEqual( [ 'In progress' ] );
		expect(
			names( field( 'relation' ), {}, [
				{ by: 'document', value: 7, label: 'Acme (2)' },
			] )
		).toEqual( [ 'Acme (2)' ] );
	} );

	it( 'keeps the server’s order of groups, whatever their names', () => {
		const grouped = groupBucketField( field( 'person' ), {
			field: 'field-1',
			direction: 'desc',
		} );
		const items = [ 'Zoe', 'Ada', null ].map( ( label, order ) => ( {
			group: {
				field: 'field-1',
				by: 'person',
				value: label,
				order,
				...( label ? { label } : {} ),
			},
		} ) );
		const shown = items.map( ( item ) => grouped.getValue( { item } ) );
		expect(
			[ ...shown ]
				.reverse()
				.sort( ( a, b ) => grouped.sort( a, b, 'desc' ) )
		).toEqual( [ 'Zoe', 'Ada', 'Empty' ] );
	} );

	it( 'doesn’t name groups after the rows of the view before', () => {
		const month = { granularity: 'month' };
		expect(
			names( field( 'date' ), month, [
				{ by: 'year', value: '2026-01-01' },
				{ field: 'field-2', by: 'month', value: '2026-01-01' },
			] )
		).toEqual( [ '…', '…' ] );
	} );

	it( 'groups by each value when the property no longer gathers', () => {
		const grouped = groupBucketField( field( 'select' ), {
			field: 'field-1',
			granularity: 'month',
		} );
		expect( grouped.id ).toBe( 'group-bucket:field-1' );
		expect( isDefaultVisibleField( grouped ) ).toBe( false );
		const shown = [ 'b', '', 'a' ].map( ( value ) =>
			grouped.getValue( { item: { meta: { 'field-1': value } } } )
		);
		expect( shown ).toEqual( [ 'b', 'Empty', 'a' ] );
		expect(
			[ ...shown ].sort( ( a, b ) => grouped.sort( a, b, 'desc' ) )
		).toEqual( [ 'b', 'a', 'Empty' ] );
	} );

	it( 'names checkboxes and leaves ungrouped views as they are', () => {
		const grouped = groupBucketField( field( 'boolean' ), {
			field: 'field-1',
		} );
		expect(
			[ true, false ].map( ( value ) =>
				grouped.getValue( { item: { meta: { 'field-1': value } } } )
			)
		).toEqual( [ 'Checked', 'Unchecked' ] );
		const fields = [ field( 'date' ) ];
		expect( withGroupBucketField( fields, null ) ).toBe( fields );
		expect( withGroupBucketField( fields, { field: 'gone' } ) ).toBe(
			fields
		);
	} );
} );

describe( 'a document in several groups', () => {
	it( 'has an id for each place', () => {
		expect( placeId( { id: 5 } ) ).toBe( '5' );
		expect( placeId( { id: 5, group: { repeat: 1 } } ) ).toBe( '5:1' );
	} );

	it( 'is selected and cleared from any of them', () => {
		expect( selectedDocuments( [ '4', '5:1' ], [ '4' ] ) ).toEqual( [
			'4',
			'5',
		] );
		expect(
			selectedDocuments( [ '4', '5' ], [ '4', '5', '5:1' ] )
		).toEqual( [ '4' ] );
		expect( selectedDocuments( [ '4' ], [ '4', '5', '5:1' ] ) ).toEqual( [
			'4',
		] );
	} );
} );

describe( 'grouped views', () => {
	const groupBy = {
		field: 'field-1',
		direction: 'desc',
		granularity: 'month',
	};

	it( 'point DataViews at the group field and keep how it gathers when saved', () => {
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

	it( 'let another grouping replace it', () => {
		expect(
			restoreGroupBucket( groupBy, {
				field: 'field-3',
				direction: 'asc',
			} )
		).toEqual( { field: 'field-3', direction: 'asc' } );
	} );
} );
