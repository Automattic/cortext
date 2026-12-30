import { act, renderHook, waitFor } from '@testing-library/react';

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

import apiFetch from '@wordpress/api-fetch';
import useCollectionRows, {
	buildQueryArgs,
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

		renderHook( () => useCollectionRows( 7, view, baseFields ) );

		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 1 ) );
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

	it( 'leaves the page alone when it loads by parts', async () => {
		apiFetch.mockResolvedValue( {
			rows: [],
			collection: { id: 7 },
			total: 0,
			totalPages: 0,
		} );
		const view = { type: 'table', filters: [], page: 3, perPage: 2 };

		const { result } = renderHook( () =>
			useCollectionRows( 7, view, baseFields, {
				columns: { field: 'field-50', by: 'option' },
			} )
		);

		await waitFor( () =>
			expect( result.current.hasResolved ).toBe( true )
		);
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
		expect( lastRequestPath() ).toContain(
			'view[filters][0][field]=field-10'
		);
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

	it( 'sends the search and the sorts', async () => {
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

		renderHook( () => useCollectionRows( 7, view, baseFields ) );

		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 1 ) );
		expect( lastRequestPath() ).toContain( 'search=alpha beta' );
		expect( lastRequestPath() ).toContain( 'view[sort][field]=field-20' );
		expect( lastRequestPath() ).toContain( 'view[sort][direction]=desc' );
		expect( lastRequestPath() ).toContain(
			'view[sort][then][0][field]=title'
		);
	} );

	it( 'asks for calculations and stores the totals', async () => {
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
		expect( result.current.calculations ).toEqual( {
			'field-20': { calculation: 'sum', value: 30 },
		} );
		expect( lastRequestPath() ).toContain( 'calculations[field-20]=sum' );
	} );

	it( 'leaves out filters without a value yet', async () => {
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

		renderHook( () => useCollectionRows( 7, view, baseFields ) );

		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 1 ) );
		expect( lastRequestPath() ).toContain( 'page=1' );
		expect( lastRequestPath() ).toContain( 'per_page=25' );
		expect( lastRequestPath() ).not.toContain( 'filters' );
	} );

	it( 'sends conditions and groups of them', async () => {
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

		renderHook( () => useCollectionRows( 7, view, baseFields ) );

		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 1 ) );
		expect( lastRequestPath() ).toContain( 'view[sort][field]=title' );
		expect( lastRequestPath() ).toContain(
			'view[filters][0][field]=title'
		);
		expect( lastRequestPath() ).toContain(
			'view[filters][1][relation]=OR'
		);
		expect( lastRequestPath() ).toContain(
			'view[filters][1][filters][0][field]=field-10'
		);
		expect( lastRequestPath() ).toContain(
			'view[filters][1][filters][1][field]=field-20'
		);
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

		expect( args.view.filters[ 0 ].value ).toEqual( [ 'alpha', 'beta' ] );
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

		const contains = {
			field: 'field-10',
			operator: 'contains',
			value: 'urgent',
		};
		expect( andArgs.view.filters ).toEqual( [
			{ relation: 'AND', filters: [ contains ] },
		] );
		expect( orArgs.view.filters ).toEqual( [
			{ relation: 'OR', filters: [ contains ] },
		] );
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
		expect( lastRequestPath() ).toContain(
			'view[filters][0][field]=field-60'
		);
		expect( lastRequestPath() ).toContain(
			'view[filters][0][operator]=isAny'
		);
		expect( lastRequestPath() ).toContain(
			'view[filters][0][value][0]=Finished'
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
		expect( lastRequestPath() ).toContain(
			'view[filters][0][field]=field-50'
		);
		expect( lastRequestPath() ).toContain(
			'view[filters][0][operator]=is'
		);
	} );

	it( 'treats manual sort as the default row order', () => {
		const args = buildQueryArgs(
			7,
			{ sort: { field: 'manual', direction: 'asc' } },
			baseFields
		);

		expect( args.view ).toBeUndefined();
	} );

	it( 'sends the group next to the sort', () => {
		const args = buildQueryArgs(
			7,
			{
				groupBy: { field: 'field-60', direction: 'desc' },
				sort: { field: 'created_at', direction: 'asc' },
				page: 2,
				perPage: 5,
			},
			baseFields
		);

		expect( args ).toMatchObject( {
			view: {
				groupBy: { field: 'field-60', direction: 'desc' },
				sort: { field: 'created_at', direction: 'asc' },
			},
			page: 2,
			per_page: 5,
		} );
	} );

	it( 'says how a group gathers, unless the layout makes its own', () => {
		const range = { start: 0, end: 100, size: 10 };
		const groupBy = { field: 'field-60', granularity: 'month', range };

		expect(
			buildQueryArgs( 7, { groupBy }, baseFields ).view.groupBy
		).toEqual( { ...groupBy, direction: 'asc' } );
		expect(
			buildQueryArgs( 7, { groupBy }, baseFields, {
				columns: { field: 'field-50', by: 'option' },
			} ).view
		).toBeUndefined();
	} );

	it( 'groups ahead of the manual order', () => {
		const args = buildQueryArgs(
			7,
			{
				groupBy: { field: 'field-50' },
				sort: { field: 'manual', direction: 'asc' },
			},
			baseFields
		);

		expect( args.view ).toEqual( {
			groupBy: { field: 'field-50', direction: 'asc' },
		} );
	} );

	it( 'searches, filters and sorts on the server for a layout that loads by parts', () => {
		const filters = [
			{ field: 'field-10', operator: 'contains', value: 'urgent' },
		];
		const sort = { field: 'field-20', direction: 'desc' };
		const args = buildQueryArgs(
			7,
			{ search: 'a', filters, sort, page: 2, perPage: 25 },
			baseFields,
			{
				columns: { field: 'field-50', by: 'option' },
			}
		);

		expect( args ).toEqual( {
			trait: 7,
			context: 'edit',
			columns: { field: 'field-50', by: 'option', size: 25 },
			search: 'a',
			view: { filters, sort },
		} );
	} );

	// Loading the whole collection to sort, filter or group it here made big
	// ones unusable. Whatever a view asks, the server answers with one page.
	it.each( [ 'table', 'grid', 'list' ] )(
		'never asks for more than the page a %s shows',
		async ( type ) => {
			apiFetch.mockResolvedValue( {
				rows: [ { id: 1 } ],
				collection: null,
				total: 11000,
				totalPages: 440,
			} );
			const views = baseFields.flatMap( ( { id } ) => [
				{ sort: { field: id, direction: 'asc' } },
				{ groupBy: { field: id } },
				{ filters: [ { field: id, operator: 'isEmpty' } ] },
				{ filters: [ { field: id, operator: 'isAny', value: 'x' } ] },
				{
					filters: [
						{
							relation: 'OR',
							filters: [
								{ field: id, operator: 'startsWith', value: 1 },
								{ field: 'gone', operator: 'nope', value: 1 },
							],
						},
					],
				},
			] );
			const { result, rerender } = renderHook(
				( { view } ) => useCollectionRows( 7, view, baseFields ),
				{ initialProps: { view: { type, page: 1, perPage: 25 } } }
			);
			for ( const view of views ) {
				rerender( { view: { type, page: 1, perPage: 25, ...view } } );
			}
			await waitFor( () =>
				expect( result.current.hasResolved ).toBe( true )
			);

			expect( apiFetch ).toHaveBeenCalledTimes( views.length + 1 );
			for ( const [ { path } ] of apiFetch.mock.calls ) {
				expect( path ).toContain( 'page=1&per_page=25' );
			}
		}
	);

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

	it( 'asks for every property for a layout that loads by parts', () => {
		const args = buildQueryArgs(
			7,
			{ fields: [ 'title', 'field-10' ] },
			baseFields,
			{
				columns: { field: 'field-50', by: 'option' },
			}
		);

		expect( args[ 'fields[0]' ] ).toBeUndefined();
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

	it( 'reads the top level when the view nests sub-items', () => {
		const view = { type: 'table', page: 2, perPage: 25 };

		expect(
			buildQueryArgs( 7, view, baseFields, { topLevel: true } ).parent
		).toBe( 0 );
		expect( 'parent' in buildQueryArgs( 7, view, baseFields ) ).toBe(
			false
		);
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

describe( 'a board that is partly loaded', () => {
	const view = { type: 'board', filters: [] };
	const options = { columns: { field: 'field-50', by: 'option' } };
	const answer = ( rows, columns, viewTotal = 9 ) =>
		apiFetch.mockResolvedValueOnce( {
			rows: rows.map( ( [ id, position ] ) => ( { id, position } ) ),
			columns: columns.map( ( [ key, total, ids, tail = [] ] ) => ( {
				key,
				total,
				ids,
				tail,
			} ) ),
			total: viewTotal,
		} );
	const lastColumns = () =>
		Object.fromEntries(
			[ ...new URL( lastRequestPath(), 'https://x.test' ).searchParams ]
				.filter( ( [ key ] ) => key.startsWith( 'columns' ) )
				.map( ( [ key, value ] ) => [ key.slice( 7 ), value ] )
		);
	const ids = ( result ) => result.current.data.map( ( { id } ) => id );

	async function renderPartlyLoaded( columnTotal = 4 ) {
		answer(
			[
				[ 1, 0 ],
				[ 2, 2 ],
			],
			[ [ 'option:a', columnTotal, [ 1, 2 ] ] ]
		);
		const hook = renderHook( () =>
			useCollectionRows( 7, view, baseFields, options )
		);
		await waitFor( () =>
			expect( hook.result.current.hasResolved ).toBe( true )
		);
		return hook;
	}

	it( 'adds the next part of a column in its place', async () => {
		const { result } = await renderPartlyLoaded();
		expect( result.current.columns[ 'option:a' ] ).toEqual( {
			total: 4,
			loaded: 2,
			rest: 2,
			until: 2,
		} );

		answer(
			[
				[ 3, 5 ],
				[ 4, 6 ],
			],
			[ [ 'option:a', 4, [ 3, 4 ] ] ]
		);
		await act( () => result.current.loadMore( 'option:a' ) );

		expect( lastColumns() ).toMatchObject( {
			'[field]': 'field-50',
			'[only]': 'option:a',
			'[from]': '2',
			'[size]': '50',
		} );
		expect( ids( result ) ).toEqual( [ 1, 2, 3, 4 ] );
		expect( result.current.columns[ 'option:a' ].rest ).toBe( 0 );

		await act( () => result.current.loadMore( 'option:a' ) );
		expect( apiFetch ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'reads everything it showed again, with the cards put past it', async () => {
		const { result } = await renderPartlyLoaded( 40 );
		answer( [ [ 3, 5 ] ], [ [ 'option:a', 40, [ 3 ] ] ] );
		await act( () => result.current.loadMore( 'option:a' ) );
		answer(
			Array.from( { length: 30 }, ( _, index ) => [
				10 + index,
				10 + index,
			] ),
			[
				[
					'option:a',
					40,
					Array.from( { length: 30 }, ( _, index ) => 10 + index ),
				],
			]
		);
		await act( () => result.current.loadMore( 'option:a' ) );

		answer(
			[
				[ 1, 0 ],
				[ 99, 39 ],
			],
			[ [ 'option:a', 40, [ 1 ], [ 99 ] ] ]
		);
		await act( async () => {
			result.current.keepRow( 99 );
			result.current.refresh();
		} );
		await waitFor( () => expect( ids( result ) ).toEqual( [ 1, 99 ] ) );

		expect( lastColumns() ).toMatchObject( {
			'[sizes][0][key]': 'option:a',
			'[sizes][0][size]': '33',
			'[keep][0]': '99',
		} );
		expect( result.current.kept ).toEqual( [ 99 ] );
		expect( result.current.columns[ 'option:a' ].rest ).toBe( 38 );
	} );

	it.each( [
		[ 'the column has others', 5, 9 ],
		[ 'the view has others', 4, 10 ],
	] )(
		'reads the board again when %s by the next part',
		async ( name, columnTotal, total ) => {
			const { result } = await renderPartlyLoaded();
			answer(
				[ [ 3, 5 ] ],
				[ [ 'option:a', columnTotal, [ 3 ] ] ],
				total
			);
			answer( [ [ 7, 0 ] ], [ [ 'option:a', 1, [ 7 ] ] ], total );
			await act( () => result.current.loadMore( 'option:a' ) );

			await waitFor( () => expect( ids( result ) ).toEqual( [ 7 ] ) );
		}
	);

	it( 'keeps what it has when a part fails', async () => {
		const { result } = await renderPartlyLoaded();
		apiFetch.mockRejectedValueOnce( new Error( 'nope' ) );
		await act( () => result.current.loadMore( 'option:a' ) );

		expect( result.current.partsFailed ).toEqual( [ 'option:a' ] );
		expect( result.current.partsLoading ).toEqual( [] );
		expect( ids( result ) ).toEqual( [ 1, 2 ] );
	} );
} );
