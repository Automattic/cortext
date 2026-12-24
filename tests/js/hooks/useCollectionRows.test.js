import { act, renderHook, waitFor } from '@testing-library/react';

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

import apiFetch from '@wordpress/api-fetch';
import useCollectionRows, {
	buildQueryArgs,
	buildQueryPlan,
	recordToRow,
} from '../../../src/hooks/useCollectionRows';
import { notifyCollectionRowsChanged } from '../../../src/hooks/rowInvalidation';

beforeEach( () => {
	jest.clearAllMocks();
	apiFetch.mockResolvedValue( {
		rows: [],
		collection: null,
		total: 0,
		totalPages: 1,
	} );
} );

function lastRequestPath() {
	return decodeURIComponent( apiFetch.mock.calls.at( -1 )[ 0 ].path );
}

const textOperators = [
	'is',
	'isNot',
	'contains',
	'notContains',
	'startsWith',
	'endsWith',
	'isEmpty',
	'isNotEmpty',
];
const numberOperators = [
	'is',
	'greaterThan',
	'lessThan',
	'between',
	'isEmpty',
];
const selectOperators = [ 'is', 'isNot', 'isAny', 'isNone' ];
const checkboxOperators = [ 'isChecked', 'isUnchecked' ];

const baseFields = [
	{
		id: 'title',
		cortextType: 'title',
		sortable: true,
		filterable: true,
		operators: textOperators,
	},
	{
		id: 'created_at',
		cortextType: 'datetime',
		sortable: true,
		filterable: false,
		operators: [],
	},
	{
		id: 'created_by',
		cortextType: 'text',
		sortable: false,
		filterable: false,
		operators: [],
	},
	{
		id: 'field-10',
		recordId: 10,
		cortextType: 'text',
		sortable: true,
		filterable: true,
		operators: textOperators,
	},
	{
		id: 'field-20',
		recordId: 20,
		cortextType: 'number',
		sortable: true,
		filterable: true,
		operators: numberOperators,
	},
	{
		id: 'field-30',
		recordId: 30,
		cortextType: 'relation',
		sortable: false,
		filterable: false,
		operators: [],
	},
	{
		id: 'field-40',
		recordId: 40,
		cortextType: 'rollup',
		sortable: false,
		filterable: false,
		operators: [],
	},
	{
		id: 'field-50',
		recordId: 50,
		cortextType: 'checkbox',
		sortable: true,
		filterable: true,
		operators: checkboxOperators,
	},
	{
		id: 'field-60',
		recordId: 60,
		cortextType: 'select',
		sortable: true,
		filterable: true,
		operators: selectOperators,
	},
];

describe( 'useCollectionRows', () => {
	it( 'requests the current server page by default', async () => {
		const view = {
			type: 'table',
			filters: [],
			page: 2,
			perPage: 50,
		};

		const { result } = renderHook( () =>
			useCollectionRows( 7, view, baseFields )
		);

		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 1 ) );
		expect( result.current.queryMode ).toBe( 'server' );
		expect( lastRequestPath() ).toContain( 'trait=7' );
		expect( lastRequestPath() ).toContain( 'context=edit' );
		expect( lastRequestPath() ).toContain( 'page=2' );
		expect( lastRequestPath() ).toContain( 'per_page=50' );
	} );

	it( 'refetches when the current server page changes', async () => {
		const { rerender } = renderHook(
			( { view } ) => useCollectionRows( 7, view, baseFields ),
			{
				initialProps: {
					view: {
						type: 'table',
						filters: [],
						page: 1,
						perPage: 25,
					},
				},
			}
		);

		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 1 ) );

		rerender( {
			view: {
				type: 'table',
				filters: [],
				page: 3,
				perPage: 100,
			},
		} );

		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 2 ) );
		expect( lastRequestPath() ).toContain( 'page=3' );
		expect( lastRequestPath() ).toContain( 'per_page=100' );
	} );

	it( 'points back to the last page when the requested page is past the end', async () => {
		apiFetch.mockResolvedValue( {
			rows: [],
			collection: { id: 7 },
			total: 3,
			totalPages: 2,
		} );
		const view = { type: 'table', filters: [], page: 3, perPage: 2 };

		const { result } = renderHook( () =>
			useCollectionRows( 7, view, baseFields )
		);

		await waitFor( () =>
			expect( result.current.hasResolved ).toBe( true )
		);
		expect( result.current.lastValidPage ).toBe( 2 );
	} );

	it( 'leaves the page alone when it has rows', async () => {
		apiFetch.mockResolvedValue( {
			rows: [ { id: 1 } ],
			collection: { id: 7 },
			total: 3,
			totalPages: 2,
		} );
		const view = { type: 'table', filters: [], page: 2, perPage: 2 };

		const { result } = renderHook( () =>
			useCollectionRows( 7, view, baseFields )
		);

		await waitFor( () =>
			expect( result.current.hasResolved ).toBe( true )
		);
		expect( result.current.lastValidPage ).toBeNull();
	} );

	it( 'leaves the page alone in client mode', async () => {
		apiFetch.mockResolvedValue( {
			rows: [],
			collection: { id: 7 },
			total: 0,
			totalPages: 0,
		} );
		const view = { type: 'table', filters: [], page: 3, perPage: 2 };

		const { result } = renderHook( () =>
			useCollectionRows( 7, view, baseFields, { forceClient: true } )
		);

		await waitFor( () =>
			expect( result.current.hasResolved ).toBe( true )
		);
		expect( result.current.queryMode ).toBe( 'client' );
		expect( result.current.lastValidPage ).toBeNull();
	} );

	it( 'clears the rows when a read for another query fails', async () => {
		apiFetch.mockResolvedValueOnce( {
			rows: [ { id: 1 } ],
			collection: { id: 7 },
			total: 1,
			totalPages: 1,
		} );
		const { result, rerender } = renderHook(
			( { view } ) => useCollectionRows( 7, view, baseFields ),
			{
				initialProps: {
					view: { type: 'table', filters: [], page: 1, perPage: 25 },
				},
			}
		);
		await waitFor( () =>
			expect( result.current.data ).toEqual( [ { id: 1 } ] )
		);

		const failure = new Error( 'Bad gateway' );
		apiFetch.mockRejectedValueOnce( failure );
		rerender( {
			view: {
				type: 'table',
				filters: [ { field: 'field-10', operator: 'is', value: 'x' } ],
				page: 1,
				perPage: 25,
			},
		} );

		await waitFor( () => expect( result.current.error ).toBe( failure ) );
		expect( lastRequestPath() ).toContain( 'filters[0][field]=field-10' );
		expect( result.current.data ).toEqual( [] );
		expect( result.current.paginationInfo ).toEqual( {
			totalItems: 0,
			totalPages: 0,
		} );
	} );

	it( 'keeps the loaded rows when a refresh fails', async () => {
		apiFetch.mockResolvedValueOnce( {
			rows: [ { id: 1 } ],
			collection: { id: 7 },
			total: 1,
			totalPages: 1,
		} );
		const view = { type: 'table', filters: [], page: 1, perPage: 25 };

		const { result } = renderHook( () =>
			useCollectionRows( 7, view, baseFields )
		);
		await waitFor( () =>
			expect( result.current.data ).toEqual( [ { id: 1 } ] )
		);

		const failure = new Error( 'Bad gateway' );
		apiFetch.mockRejectedValueOnce( failure );
		act( () => result.current.refresh() );

		await waitFor( () => expect( result.current.error ).toBe( failure ) );
		expect( result.current.data ).toEqual( [ { id: 1 } ] );
		expect( result.current.collection ).toEqual( { id: 7 } );
		expect( result.current.paginationInfo ).toEqual( {
			totalItems: 1,
			totalPages: 1,
		} );

		apiFetch.mockResolvedValueOnce( {
			rows: [ { id: 1 }, { id: 2 } ],
			collection: { id: 7 },
			total: 2,
			totalPages: 1,
		} );
		act( () => result.current.refresh() );

		await waitFor( () => expect( result.current.data ).toHaveLength( 2 ) );
		expect( result.current.error ).toBeNull();
	} );

	it( 'clears the rows when the first read fails', async () => {
		const failure = new Error( 'Bad gateway' );
		apiFetch.mockRejectedValueOnce( failure );
		const view = { type: 'table', filters: [], page: 1, perPage: 25 };

		const { result } = renderHook( () =>
			useCollectionRows( 7, view, baseFields )
		);

		await waitFor( () => expect( result.current.error ).toBe( failure ) );
		expect( result.current.data ).toEqual( [] );
	} );

	it( 'forwards search and supported sort in server mode', async () => {
		const view = {
			type: 'table',
			search: 'alpha beta',
			filters: [],
			sort: {
				field: 'field-20',
				direction: 'desc',
				then: [ { field: 'title', direction: 'asc' } ],
			},
			page: 1,
			perPage: 25,
		};

		const { result } = renderHook( () =>
			useCollectionRows( 7, view, baseFields )
		);

		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 1 ) );
		expect( result.current.queryMode ).toBe( 'server' );
		expect( lastRequestPath() ).toContain( 'search=alpha beta' );
		expect( lastRequestPath() ).toContain( 'sort[field]=field-20' );
		expect( lastRequestPath() ).toContain( 'sort[direction]=desc' );
		expect( lastRequestPath() ).toContain( 'sort[then][0][field]=title' );
	} );

	it( 'requests calculations in server mode and stores the response totals', async () => {
		apiFetch.mockResolvedValue( {
			rows: [ { id: 1 } ],
			collection: null,
			total: 3,
			totalPages: 3,
			calculations: {
				'field-20': { calculation: 'sum', value: 30 },
			},
		} );

		const view = {
			type: 'table',
			filters: [],
			calculations: {
				'field-20': 'sum',
			},
			page: 1,
			perPage: 25,
		};

		const { result } = renderHook( () =>
			useCollectionRows( 7, view, baseFields )
		);

		await waitFor( () =>
			expect( result.current.data ).toEqual( [ { id: 1 } ] )
		);
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );
		expect( result.current.queryMode ).toBe( 'server' );
		expect( result.current.calculations ).toEqual( {
			'field-20': { calculation: 'sum', value: 30 },
		} );
		expect( lastRequestPath() ).toContain( 'calculations[field-20]=sum' );
	} );

	it( 'fetches remaining client-mode pages in parallel', async () => {
		const resolvers = new Map();
		apiFetch.mockImplementation( ( { path } ) => {
			const page = Number(
				new URL( path, 'https://example.test' ).searchParams.get(
					'page'
				)
			);
			if ( page === 1 ) {
				return Promise.resolve( {
					rows: [ { id: 1 } ],
					collection: null,
					total: 4,
					totalPages: 4,
				} );
			}
			return new Promise( ( resolve ) => {
				resolvers.set( page, () =>
					resolve( {
						rows: [ { id: page } ],
						collection: null,
						total: 4,
						totalPages: 4,
					} )
				);
			} );
		} );

		const view = {
			type: 'table',
			filters: [],
			page: 1,
			perPage: 25,
		};

		const { result } = renderHook( () =>
			useCollectionRows( 7, view, baseFields, { forceClient: true } )
		);

		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 4 ) );

		resolvers.get( 4 )();
		resolvers.get( 2 )();
		resolvers.get( 3 )();

		await waitFor( () =>
			expect( result.current.data.map( ( row ) => row.id ) ).toEqual( [
				1, 2, 3, 4,
			] )
		);
	} );

	it( 'falls back to paged client mode for unsupported filters and sorts', async () => {
		const view = {
			type: 'table',
			filters: [
				{
					field: 'field-30',
					operator: 'contains',
					value: 'unsupported relation',
				},
			],
			sort: {
				field: 'field-40',
				direction: 'asc',
			},
			page: 2,
			perPage: 50,
		};

		const { result } = renderHook( () =>
			useCollectionRows( 7, view, baseFields )
		);

		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 1 ) );
		expect( result.current.queryMode ).toBe( 'client' );
		expect( lastRequestPath() ).toContain( 'page=1' );
		expect( lastRequestPath() ).toContain( 'per_page=100' );
		expect( lastRequestPath() ).not.toContain( 'filters[0][field]' );
		expect( lastRequestPath() ).not.toContain( 'sort[field]' );
	} );

	it( 'falls back for text-like system fields the server rejects', async () => {
		const view = {
			type: 'table',
			filters: [
				{
					field: 'created_by',
					operator: 'is',
					value: 'Ada',
				},
			],
			sort: {
				field: 'created_by',
				direction: 'asc',
			},
			page: 1,
			perPage: 25,
		};

		const { result } = renderHook( () =>
			useCollectionRows( 7, view, baseFields )
		);

		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 1 ) );
		expect( result.current.queryMode ).toBe( 'client' );
		expect( lastRequestPath() ).toContain( 'page=1' );
		expect( lastRequestPath() ).toContain( 'per_page=100' );
		expect( lastRequestPath() ).not.toContain( 'created_by' );
	} );

	it( 'omits incomplete known filters instead of falling back to client mode', async () => {
		const view = {
			type: 'table',
			filters: [
				{
					field: 'field-60',
					operator: 'isAny',
					value: [],
				},
			],
			page: 1,
			perPage: 25,
		};

		const { result } = renderHook( () =>
			useCollectionRows( 7, view, baseFields )
		);

		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 1 ) );
		expect( result.current.queryMode ).toBe( 'server' );
		expect( lastRequestPath() ).toContain( 'page=1' );
		expect( lastRequestPath() ).toContain( 'per_page=25' );
		expect( lastRequestPath() ).not.toContain( 'filters[0][field]' );
	} );

	it( 'forwards supported leaf and grouped filters in server mode', async () => {
		const view = {
			type: 'table',
			filters: [
				{ field: 'title', operator: 'startsWith', value: 'A' },
				{
					relation: 'OR',
					filters: [
						{
							field: 'field-10',
							operator: 'contains',
							value: 'urgent',
						},
						{
							field: 'field-20',
							operator: 'greaterThan',
							value: 10,
						},
					],
				},
			],
			sort: {
				field: 'title',
				direction: 'asc',
			},
			page: 1,
			perPage: 25,
		};

		const { result } = renderHook( () =>
			useCollectionRows( 7, view, baseFields )
		);

		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 1 ) );
		expect( result.current.queryMode ).toBe( 'server' );
		expect( lastRequestPath() ).toContain( 'sort[field]=title' );
		expect( lastRequestPath() ).toContain( 'filters[0][field]=title' );
		expect( lastRequestPath() ).toContain( 'filters[1][relation]=OR' );
		expect( lastRequestPath() ).toContain(
			'filters[1][filters][0][field]=field-10'
		);
		expect( lastRequestPath() ).toContain(
			'filters[1][filters][1][field]=field-20'
		);
	} );

	it( 'falls back when an AND group has an unsupported descendant', async () => {
		const view = {
			type: 'table',
			filters: [
				{
					relation: 'AND',
					filters: [
						{
							field: 'field-10',
							operator: 'contains',
							value: 'urgent',
						},
						{
							field: 'field-30',
							operator: 'contains',
							value: 'unsupported relation',
						},
					],
				},
			],
			page: 1,
			perPage: 25,
		};

		const { result } = renderHook( () =>
			useCollectionRows( 7, view, baseFields )
		);

		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 1 ) );
		expect( result.current.queryMode ).toBe( 'client' );
		expect( lastRequestPath() ).not.toContain( 'filters[0][field]' );
	} );

	it( 'serializes array filter values', () => {
		const args = buildQueryArgs(
			7,
			{
				filters: [
					{
						field: 'field-10',
						operator: 'isAny',
						value: [ 'alpha', 'beta' ],
					},
				],
			},
			[
				{
					id: 'title',
					cortextType: 'title',
					sortable: true,
					filterable: true,
					operators: textOperators,
				},
				{
					id: 'field-10',
					cortextType: 'select',
					sortable: true,
					filterable: true,
					operators: selectOperators,
				},
			]
		);

		expect( args[ 'filters[0][value][0]' ] ).toBe( 'alpha' );
		expect( args[ 'filters[0][value][1]' ] ).toBe( 'beta' );
	} );

	it( 'normalizes DataViews option filter value shapes for server queries', () => {
		const multiValueArgs = buildQueryArgs(
			7,
			{
				filters: [
					{
						field: 'field-60',
						operator: 'isAny',
						value: 'Finished',
					},
				],
			},
			baseFields
		);
		const singleValueArgs = buildQueryArgs(
			7,
			{
				filters: [
					{
						field: 'field-60',
						operator: 'is',
						value: [ 'Finished' ],
					},
				],
			},
			baseFields
		);

		expect( multiValueArgs[ 'filters[0][operator]' ] ).toBe( 'isAny' );
		expect( multiValueArgs[ 'filters[0][value][0]' ] ).toBe( 'Finished' );
		expect( singleValueArgs[ 'filters[0][operator]' ] ).toBe( 'is' );
		expect( singleValueArgs[ 'filters[0][value]' ] ).toBe( 'Finished' );
		expect(
			buildQueryPlan(
				7,
				{
					filters: [
						{
							field: 'field-60',
							operator: 'isAny',
							value: 'Finished',
						},
					],
				},
				baseFields
			).mode
		).toBe( 'server' );
	} );

	it( 'treats incomplete grouped filters as no-op filters with relation semantics', () => {
		const andArgs = buildQueryArgs(
			7,
			{
				filters: [
					{
						relation: 'AND',
						filters: [
							{
								field: 'field-60',
								operator: 'isAny',
								value: [],
							},
							{
								field: 'field-10',
								operator: 'contains',
								value: 'urgent',
							},
						],
					},
				],
			},
			baseFields
		);
		const orArgs = buildQueryArgs(
			7,
			{
				filters: [
					{
						relation: 'OR',
						filters: [
							{
								field: 'field-60',
								operator: 'isAny',
								value: [],
							},
							{
								field: 'field-10',
								operator: 'contains',
								value: 'urgent',
							},
						],
					},
				],
			},
			baseFields
		);

		expect( andArgs[ 'filters[0][relation]' ] ).toBe( 'AND' );
		expect( andArgs[ 'filters[0][filters][0][field]' ] ).toBe( 'field-10' );
		expect( orArgs[ 'filters[0][relation]' ] ).toBe( 'OR' );
		expect( orArgs[ 'filters[0][filters][0][field]' ] ).toBe( 'field-10' );
	} );

	it( 'normalizes DataViews boolean checkbox filters to server checkbox operators', () => {
		const checkedArgs = buildQueryArgs(
			7,
			{
				filters: [
					{
						field: 'field-50',
						operator: 'is',
						value: true,
					},
				],
			},
			baseFields
		);
		const uncheckedArgs = buildQueryArgs(
			7,
			{
				filters: [
					{
						field: 'field-50',
						operator: 'isNot',
						value: true,
					},
				],
			},
			baseFields
		);

		expect( checkedArgs[ 'filters[0][operator]' ] ).toBe( 'isChecked' );
		expect( checkedArgs[ 'filters[0][value]' ] ).toBeUndefined();
		expect( uncheckedArgs[ 'filters[0][operator]' ] ).toBe( 'isUnchecked' );
		expect( uncheckedArgs[ 'filters[0][value]' ] ).toBeUndefined();
		expect(
			buildQueryPlan(
				7,
				{
					filters: [
						{
							field: 'field-50',
							operator: 'is',
							value: false,
						},
					],
				},
				baseFields
			).mode
		).toBe( 'server' );
	} );

	it( 'refetches when select and checkbox filters become complete server filters', async () => {
		const { rerender } = renderHook(
			( { view } ) => useCollectionRows( 7, view, baseFields ),
			{
				initialProps: {
					view: {
						type: 'table',
						filters: [],
						page: 1,
						perPage: 25,
					},
				},
			}
		);

		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 1 ) );

		rerender( {
			view: {
				type: 'table',
				filters: [
					{
						field: 'field-60',
						operator: 'isAny',
						value: [ 'Finished' ],
					},
				],
				page: 1,
				perPage: 25,
			},
		} );

		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 2 ) );
		expect( lastRequestPath() ).toContain( 'filters[0][field]=field-60' );
		expect( lastRequestPath() ).toContain( 'filters[0][operator]=isAny' );
		expect( lastRequestPath() ).toContain(
			'filters[0][value][0]=Finished'
		);

		rerender( {
			view: {
				type: 'table',
				filters: [
					{
						field: 'field-50',
						operator: 'is',
						value: true,
					},
				],
				page: 1,
				perPage: 25,
			},
		} );

		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 3 ) );
		expect( lastRequestPath() ).toContain( 'filters[0][field]=field-50' );
		expect( lastRequestPath() ).toContain(
			'filters[0][operator]=isChecked'
		);
	} );

	it( 'uses field operators instead of inferring support from type', () => {
		const view = {
			filters: [
				{
					field: 'field-10',
					operator: 'contains',
					value: 'alpha',
				},
			],
		};

		expect(
			buildQueryPlan( 7, view, [
				{
					id: 'field-10',
					recordId: 10,
					cortextType: 'text',
					sortable: true,
					filterable: true,
					operators: [ 'contains' ],
				},
			] ).mode
		).toBe( 'server' );

		expect(
			buildQueryPlan( 7, view, [
				{
					id: 'field-10',
					recordId: 10,
					cortextType: 'text',
					sortable: true,
					filterable: true,
					operators: [ 'is' ],
				},
			] ).mode
		).toBe( 'client' );
	} );

	it( 'treats missing operator metadata as unsupported', () => {
		const plan = buildQueryPlan(
			7,
			{
				filters: [
					{
						field: 'field-10',
						operator: 'contains',
						value: 'alpha',
					},
				],
			},
			[
				{
					id: 'field-10',
					recordId: 10,
					cortextType: 'text',
					sortable: true,
					filterable: true,
				},
			]
		);

		expect( plan.mode ).toBe( 'client' );
	} );

	it( 'does not serialize unsupported sorts in direct query args', () => {
		const args = buildQueryArgs(
			7,
			{
				sort: {
					field: 'field-30',
					direction: 'asc',
				},
				filters: [],
			},
			baseFields
		);

		expect( args[ 'sort[field]' ] ).toBeUndefined();
		expect( args[ 'sort[direction]' ] ).toBeUndefined();
	} );

	it( 'treats manual sort as the default row order', () => {
		const plan = buildQueryPlan(
			7,
			{
				sort: { field: 'manual', direction: 'asc' },
				page: 1,
				perPage: 25,
			},
			baseFields
		);

		expect( plan.mode ).toBe( 'server' );
		expect( plan.args[ 'sort[field]' ] ).toBeUndefined();
		expect( plan.args[ 'sort[direction]' ] ).toBeUndefined();
	} );

	it( 'sends the grouped field ahead of the sort in server mode', () => {
		const plan = buildQueryPlan(
			7,
			{
				groupBy: { field: 'field-60', direction: 'desc' },
				sort: { field: 'created_at', direction: 'asc' },
				page: 2,
				perPage: 5,
			},
			baseFields
		);

		expect( plan.mode ).toBe( 'server' );
		expect( plan.args ).toMatchObject( {
			'group[field]': 'field-60',
			'group[direction]': 'desc',
			'sort[field]': 'created_at',
			'sort[direction]': 'asc',
			page: 2,
			per_page: 5,
		} );
	} );

	it( 'says how a group gathers, and asks for it in client mode too', () => {
		const range = { start: 0, end: 100, size: 10 };
		const { args } = buildQueryPlan(
			7,
			{ groupBy: { field: 'field-60', granularity: 'month', range } },
			baseFields
		);
		expect( args ).toMatchObject( {
			'group[granularity]': 'month',
			'group[range][start]': 0,
			'group[range][end]': 100,
			'group[range][size]': 10,
		} );

		const unsorted = {
			groupBy: { field: 'field-60' },
			sort: { field: 'field-30', direction: 'asc' },
		};
		const client = buildQueryPlan( 7, unsorted, baseFields );
		expect( client.mode ).toBe( 'client' );
		expect( client.args[ 'group[field]' ] ).toBe( 'field-60' );
		const board = buildQueryPlan( 7, unsorted, baseFields, {
			forceClient: true,
		} );
		expect( board.args[ 'group[field]' ] ).toBeUndefined();
	} );

	it( 'groups ahead of the manual order', () => {
		const plan = buildQueryPlan(
			7,
			{
				groupBy: { field: 'field-50' },
				sort: { field: 'manual', direction: 'asc' },
			},
			baseFields
		);

		expect( plan.mode ).toBe( 'server' );
		expect( plan.args[ 'group[field]' ] ).toBe( 'field-50' );
		expect( plan.args[ 'group[direction]' ] ).toBe( 'asc' );
		expect( plan.args[ 'sort[field]' ] ).toBeUndefined();
	} );

	it( 'falls back to client mode when the server cannot order the grouped field', () => {
		const plan = buildQueryPlan(
			7,
			{
				groupBy: { field: 'field-30', direction: 'asc' },
				sort: { field: 'created_at', direction: 'asc' },
			},
			baseFields
		);

		expect( plan.mode ).toBe( 'client' );
		expect( plan.args[ 'group[field]' ] ).toBeUndefined();
	} );

	it( 'does not serialize unsupported groups in direct query args', () => {
		const args = buildQueryArgs(
			7,
			{
				groupBy: { field: 'field-30', direction: 'asc' },
				sort: { field: 'created_at', direction: 'asc' },
			},
			baseFields
		);

		expect( args[ 'group[field]' ] ).toBeUndefined();
		expect( args[ 'sort[field]' ] ).toBe( 'created_at' );
	} );

	it( 'uses default row order in forced client mode fetches', () => {
		const plan = buildQueryPlan(
			7,
			{
				sort: { field: 'manual', direction: 'asc' },
				page: 2,
				perPage: 25,
			},
			baseFields,
			{ forceClient: true }
		);

		expect( plan.mode ).toBe( 'client' );
		expect( plan.args.context ).toBe( 'edit' );
		expect( plan.args.page ).toBe( 1 );
		expect( plan.args.per_page ).toBe( 100 );
		expect( plan.args[ 'sort[field]' ] ).toBeUndefined();
		expect( plan.args[ 'sort[direction]' ] ).toBeUndefined();
	} );

	it( 'supports forced paged client mode for relation pickers', async () => {
		const view = {
			type: 'table',
			filters: [],
			page: 1,
			perPage: 25,
		};

		const { result } = renderHook( () =>
			useCollectionRows( 7, view, baseFields, { forceClient: true } )
		);

		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 1 ) );
		expect( result.current.queryMode ).toBe( 'client' );
		expect( lastRequestPath() ).toContain( 'per_page=100' );
	} );

	it( 'does not refetch rows when the schema gains a scalar field', async () => {
		const view = { type: 'table', filters: [], page: 1, perPage: 25 };
		const initialFields = [
			{ id: 'title', cortextType: 'title' },
			{ id: 'field-10', recordId: 10, cortextType: 'text' },
		];
		const nextFields = [
			...initialFields,
			{ id: 'field-20', recordId: 20, cortextType: 'number' },
		];

		const { rerender } = renderHook(
			( { fields } ) => useCollectionRows( 7, view, fields ),
			{ initialProps: { fields: initialFields } }
		);

		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 1 ) );

		rerender( { fields: nextFields } );

		await new Promise( ( r ) => setTimeout( r, 30 ) );
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'refetches when schema capabilities change the query plan', async () => {
		const view = {
			type: 'table',
			filters: [],
			sort: { field: 'field-10', direction: 'asc' },
			page: 1,
			perPage: 25,
		};
		const unsupportedSortFields = [
			{
				id: 'field-10',
				recordId: 10,
				cortextType: 'relation',
				sortable: false,
				filterable: false,
				operators: [],
			},
		];
		const supportedSortFields = [
			{
				id: 'field-10',
				recordId: 10,
				cortextType: 'text',
				sortable: true,
				filterable: true,
				operators: textOperators,
			},
		];

		const { rerender, result } = renderHook(
			( { fields } ) => useCollectionRows( 7, view, fields ),
			{ initialProps: { fields: unsupportedSortFields } }
		);

		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 1 ) );
		expect( result.current.queryMode ).toBe( 'client' );

		rerender( { fields: supportedSortFields } );

		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 2 ) );
		expect( result.current.queryMode ).toBe( 'server' );
		expect( lastRequestPath() ).toContain( 'sort[field]=field-10' );
	} );

	it( 'refetches rows when a global row invalidation event fires', async () => {
		const view = { type: 'table', filters: [], page: 1, perPage: 25 };

		renderHook( () => useCollectionRows( 7, view, baseFields ) );

		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 1 ) );

		act( () => {
			notifyCollectionRowsChanged();
		} );

		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 2 ) );
		expect( lastRequestPath() ).toContain( 'trait=7' );
	} );

	it( 'shapes a saved REST record like a rows row', () => {
		const record = {
			id: 5,
			title: { raw: 'Raw & title', rendered: 'Raw &amp; title' },
			status: 'private',
			created_at: '2026-01-01T00:00:00Z',
			modified_at: '2026-01-02T00:00:00Z',
			created_by: 'Ana',
			modified_by: 'Bo',
			featured_media: 0,
			cover: null,
			content: { raw: '<p>Body</p>' },
			meta: { 'field-10': 'stored', 'field-30': '[1]' },
			cortext_hydrated_meta: {
				'field-30': [ { id: 1, title: 'Linked' } ],
				'field-40': 3,
			},
		};

		expect( recordToRow( record ) ).toEqual( {
			id: 5,
			title: { raw: 'Raw & title', rendered: 'Raw & title' },
			status: 'private',
			created_at: '2026-01-01T00:00:00Z',
			modified_at: '2026-01-02T00:00:00Z',
			created_by: 'Ana',
			modified_by: 'Bo',
			featured_media: 0,
			cover: null,
			meta: {
				'field-10': 'stored',
				'field-30': [ { id: 1, title: 'Linked' } ],
				'field-40': 3,
			},
		} );
	} );

	it( 'patches a row from a saved record', async () => {
		apiFetch.mockResolvedValue( {
			rows: [
				{ id: 1, title: { raw: 'One' }, meta: { 'field-10': 'a' } },
				{ id: 2, title: { raw: 'Two' }, meta: { 'field-10': 'b' } },
			],
			total: 2,
			totalPages: 1,
		} );
		const view = { type: 'table', filters: [], page: 1, perPage: 25 };
		const { result } = renderHook( () =>
			useCollectionRows( 7, view, baseFields )
		);
		await waitFor( () =>
			expect( result.current.hasResolved ).toBe( true )
		);
		const untouched = result.current.data[ 1 ];

		act( () => {
			result.current.patchRow( {
				id: 1,
				title: { raw: 'One' },
				meta: { 'field-10': 'saved' },
			} );
		} );

		expect( result.current.data[ 0 ].meta[ 'field-10' ] ).toBe( 'saved' );
		expect( result.current.data[ 1 ] ).toBe( untouched );
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'keeps a patched row over a read that started before the save returned', async () => {
		const staleRead = {
			rows: [
				{ id: 1, title: { raw: 'One' }, meta: { 'field-10': 'a' } },
			],
			total: 1,
			totalPages: 1,
		};
		let resolveRead;
		apiFetch.mockResolvedValueOnce( staleRead );
		const view = { type: 'table', filters: [], page: 1, perPage: 25 };
		const { result } = renderHook( () =>
			useCollectionRows( 7, view, baseFields )
		);
		await waitFor( () =>
			expect( result.current.hasResolved ).toBe( true )
		);

		apiFetch.mockReturnValueOnce(
			new Promise( ( resolve ) => {
				resolveRead = resolve;
			} )
		);
		act( () => {
			result.current.refresh();
		} );
		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 2 ) );
		act( () => {
			result.current.patchRow( {
				id: 1,
				title: { raw: 'One' },
				meta: { 'field-10': 'saved' },
			} );
		} );
		await act( async () => {
			resolveRead( staleRead );
		} );
		expect( result.current.data[ 0 ].meta[ 'field-10' ] ).toBe( 'saved' );

		// A read that starts after the save trusts the server again.
		apiFetch.mockResolvedValueOnce( {
			...staleRead,
			rows: [
				{ id: 1, title: { raw: 'One' }, meta: { 'field-10': 'later' } },
			],
		} );
		act( () => {
			result.current.refresh();
		} );
		await waitFor( () =>
			expect( result.current.data[ 0 ].meta[ 'field-10' ] ).toBe(
				'later'
			)
		);
	} );

	it( 'serializes visible fields in a stable order', () => {
		const args = buildQueryArgs(
			7,
			{
				fields: [ 'title', 'field-20', 'field-10' ],
			},
			baseFields
		);

		// Sorting keeps the request key stable when columns move.
		expect( args[ 'fields[0]' ] ).toBe( 'field-10' );
		expect( args[ 'fields[1]' ] ).toBe( 'field-20' );
		expect( args[ 'fields[2]' ] ).toBe( 'title' );
	} );

	it( 'requests the files property behind a card preview', () => {
		const view = {
			type: 'grid',
			fields: [ 'title' ],
			mediaField: 'preview-field-20',
		};

		const args = buildQueryArgs( 7, view, baseFields );
		const tableArgs = buildQueryArgs(
			7,
			{ ...view, type: 'table' },
			baseFields
		);

		expect( args[ 'fields[0]' ] ).toBe( 'field-20' );
		expect( args[ 'fields[1]' ] ).toBe( 'title' );
		expect( tableArgs[ 'fields[0]' ] ).toBe( 'title' );
		expect( tableArgs[ 'fields[1]' ] ).toBeUndefined();
	} );

	it( 'requests the property rows are grouped by when its column is hidden', () => {
		const args = buildQueryArgs(
			7,
			{
				fields: [ 'title' ],
				groupBy: { field: 'field-20', direction: 'asc' },
			},
			baseFields
		);

		expect( args[ 'fields[0]' ] ).toBe( 'field-20' );
		expect( args[ 'fields[1]' ] ).toBe( 'title' );
	} );

	it( 'includes active layout fields in the server projection', () => {
		const args = buildQueryArgs(
			7,
			{
				type: 'grid',
				fields: [ 'title', 'field-20' ],
				fieldsByType: {
					grid: [ 'field-10' ],
					list: [],
				},
			},
			baseFields
		);

		expect( args[ 'fields[0]' ] ).toBe( 'field-10' );
		expect( args[ 'fields[1]' ] ).toBe( 'field-20' );
		expect( args[ 'fields[2]' ] ).toBe( 'title' );
	} );

	it( 'omits fields[] when every custom field is visible', () => {
		// This is the auto-seeded default: title plus every custom field.
		// Asking the server for the same set would only change the request key
		// when the seeder writes view.fields.
		const allCustomFields = baseFields
			.filter( ( f ) => /^field-/.test( f.id ) )
			.map( ( f ) => f.id );
		const args = buildQueryArgs(
			7,
			{ fields: [ 'title', ...allCustomFields ] },
			baseFields
		);

		expect( args[ 'fields[0]' ] ).toBeUndefined();
	} );

	it( 'omits fields[] while view.fields is empty or missing', () => {
		const emptyArgs = buildQueryArgs( 7, { fields: [] }, baseFields );
		const missingArgs = buildQueryArgs( 7, {}, baseFields );

		expect( emptyArgs[ 'fields[0]' ] ).toBeUndefined();
		expect( missingArgs[ 'fields[0]' ] ).toBeUndefined();
	} );

	it( 'does not project client mode requests because local filters need every column', () => {
		const plan = buildQueryPlan(
			7,
			{
				fields: [ 'title', 'field-10' ],
				filters: [
					{
						field: 'field-30',
						operator: 'contains',
						value: 'unsupported',
					},
				],
			},
			baseFields
		);

		expect( plan.mode ).toBe( 'client' );
		expect( plan.args[ 'fields[0]' ] ).toBeUndefined();
	} );

	it( 'marks direct editor row query args with edit context', () => {
		const args = buildQueryArgs( 7, { page: 1, perPage: 25 }, baseFields );

		expect( args.context ).toBe( 'edit' );
	} );

	it( 'refetches when the visible fields change', async () => {
		const initialView = {
			type: 'table',
			fields: [ 'title' ],
			page: 1,
			perPage: 25,
		};
		const nextView = {
			type: 'table',
			fields: [ 'title', 'field-10' ],
			page: 1,
			perPage: 25,
		};

		const { rerender } = renderHook(
			( { view } ) => useCollectionRows( 7, view, baseFields ),
			{ initialProps: { view: initialView } }
		);

		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 1 ) );
		expect( lastRequestPath() ).toContain( 'fields[0]=title' );
		expect( lastRequestPath() ).not.toContain( 'fields[1]' );

		rerender( { view: nextView } );

		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 2 ) );
		expect( lastRequestPath() ).toContain( 'fields[0]=field-10' );
		expect( lastRequestPath() ).toContain( 'fields[1]=title' );
	} );

	it( 'reuses rows when adding a newly-created field to the projection', async () => {
		const initialView = {
			type: 'table',
			fields: [ 'title', 'field-10' ],
			page: 1,
			perPage: 25,
		};
		const nextView = {
			...initialView,
			fields: [ 'title', 'field-10', 'field-70' ],
		};
		const nextFields = [
			...baseFields,
			{
				id: 'field-70',
				recordId: 70,
				cortextType: 'text',
				sortable: true,
				filterable: true,
				operators: textOperators,
			},
		];

		const { result, rerender } = renderHook(
			( { view, fields } ) => useCollectionRows( 7, view, fields ),
			{ initialProps: { view: initialView, fields: baseFields } }
		);

		await waitFor( () =>
			expect( result.current.hasResolved ).toBe( true )
		);
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );
		expect( lastRequestPath() ).toContain( 'fields[0]=field-10' );
		expect( lastRequestPath() ).toContain( 'fields[1]=title' );

		rerender( { view: nextView, fields: nextFields } );

		await new Promise( ( r ) => setTimeout( r, 30 ) );
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );
		expect( result.current.isLoading ).toBe( false );
		expect( result.current.hasResolved ).toBe( true );
	} );

	it( 'includes a newly-created projected field on the next explicit refresh', async () => {
		const initialView = {
			type: 'table',
			fields: [ 'title', 'field-10' ],
			page: 1,
			perPage: 25,
		};
		const nextView = {
			...initialView,
			fields: [ 'title', 'field-10', 'field-70' ],
		};
		const nextFields = [
			...baseFields,
			{
				id: 'field-70',
				recordId: 70,
				cortextType: 'text',
				sortable: true,
				filterable: true,
				operators: textOperators,
			},
		];

		const { result, rerender } = renderHook(
			( { view, fields } ) => useCollectionRows( 7, view, fields ),
			{ initialProps: { view: initialView, fields: baseFields } }
		);

		await waitFor( () =>
			expect( result.current.hasResolved ).toBe( true )
		);
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );

		rerender( { view: nextView, fields: nextFields } );

		await new Promise( ( r ) => setTimeout( r, 30 ) );
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );

		act( () => {
			result.current.refresh();
		} );

		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 2 ) );
		expect( lastRequestPath() ).toContain( 'fields[0]=field-10' );
		expect( lastRequestPath() ).toContain( 'fields[1]=field-70' );
		expect( lastRequestPath() ).toContain( 'fields[2]=title' );
	} );

	it( 'does not refetch for a column reorder', async () => {
		const initialView = {
			type: 'table',
			fields: [ 'title', 'field-10', 'field-20' ],
			page: 1,
			perPage: 25,
		};
		const reorderedView = {
			...initialView,
			fields: [ 'field-20', 'title', 'field-10' ],
		};

		const { rerender } = renderHook(
			( { view } ) => useCollectionRows( 7, view, baseFields ),
			{ initialProps: { view: initialView } }
		);

		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 1 ) );

		rerender( { view: reorderedView } );

		// A reorder only changes the table layout, not the request.
		await new Promise( ( r ) => setTimeout( r, 30 ) );
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'reads the top level when the view nests sub-items, in either mode', () => {
		const serverPlan = buildQueryPlan(
			7,
			{ type: 'table', page: 2, perPage: 25 },
			baseFields,
			{ topLevel: true }
		);
		const clientPlan = buildQueryPlan(
			7,
			{
				type: 'table',
				sort: { field: 'field-30', direction: 'asc' },
			},
			baseFields,
			{ topLevel: true }
		);
		const flatPlan = buildQueryPlan( 7, { type: 'table' }, baseFields );

		expect( serverPlan.mode ).toBe( 'server' );
		expect( serverPlan.args.parent ).toBe( 0 );
		expect( clientPlan.mode ).toBe( 'client' );
		expect( clientPlan.args.parent ).toBe( 0 );
		expect( 'parent' in flatPlan.args ).toBe( false );
	} );

	it( 'counts each read that lands and gives the request it made', async () => {
		const view = { type: 'table', page: 1, perPage: 25 };
		const { result } = renderHook( () =>
			useCollectionRows( 7, view, baseFields, { topLevel: true } )
		);

		expect( result.current.loadSeq ).toBe( 0 );
		await waitFor( () => expect( result.current.loadSeq ).toBe( 1 ) );
		expect( lastRequestPath() ).toContain( 'parent=0' );
		expect( result.current.queryArgs ).toMatchObject( {
			trait: 7,
			parent: 0,
			per_page: 25,
		} );

		act( () => result.current.refresh() );

		await waitFor( () => expect( result.current.loadSeq ).toBe( 2 ) );
	} );
} );
