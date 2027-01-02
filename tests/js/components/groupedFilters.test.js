import {
	filterSortAndPaginateWithGroups,
	valueMatchesFilters,
} from '../../../src/components/groupedFilters';
import { sortByDateRangeStart } from '../../../src/utils/dateRange';
import { addDays, siteToday } from '../../../src/utils/siteDay';

const fields = [
	{
		id: 'title',
		type: 'text',
		label: 'Title',
		enableGlobalSearch: true,
		getValue: ( { item } ) => item.title,
	},
	{
		id: 'notes',
		type: 'text',
		label: 'Notes',
		enableGlobalSearch: true,
		getValue: ( { item } ) => item.notes,
	},
	{
		id: 'links',
		type: 'array',
		label: 'Links',
		getValue: ( { item } ) => item.links,
	},
	{
		id: 'score',
		type: 'integer',
		label: 'Score',
		getValue: ( { item } ) => item.score,
	},
];

describe( 'several sorts', () => {
	it( 'orders what the first sort leaves tied by the next ones', () => {
		const rows = [
			{ id: 1, title: 'B', notes: 'x', score: 1 },
			{ id: 2, title: 'A', notes: 'x', score: 1 },
			{ id: 3, title: 'C', notes: 'x', score: 2 },
			{ id: 4, title: 'A', notes: 'w', score: 1 },
		];
		expect(
			filterSortAndPaginateWithGroups(
				rows,
				{
					sort: {
						field: 'score',
						direction: 'desc',
						then: [
							{ field: 'title', direction: 'asc' },
							{ field: 'notes', direction: 'asc' },
						],
					},
				},
				fields
			).data.map( ( row ) => row.id )
		).toEqual( [ 3, 4, 2, 1 ] );
	} );
} );

describe( 'date range filters', () => {
	const dateFields = [
		{
			id: 'when',
			type: 'date',
			label: 'When',
			getValue: ( { item } ) => item.when,
		},
		{
			id: 'title',
			type: 'text',
			label: 'Title',
			getValue: ( { item } ) => item.title,
		},
	];
	const rows = [
		{ id: 1, title: 'Spans the week', when: '2026-05-11/2026-05-31' },
		{ id: 2, title: 'Inside', when: '2026-05-20' },
		{ id: 3, title: 'Earlier', when: '2026-05-01/2026-05-17' },
		{ id: 4, title: 'Later', when: '2026-05-25' },
		{ id: 5, title: 'Empty', when: '' },
	];
	const ids = ( view ) =>
		filterSortAndPaginateWithGroups( rows, view, dateFields ).data.map(
			( row ) => row.id
		);

	it( 'matches ranges that overlap a between filter', () => {
		expect(
			ids( {
				filters: [
					{
						field: 'when',
						operator: 'between',
						value: [ '2026-05-18', '2026-05-24' ],
					},
				],
			} )
		).toEqual( [ 1, 2 ] );
	} );

	it( 'matches ranges covering an on day, alongside other filters', () => {
		expect(
			ids( {
				filters: [
					{ field: 'when', operator: 'on', value: '2026-05-15' },
					{ field: 'title', operator: 'contains', value: 'e' },
				],
			} )
		).toEqual( [ 1, 3 ] );
	} );

	it( 'compares the start for before and after', () => {
		expect(
			ids( {
				filters: [
					{ field: 'when', operator: 'after', value: '2026-05-10' },
				],
			} )
		).toEqual( [ 1, 2, 4 ] );
		expect(
			ids( {
				filters: [
					{ field: 'when', operator: 'before', value: '2026-05-15' },
				],
			} )
		).toEqual( [ 1, 3 ] );
	} );

	it( 'reads relative dates as the days they mean today', () => {
		const today = siteToday();
		const field = {
			id: 'when',
			type: 'date',
			getValue: ( { item } ) => item.meta.when,
		};
		const matches = ( offset, operator, value ) =>
			valueMatchesFilters( field, addDays( today, offset ), [
				{ field: 'when', operator, value: `relative:${ value }` },
			] );

		expect( matches( 0, 'on', 'today' ) ).toBe( true );
		expect( matches( 1, 'on', 'today' ) ).toBe( false );
		expect( matches( 7, 'on', 'next_7_days' ) ).toBe( true );
		expect( matches( 8, 'on', 'next_7_days' ) ).toBe( false );
		expect( matches( -1, 'before', 'today' ) ).toBe( true );
		expect( matches( 0, 'before', 'today' ) ).toBe( false );
		expect( matches( 0, 'after', 'today' ) ).toBe( false );
		expect( matches( 1, 'after', 'today' ) ).toBe( true );
	} );

	it( 'leaves out ranges covering a not-on day', () => {
		expect(
			ids( {
				filters: [
					{ field: 'when', operator: 'notOn', value: '2026-05-15' },
				],
			} )
		).toEqual( [ 2, 4, 5 ] );
	} );

	it( 'matches a datetime range on any of its days', () => {
		const result = filterSortAndPaginateWithGroups(
			[
				{
					id: 1,
					when: '2026-05-20T09:00:00+00:00/2026-05-20T17:00:00+00:00',
				},
				{ id: 2, when: '2026-05-21T09:00:00+00:00' },
			],
			{
				filters: [
					{ field: 'when', operator: 'on', value: '2026-05-20' },
				],
			},
			[ { ...dateFields[ 0 ], type: 'datetime' } ]
		);
		expect( result.data.map( ( row ) => row.id ) ).toEqual( [ 1 ] );
	} );

	it( 'sorts by start', () => {
		expect(
			filterSortAndPaginateWithGroups(
				rows.slice( 0, 4 ),
				{ sort: { field: 'when', direction: 'asc' } },
				dateFields.map( ( f ) =>
					f.id === 'when' ? { ...f, sort: sortByDateRangeStart } : f
				)
			).data.map( ( row ) => row.id )
		).toEqual( [ 3, 1, 2, 4 ] );
	} );
} );

describe( 'filterSortAndPaginateWithGroups', () => {
	it( 'matches a Status by the options its group holds', () => {
		const status = {
			id: 'status',
			type: 'text',
			label: 'Status',
			getValue: ( { item } ) => item.status,
			cortextElements: [
				{ value: 'backlog', label: 'Backlog', group: 'todo' },
				{ value: 'shipped', label: 'Shipped', group: 'done' },
				{ value: 'cancelled', label: 'Cancelled', group: 'done' },
			],
		};
		const rows = [
			{ id: 1, status: 'backlog' },
			{ id: 2, status: 'shipped' },
			{ id: 3, status: 'cancelled' },
		];
		const filterBy = ( operator ) =>
			filterSortAndPaginateWithGroups(
				rows,
				{
					filters: [
						{ field: 'status', operator, value: [ 'group:done' ] },
					],
				},
				[ status ]
			).data.map( ( row ) => row.id );

		expect( filterBy( 'isAny' ) ).toEqual( [ 2, 3 ] );
		expect( filterBy( 'isNone' ) ).toEqual( [ 1 ] );
		expect(
			filterSortAndPaginateWithGroups(
				rows,
				{
					filters: [
						{
							relation: 'OR',
							filters: [
								{
									field: 'status',
									operator: 'isAny',
									value: [ 'group:todo' ],
								},
								{
									field: 'status',
									operator: 'isAny',
									value: [ 'cancelled' ],
								},
							],
						},
					],
				},
				[ status ]
			).data.map( ( row ) => row.id )
		).toEqual( [ 1, 3 ] );
	} );

	it( 'applies OR groups in client mode instead of letting DataViews ignore them', () => {
		const result = filterSortAndPaginateWithGroups(
			[
				{ id: 1, title: 'Alpha', notes: 'draft', links: [] },
				{
					id: 2,
					title: 'Beta',
					notes: 'done',
					links: [ 'relation-b' ],
				},
				{ id: 3, title: 'Gamma', notes: 'done', links: [] },
			],
			{
				filters: [
					{
						relation: 'OR',
						filters: [
							{
								field: 'title',
								operator: 'contains',
								value: 'alp',
							},
							{
								field: 'links',
								operator: 'contains',
								value: 'relation-b',
							},
						],
					},
				],
			},
			fields
		);

		expect( result.data.map( ( row ) => row.id ) ).toEqual( [ 1, 2 ] );
	} );

	it( 'applies nested AND and OR groups before DataViews pagination', () => {
		const result = filterSortAndPaginateWithGroups(
			[
				{ id: 1, title: 'Alpha', notes: 'draft', score: 2 },
				{ id: 2, title: 'Beta', notes: 'done', score: 8 },
				{ id: 3, title: 'Gamma', notes: 'done', score: 12 },
			],
			{
				page: 1,
				perPage: 1,
				filters: [
					{
						relation: 'AND',
						filters: [
							{
								field: 'notes',
								operator: 'is',
								value: 'done',
							},
							{
								relation: 'OR',
								filters: [
									{
										field: 'score',
										operator: 'lessThan',
										value: 10,
									},
									{
										field: 'title',
										operator: 'is',
										value: 'Alpha',
									},
								],
							},
						],
					},
				],
			},
			fields
		);

		expect( result.data.map( ( row ) => row.id ) ).toEqual( [ 2 ] );
		expect( result.paginationInfo ).toEqual( {
			totalItems: 1,
			totalPages: 1,
		} );
	} );

	it( 'keeps DataViews search semantics after grouped filtering', () => {
		const result = filterSortAndPaginateWithGroups(
			[
				{ id: 1, title: 'Alpha', notes: 'keep' },
				{ id: 2, title: 'Beta', notes: 'keep' },
				{ id: 3, title: 'Gamma', notes: 'drop' },
			],
			{
				search: 'bet',
				filters: [
					{
						relation: 'OR',
						filters: [
							{
								field: 'notes',
								operator: 'is',
								value: 'keep',
							},
						],
					},
				],
			},
			fields
		);

		expect( result.data.map( ( row ) => row.id ) ).toEqual( [ 2 ] );
	} );
} );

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
} );
