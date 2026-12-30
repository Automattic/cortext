import { valueMatchesFilters } from '../../../src/components/groupedFilters';
import { addDays, siteToday } from '../../../src/utils/siteDay';

describe( 'valueMatchesFilters', () => {
	const status = {
		id: 'field-1',
		getValue: ( { item } ) => item.meta[ 'field-1' ],
	};
	const tags = {
		id: 'field-2',
		getValue: ( { item } ) => item.meta[ 'field-2' ],
	};

	it( 'checks a value against the filters on its field', () => {
		const filters = [
			{ field: 'field-1', operator: 'isAny', value: [ 'Todo', 'Doing' ] },
		];

		expect( valueMatchesFilters( status, 'Todo', filters ) ).toBe( true );
		expect( valueMatchesFilters( status, 'Done', filters ) ).toBe( false );
	} );

	it( 'leaves out filters on other fields', () => {
		expect(
			valueMatchesFilters( status, 'Done', [
				{ field: 'field-9', operator: 'isAny', value: [ 'x' ] },
			] )
		).toBe( true );
	} );

	it( 'follows filter groups', () => {
		const filters = [
			{
				relation: 'OR',
				filters: [
					{ field: 'field-1', operator: 'isAny', value: [ 'Todo' ] },
					{ field: 'field-1', operator: 'isAny', value: [ 'Done' ] },
				],
			},
		];

		expect( valueMatchesFilters( status, 'Done', filters ) ).toBe( true );
		expect( valueMatchesFilters( status, 'Doing', filters ) ).toBe( false );
	} );

	it( 'reads a Status filter by group', () => {
		const grouped = {
			...status,
			cortextElements: [
				{ value: 'Todo', group: 'todo' },
				{ value: 'Done', group: 'done' },
			],
		};
		const filters = [
			{ field: 'field-1', operator: 'isAny', value: [ 'group:todo' ] },
		];

		expect( valueMatchesFilters( grouped, 'Todo', filters ) ).toBe( true );
		expect( valueMatchesFilters( grouped, 'Done', filters ) ).toBe( false );
	} );

	it( 'reads a multi-select value as a list', () => {
		const filters = [
			{ field: 'field-2', operator: 'isNone', value: [ 'ui' ] },
		];

		expect( valueMatchesFilters( tags, [ 'api' ], filters ) ).toBe( true );
		expect( valueMatchesFilters( tags, [ 'ui' ], filters ) ).toBe( false );
	} );

	it( 'reads the days a date covers, and dates that move with today', () => {
		const due = {
			id: 'field-3',
			type: 'date',
			getValue: ( { item } ) => item.meta[ 'field-3' ],
		};
		const passes = ( value, operator, asked ) =>
			valueMatchesFilters( due, value, [
				{ field: 'field-3', operator, value: asked },
			] );

		expect( passes( '2026-03-05/2026-03-09', 'on', '2026-03-07' ) ).toBe(
			true
		);
		expect(
			passes( '2026-03-05', 'between', [ '2026-03-06', '2026-03-08' ] )
		).toBe( false );
		expect( passes( siteToday(), 'on', 'relative:today' ) ).toBe( true );
		expect(
			passes( addDays( siteToday(), -1 ), 'on', 'relative:today' )
		).toBe( false );
		expect(
			passes( addDays( siteToday(), 1 ), 'after', 'relative:today' )
		).toBe( true );
	} );

	it( 'takes a single choice saved without its list', () => {
		expect(
			valueMatchesFilters( status, 'Done', [
				{ field: 'field-1', operator: 'isAny', value: 'Todo' },
			] )
		).toBe( false );
	} );
} );
