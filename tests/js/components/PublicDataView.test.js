import { act, fireEvent, render, screen } from '@testing-library/react';
import { DataViews as mockDataViews } from '@wordpress/dataviews/wp';

import { DEFAULT_GRID_PREVIEW_SIZE } from '../../../src/components/dataViewAdapter';

const mockFilterSortAndPaginate = jest.fn();

jest.mock( '@wordpress/dataviews/wp', () => {
	const MockDataViews = jest.fn( ( { data = [], children } ) => (
		<div data-testid="dataviews">
			{ children }
			{ data.map( ( item ) => (
				<span key={ item.id }>{ item.title?.rendered }</span>
			) ) }
		</div>
	) );
	MockDataViews.Layout = () => <div data-testid="dataviews-layout" />;
	MockDataViews.Pagination = () => <div data-testid="dataviews-pagination" />;

	return {
		DataViews: MockDataViews,
		filterSortAndPaginate: ( ...args ) =>
			mockFilterSortAndPaginate( ...args ),
	};
} );

jest.mock( '../../../src/utils/siteDay', () => ( {
	...jest.requireActual( '../../../src/utils/siteDay' ),
	siteToday: () => '2026-12-10',
} ) );
jest.mock( '../../../src/hooks/usePublicRows', () => ( {
	__esModule: true,
	default: jest.fn(),
	isPublicSortSupported: jest.fn( ( sort, fields = [] ) => {
		if ( ! sort?.field || sort.field === 'manual' ) {
			return true;
		}
		if ( [ 'title', 'created_at', 'modified_at' ].includes( sort.field ) ) {
			return true;
		}

		const match = /^field-(\d+)$/.exec( sort.field );
		if ( ! match ) {
			return false;
		}

		const fieldId = Number( match[ 1 ] );
		const field = fields.find( ( candidate ) => candidate?.id === fieldId );
		return [
			'text',
			'email',
			'url',
			'number',
			'date',
			'datetime',
			'checkbox',
			'select',
		].includes( field?.type );
	} ),
} ) );

import PublicDataView, {
	PublicDataViews,
	PublicDataViewErrorBoundary,
	normalizePublicView,
} from '../../../src/components/PublicDataView';
import usePublicRows from '../../../src/hooks/usePublicRows';

const rows = [
	{ id: 3, title: { rendered: 'Gamma Manual' }, meta: {} },
	{ id: 1, title: { rendered: 'Alpha Manual' }, meta: {} },
	{ id: 2, title: { rendered: 'Beta Manual' }, meta: {} },
];

const fieldDefs = [
	{
		id: 11,
		label: 'Priority',
		type: 'text',
		options: null,
	},
];

function defaultDataViewsImplementation( { data = [], children } ) {
	return (
		<div data-testid="dataviews">
			{ children }
			{ data.map( ( item ) => (
				<span key={ item.id }>{ item.title?.rendered }</span>
			) ) }
		</div>
	);
}

function renderVisibleFieldCells( { data = [], fields = [], view = {} } ) {
	const fieldIds =
		Array.isArray( view.fields ) && view.fields.length > 0
			? view.fields
			: fields.map( ( field ) => field.id );

	return (
		<div data-testid="dataviews">
			{ data.map( ( item ) =>
				fieldIds.map( ( fieldId ) => {
					const field = fields.find(
						( candidate ) => candidate.id === fieldId
					);
					if ( ! field ) {
						return null;
					}
					return (
						<div key={ `${ item.id }-${ field.id }` }>
							{ field.render( { item } ) }
						</div>
					);
				} )
			) }
		</div>
	);
}

function renderPublicDataView( view, rowsInit = { mode: 'all' } ) {
	return render( <PublicDataView rows={ rowsInit } view={ view } /> );
}

beforeEach( () => {
	mockDataViews.mockClear();
	mockDataViews.mockImplementation( defaultDataViewsImplementation );
	mockFilterSortAndPaginate.mockReset();
	mockFilterSortAndPaginate.mockImplementation( ( data ) => ( {
		data: Array.isArray( data ) ? data : [],
		paginationInfo: { totalItems: data?.length ?? 0, totalPages: 1 },
	} ) );
	usePublicRows.mockReset();
	usePublicRows.mockReturnValue( {
		data: rows,
		fields: fieldDefs,
		isLoading: false,
	} );
} );

describe( 'normalizePublicView', () => {
	it( 'coerces unsafe public view values into DataViews-safe shapes', () => {
		const view = normalizePublicView( {
			type: 'grid',
			fields: null,
			filters: null,
			sort: { field: '', direction: 'sideways' },
			layout: { badgeFields: { invalid: true }, styles: 'wide' },
			layoutByType: 'bad',
			fieldsByType: { grid: 'field-11', list: null },
		} );

		expect( view.type ).toBe( 'grid' );
		expect( view.fields ).toEqual( [] );
		expect( view.filters ).toEqual( [] );
		expect( view.sort ).toBeNull();
		expect( view.layout.badgeFields ).toBeUndefined();
		expect( view.layout.styles ).toBeUndefined();
		expect( view.layoutByType ).toEqual( {
			table: { density: 'compact' },
			grid: { previewSize: DEFAULT_GRID_PREVIEW_SIZE },
			list: {},
			board: { previewSize: DEFAULT_GRID_PREVIEW_SIZE },
			calendar: { previewSize: DEFAULT_GRID_PREVIEW_SIZE },
			timeline: { previewSize: DEFAULT_GRID_PREVIEW_SIZE },
		} );
		expect( view.fieldsByType ).toEqual( {
			grid: [],
			list: [],
			board: [],
			calendar: [],
			timeline: [],
		} );
	} );

	it( 'preserves public grid layout settings', () => {
		const view = normalizePublicView( {
			type: 'grid',
			layout: { previewSize: 430, density: 'comfortable' },
			layoutByType: {
				grid: { previewSize: 430, density: 'comfortable' },
			},
		} );

		expect( view.layout ).toEqual( {
			previewSize: 430,
			density: 'comfortable',
		} );
		expect( view.layoutByType.grid ).toEqual( {
			previewSize: 430,
			density: 'comfortable',
		} );
	} );

	it( 'drops unsupported DataViews infinite-scroll state from public views', () => {
		const view = normalizePublicView( {
			type: 'list',
			infiniteScrollEnabled: true,
			startPosition: 26,
		} );

		expect( view.infiniteScrollEnabled ).toBeUndefined();
		expect( view.startPosition ).toBeUndefined();
	} );
} );

describe( 'PublicDataView', () => {
	it.each( [
		[ 'null fields', { type: 'table', fields: null, sort: null } ],
		[ 'missing fields', { type: 'table', sort: null } ],
		[
			'invalid buckets',
			{
				type: 'list',
				fields: [ 'title' ],
				fieldsByType: { grid: null, list: 'field-11' },
				layoutByType: 'bad',
				filters: null,
				sort: null,
			},
		],
	] )( 'renders DataViews when the saved view has %s', ( _label, view ) => {
		renderPublicDataView( view );

		expect( screen.getByTestId( 'dataviews' ) ).toBeInTheDocument();

		const dataViewsView = mockDataViews.mock.calls.at( -1 )[ 0 ].view;
		expect( Array.isArray( dataViewsView.fields ) ).toBe( true );
		expect( Array.isArray( dataViewsView.filters ) ).toBe( true );
	} );

	it( 'leaves card previews out of the columns of a view without saved fields', () => {
		usePublicRows.mockReturnValue( {
			data: rows,
			fields: [
				...fieldDefs,
				{ id: 12, label: 'Scans', type: 'files', options: null },
			],
			isLoading: false,
		} );

		renderPublicDataView( { type: 'table', fields: [], sort: null } );

		const columns = mockDataViews.mock.calls.at( -1 )[ 0 ].view.fields;
		expect( columns ).toEqual(
			expect.arrayContaining( [ 'field-11', 'field-12' ] )
		);
		expect( columns ).not.toContain( 'cover' );
		expect( columns ).not.toContain( 'preview-field-12' );
	} );

	it( 'shows the page the server cut as it came, and asks for the next one', () => {
		const rowsInit = { mode: 'pages', url: '/rows', query: {} };
		usePublicRows.mockReturnValue( {
			data: rows,
			fields: fieldDefs,
			paginationInfo: { totalItems: 60, totalPages: 3 },
			isLoading: false,
		} );

		renderPublicDataView(
			{
				type: 'table',
				fields: [ 'title' ],
				search: 'needle',
				filters: [
					{ field: 'field-11', operator: 'contains', value: 'x' },
				],
			},
			rowsInit
		);

		expect( usePublicRows ).toHaveBeenLastCalledWith( rowsInit, 1 );
		expect( mockFilterSortAndPaginate ).not.toHaveBeenCalled();
		const props = mockDataViews.mock.calls.at( -1 )[ 0 ];
		expect( props.data ).toBe( rows );
		expect( props.paginationInfo ).toEqual( {
			totalItems: 60,
			totalPages: 3,
		} );

		act( () => props.onChangeView( { ...props.view, page: 2 } ) );
		expect( usePublicRows ).toHaveBeenLastCalledWith( rowsInit, 2 );
	} );

	it( 'renders only the read-only layout and pagination', () => {
		renderPublicDataView( {
			type: 'table',
			fields: [ 'title' ],
			filters: [],
		} );

		expect( screen.getByTestId( 'dataviews-layout' ) ).toBeInTheDocument();
		expect(
			screen.getByTestId( 'dataviews-pagination' )
		).toBeInTheDocument();
	} );

	it( 'renders a saved board as read-only columns', () => {
		usePublicRows.mockReturnValue( {
			data: [
				{
					id: 1,
					title: { rendered: 'Write spec' },
					meta: { 'field-12': 'Doing' },
				},
				{
					id: 2,
					title: { rendered: 'Ship it' },
					meta: { 'field-12': 'Done' },
				},
			],
			fields: [
				{
					id: 12,
					label: 'Status',
					type: 'select',
					statusGroups: true,
					options: JSON.stringify( [
						{ value: 'Todo', label: 'Todo', group: 'todo' },
						{
							value: 'Doing',
							label: 'Doing',
							group: 'in_progress',
						},
						{ value: 'Done', label: 'Done', group: 'done' },
					] ),
				},
			],
			isLoading: false,
		} );

		renderPublicDataView( {
			type: 'board',
			layout: { groupField: 'field-12', statusColumns: 'groups' },
		} );

		expect( mockDataViews ).not.toHaveBeenCalled();
		expect(
			screen
				.getAllByRole( 'region' )
				.map( ( region ) => region.getAttribute( 'aria-label' ) )
		).toEqual( [ 'To-do', 'In progress', 'Done' ] );
		expect(
			screen.getByRole( 'region', { name: 'In progress' } )
		).toHaveTextContent( 'Write spec' );
		expect( screen.queryByRole( 'button' ) ).toBeNull();
	} );

	it( 'renders a saved calendar without moving or creating', () => {
		usePublicRows.mockReturnValue( {
			data: [
				{
					id: 1,
					title: { rendered: 'Launch' },
					meta: { 'field-12': '2026-12-08/2026-12-09' },
				},
			],
			fields: [ { id: 12, label: 'Due', type: 'date' } ],
			isLoading: false,
		} );

		renderPublicDataView( {
			type: 'calendar',
			layout: { dateField: 'field-12' },
		} );

		expect( mockDataViews ).not.toHaveBeenCalled();
		expect(
			screen.getByRole( 'heading', { name: 'December 2026' } )
		).toBeInTheDocument();
		expect( screen.getByText( 'Launch' ) ).toBeInTheDocument();
		expect(
			screen.getByText( 'Tuesday, December 8 to Wednesday, December 9' )
		).toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: /^Move:|^New document/ } )
		).toBeNull();
	} );

	it( 'renders a saved timeline in its groups without moving rows', () => {
		usePublicRows.mockReturnValue( {
			data: [
				{
					id: 1,
					title: { rendered: 'Launch' },
					meta: {
						'field-12': '2026-12-08/2026-12-20',
						'field-13': 'Planned',
					},
				},
			],
			fields: [
				{ id: 12, label: 'Dates', type: 'date' },
				{
					id: 13,
					label: 'Stage',
					type: 'select',
					options: JSON.stringify( [
						{ value: 'Planned', label: 'Planned' },
					] ),
				},
			],
			isLoading: false,
		} );

		renderPublicDataView( {
			type: 'timeline',
			layout: { dateField: 'field-12' },
			groupBy: { field: 'field-13', direction: 'asc' },
		} );

		expect( mockDataViews ).not.toHaveBeenCalled();
		const planned = screen.getByRole( 'region', { name: 'Planned' } );
		expect( planned ).toHaveTextContent( 'Launch' );
		expect(
			screen.getByText( 'December 8, 2026 to December 20, 2026' )
		).toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: /^Move|^New$/ } )
		).toBeNull();
	} );

	it( 'shows a calendar by a property it can’t place as a grid', () => {
		usePublicRows.mockReturnValue( {
			data: [],
			fields: [
				{ id: 12, label: 'Due', type: 'date' },
				{ id: 13, label: 'Latest due', type: 'rollup' },
			],
			isLoading: false,
		} );

		renderPublicDataView( {
			type: 'calendar',
			layout: { dateField: 'field-13' },
		} );

		expect( mockDataViews.mock.calls.at( -1 )[ 0 ].view.type ).toBe(
			'grid'
		);
	} );

	it( 'draws the collection’s dependencies on a saved timeline', () => {
		usePublicRows.mockReturnValue( {
			data: [
				{
					id: 1,
					title: { rendered: 'Design' },
					meta: { 'field-12': '2026-12-01/2026-12-04' },
				},
				{
					id: 2,
					title: { rendered: 'Launch' },
					meta: {
						'field-12': '2026-12-08/2026-12-20',
						'field-14': [ { id: 1, title: { raw: 'Design' } } ],
					},
				},
			],
			fields: [
				{ id: 12, label: 'Dates', type: 'date' },
				{ id: 14, label: 'Blocked by', type: 'relation' },
			],
			isLoading: false,
		} );
		const view = { type: 'timeline', layout: { dateField: 'field-12' } };
		const { rerender } = render(
			<PublicDataView
				rows={ { mode: 'all' } }
				view={ view }
				dependencyFieldId="field-14"
			/>
		);

		expect(
			document.querySelectorAll( '.cortext-timeline__arrow' )
		).toHaveLength( 1 );
		expect(
			screen.getByText( /Blocked by: Design\./ )
		).toBeInTheDocument();
		// Visitors can't change them.
		expect(
			document.querySelector( '.cortext-timeline__arrow-target' )
		).toBeNull();

		// A view that hides them still says what each document waits on.
		rerender(
			<PublicDataView
				key="hidden"
				rows={ { mode: 'all' } }
				view={ {
					...view,
					layout: { ...view.layout, dependencies: false },
				} }
				dependencyFieldId="field-14"
			/>
		);
		expect(
			document.querySelectorAll( '.cortext-timeline__arrow' )
		).toHaveLength( 0 );
		expect(
			screen.getByText( /Blocked by: Design\./ )
		).toBeInTheDocument();
	} );

	it( 'shows a board with nothing to group by as a grid', () => {
		renderPublicDataView( {
			type: 'board',
			layout: { groupField: 'field-99' },
		} );

		expect( screen.queryByRole( 'region' ) ).toBeNull();
		expect( mockDataViews.mock.calls.at( -1 )[ 0 ].view.type ).toBe(
			'grid'
		);
		expect( screen.getByText( 'Alpha Manual' ) ).toBeInTheDocument();
	} );

	it( 'passes nested layout defaults to DataViews 18', () => {
		renderPublicDataView( {
			type: 'table',
			fields: [ 'title' ],
			filters: [],
		} );

		expect( mockDataViews.mock.calls.at( -1 )[ 0 ].defaultLayouts ).toEqual(
			{
				table: { layout: { density: 'compact' } },
				grid: { layout: { previewSize: DEFAULT_GRID_PREVIEW_SIZE } },
				list: {},
			}
		);
	} );

	it( 'passes a saved grid density to DataViews', () => {
		renderPublicDataView( {
			type: 'grid',
			fields: [],
			filters: [],
			layout: { previewSize: 290, density: 'comfortable' },
			layoutByType: {
				grid: { previewSize: 290, density: 'comfortable' },
			},
		} );

		expect( mockDataViews.mock.calls.at( -1 )[ 0 ].view.layout ).toEqual( {
			previewSize: 290,
			density: 'comfortable',
		} );
	} );

	it( 'does not apply editor title-column widths to an unsized public table', () => {
		renderPublicDataView( {
			type: 'table',
			fields: [ 'title' ],
			filters: [],
			layout: { density: 'compact' },
		} );

		expect( mockDataViews.mock.calls.at( -1 )[ 0 ].view.layout ).toEqual( {
			density: 'compact',
		} );
	} );

	it( 'preserves an explicitly saved public title-column width', () => {
		renderPublicDataView( {
			type: 'table',
			fields: [ 'title' ],
			filters: [],
			layout: {
				density: 'compact',
				styles: { title: { width: 240 } },
			},
		} );

		expect(
			mockDataViews.mock.calls.at( -1 )[ 0 ].view.layout.styles.title
		).toEqual( { width: 240 } );
	} );

	it( 'keeps REST row order when the saved public view uses manual sort', () => {
		renderPublicDataView( {
			type: 'table',
			fields: [ 'title' ],
			sort: { field: 'manual', direction: 'asc' },
			filters: [],
			page: 1,
			perPage: 25,
		} );

		expect( mockFilterSortAndPaginate ).toHaveBeenCalledWith(
			rows,
			expect.objectContaining( { sort: null } ),
			expect.any( Array )
		);
		expect(
			mockDataViews.mock.calls
				.at( -1 )[ 0 ]
				.data.map( ( item ) => item.title.rendered )
		).toEqual( [ 'Gamma Manual', 'Alpha Manual', 'Beta Manual' ] );
	} );

	it( 'passes migrated grouping to the public client pipeline', () => {
		renderPublicDataView( {
			type: 'grid',
			fields: [ 'title', 'field-11' ],
			fieldsByType: { grid: [ 'field-11' ], list: [] },
			groupByField: 'field-11',
			filters: [],
			page: 1,
			perPage: 2,
		} );

		const queryView = mockFilterSortAndPaginate.mock.calls.at( -1 )[ 1 ];
		expect( queryView.groupBy ).toEqual( {
			field: 'field-11',
			direction: 'asc',
		} );
		expect( queryView.groupByField ).toBeUndefined();
	} );

	it( 'keeps supported public sort for REST and disables local sorting', () => {
		usePublicRows.mockReturnValue( {
			data: [
				{
					id: 20,
					title: { rendered: 'Later author' },
					meta: { 'field-33': 1972 },
				},
				{
					id: 21,
					title: { rendered: 'Earlier author' },
					meta: { 'field-33': 1882 },
				},
			],
			fields: [
				{
					id: 33,
					label: 'Born',
					type: 'number',
					options: null,
				},
			],
			isLoading: false,
		} );

		renderPublicDataView( {
			type: 'table',
			fields: [ 'title', 'field-33' ],
			sort: { field: 'field-33', direction: 'asc' },
			filters: [],
		} );

		expect( mockFilterSortAndPaginate ).toHaveBeenCalledWith(
			expect.any( Array ),
			expect.objectContaining( { sort: null } ),
			expect.any( Array )
		);
		expect( mockDataViews.mock.calls.at( -1 )[ 0 ].view.sort ).toEqual( {
			field: 'field-33',
			direction: 'asc',
		} );
	} );

	it( 'renders public author system fields as plain text', () => {
		mockDataViews.mockImplementation( renderVisibleFieldCells );
		usePublicRows.mockReturnValue( {
			data: [
				{
					id: 10,
					title: { rendered: 'Authored row' },
					created_by: 'Ada Lovelace',
					modified_by: 'Grace Hopper',
					meta: {},
				},
			],
			fields: [],
			isLoading: false,
		} );

		renderPublicDataView( {
			type: 'table',
			fields: [ 'created_by', 'modified_by' ],
			sort: null,
			filters: [],
		} );

		const dataViewFields = mockDataViews.mock.calls.at( -1 )[ 0 ].fields;
		const createdBy = dataViewFields.find(
			( field ) => field.id === 'created_by'
		);
		const modifiedBy = dataViewFields.find(
			( field ) => field.id === 'modified_by'
		);

		expect( createdBy ).toEqual(
			expect.objectContaining( {
				type: 'text',
				enableSorting: false,
			} )
		);
		expect( modifiedBy ).toEqual(
			expect.objectContaining( {
				type: 'text',
				enableSorting: false,
			} )
		);
		expect( screen.getByText( 'Ada Lovelace' ) ).toHaveClass(
			'cortext-cell-readonly'
		);
		expect( screen.getByText( 'Grace Hopper' ) ).toHaveClass(
			'cortext-cell-readonly'
		);
		expect( screen.getByText( 'Ada Lovelace' ).closest( 'a' ) ).toBeNull();
		expect(
			screen.getByText( 'Ada Lovelace' ).closest( '.cortext-chip' )
		).toBeNull();
	} );

	it( 'renders public relation fields as chips that link nowhere without a public page', () => {
		mockDataViews.mockImplementation( renderVisibleFieldCells );
		usePublicRows.mockReturnValue( {
			data: [
				{
					id: 20,
					title: { rendered: 'Kindred' },
					meta: {
						'field-22': [
							{
								id: 99,
								slug: 'octavia-butler',
								title: { rendered: 'Octavia Butler' },
							},
						],
					},
				},
			],
			fields: [
				{
					id: 22,
					label: 'Author',
					type: 'relation',
					options: null,
				},
			],
			isLoading: false,
		} );

		renderPublicDataView( {
			type: 'table',
			fields: [ 'title', 'field-22' ],
			sort: null,
			filters: [],
		} );

		const author = screen.getByText( 'Octavia Butler' );
		const dataViewFields = mockDataViews.mock.calls.at( -1 )[ 0 ].fields;
		const authorField = dataViewFields.find(
			( field ) => field.id === 'field-22'
		);

		expect(
			authorField.getValue( {
				item: {
					meta: {
						'field-22': [
							{
								id: 99,
								title: { rendered: 'Octavia Butler' },
							},
						],
					},
				},
			} )
		).toBe( 'Octavia Butler' );
		// No link to the editor, nor to a page readers can't open.
		expect( author.closest( 'a' ) ).toBeNull();
		expect( author.closest( '.cortext-chip' ) ).toBeNull();
		expect( author.closest( '.cortext-relation-ref' ) ).not.toBeNull();
	} );

	it( 'drops unsupported saved public relation sort before rendering DataViews', () => {
		usePublicRows.mockReturnValue( {
			data: [
				{
					id: 20,
					title: { rendered: 'Kindred' },
					meta: {},
				},
			],
			fields: [
				{
					id: 22,
					label: 'Author',
					type: 'relation',
					options: null,
				},
			],
			isLoading: false,
		} );

		renderPublicDataView( {
			type: 'table',
			fields: [ 'title', 'field-22' ],
			sort: { field: 'field-22', direction: 'asc' },
			filters: [],
		} );

		expect( mockDataViews.mock.calls.at( -1 )[ 0 ].view.sort ).toBeNull();
	} );

	it( 'shows a local fallback when a public DataView render throws', () => {
		function ThrowingDataView() {
			throw new Error( 'DataViews failed' );
		}

		render(
			<PublicDataViewErrorBoundary>
				<ThrowingDataView />
			</PublicDataViewErrorBoundary>
		);

		expect( screen.getByRole( 'status' ) ).toHaveTextContent(
			"Couldn't load this collection view."
		);
		expect( console ).toHaveErrored();
	} );
} );

describe( 'PublicDataViews', () => {
	const tableRows = { mode: 'pages', url: '/rows', query: { per_page: 25 } };
	const gridRows = { mode: 'all', url: '/rows', query: { per_page: 100 } };
	const views = [
		{
			slug: 'default',
			title: 'All books',
			view: { type: 'table' },
			rows: tableRows,
		},
		{
			slug: 'view-1',
			title: 'Covers',
			view: { type: 'grid' },
			rows: gridRows,
		},
	];

	it( 'shows no tabs for a single view', () => {
		render( <PublicDataViews init={ { views: views.slice( 0, 1 ) } } /> );

		expect( screen.queryByRole( 'tablist' ) ).not.toBeInTheDocument();
		expect( usePublicRows ).toHaveBeenLastCalledWith( tableRows, 1 );
	} );

	it( 'opens a page saved with a single view and its rows', () => {
		render(
			<PublicDataViews
				init={ { view: { type: 'table' }, rows: tableRows } }
			/>
		);

		expect( screen.getByTestId( 'dataviews' ) ).toBeInTheDocument();
		expect( usePublicRows ).toHaveBeenLastCalledWith( tableRows, 1 );
	} );

	it( 'opens on the first view and switches to the others', () => {
		render( <PublicDataViews init={ { views } } /> );

		const first = screen.getByRole( 'tab', { name: 'All books' } );
		const second = screen.getByRole( 'tab', { name: 'Covers' } );
		expect( first ).toHaveAttribute( 'aria-selected', 'true' );
		expect( usePublicRows ).toHaveBeenLastCalledWith( tableRows, 1 );
		expect( screen.getByRole( 'tabpanel' ) ).toHaveAttribute(
			'aria-labelledby',
			first.id
		);

		fireEvent.click( second );

		expect( second ).toHaveAttribute( 'aria-selected', 'true' );
		expect( usePublicRows ).toHaveBeenLastCalledWith( gridRows, 1 );
		expect( mockDataViews.mock.calls.at( -1 )[ 0 ].view.type ).toBe(
			'grid'
		);
	} );

	it( 'moves between views with the arrow keys', () => {
		render( <PublicDataViews init={ { views } } /> );

		const first = screen.getByRole( 'tab', { name: 'All books' } );
		first.focus();
		fireEvent.keyDown( first, { key: 'ArrowRight' } );

		const second = screen.getByRole( 'tab', { name: 'Covers' } );
		expect( second ).toHaveAttribute( 'aria-selected', 'true' );
		expect( second ).toHaveFocus();
		expect( first ).toHaveAttribute( 'tabindex', '-1' );

		fireEvent.keyDown( second, { key: 'Home' } );
		expect( first ).toHaveFocus();
	} );
} );
