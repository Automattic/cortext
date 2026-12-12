import {
	DEFAULT_MIN_WIDTH,
	FIELD_HEADER_ICON_CHROME,
	MAX_COLUMN_WIDTH,
	MIN_WIDTHS,
	TITLE_FIELD_ID,
	clampWidth,
	getMinWidth,
	hasFieldHeaderIcon,
	isDefaultVisibleField,
	normalizeView,
	pruneFiltersForFields,
	withColumnOrder,
	withColumnWidth,
	withNewlyVisibleFields,
} from '../../../src/components/dataViewColumns';
import {
	adaptViewForDataViews,
	mergeDataViewsChange,
} from '../../../src/components/dataViewAdapter';

describe( 'getMinWidth', () => {
	it( 'returns the per-type floor for types that need extra room', () => {
		expect( getMinWidth( 'title' ) ).toBe( MIN_WIDTHS.title );
		expect( getMinWidth( 'date' ) ).toBe( MIN_WIDTHS.date );
		expect( getMinWidth( 'datetime' ) ).toBe( MIN_WIDTHS.datetime );
	} );

	it( 'falls back to the default floor for short types', () => {
		expect( getMinWidth( undefined ) ).toBe( DEFAULT_MIN_WIDTH );
		expect( getMinWidth( 'mystery' ) ).toBe( DEFAULT_MIN_WIDTH );
		expect( getMinWidth( 'text' ) ).toBe( DEFAULT_MIN_WIDTH );
		expect( getMinWidth( 'integer' ) ).toBe( DEFAULT_MIN_WIDTH );
		expect( getMinWidth( 'boolean' ) ).toBe( DEFAULT_MIN_WIDTH );
	} );

	it( 'uses a compact default floor', () => {
		expect( DEFAULT_MIN_WIDTH ).toBe( 32 );
	} );

	it( 'adds icon chrome for field headers with icons', () => {
		expect( getMinWidth( 'text', 'field-10' ) ).toBe(
			DEFAULT_MIN_WIDTH + FIELD_HEADER_ICON_CHROME
		);
		expect( getMinWidth( 'date', 'field-10' ) ).toBe(
			MIN_WIDTHS.date + FIELD_HEADER_ICON_CHROME
		);
		expect( getMinWidth( 'date', 'created_at' ) ).toBe(
			MIN_WIDTHS.date + FIELD_HEADER_ICON_CHROME
		);
		expect( getMinWidth( 'title', TITLE_FIELD_ID ) ).toBe(
			MIN_WIDTHS.title
		);
	} );
} );

describe( 'hasFieldHeaderIcon', () => {
	it( 'matches custom fields and icon-bearing system fields', () => {
		expect( hasFieldHeaderIcon( 'field-10' ) ).toBe( true );
		expect( hasFieldHeaderIcon( 'created_at' ) ).toBe( true );
		expect( hasFieldHeaderIcon( 'modified_by' ) ).toBe( true );
		expect( hasFieldHeaderIcon( TITLE_FIELD_ID ) ).toBe( false );
		expect( hasFieldHeaderIcon( undefined ) ).toBe( false );
	} );
} );

describe( 'clampWidth', () => {
	it( 'clamps below-min widths up to the per-type floor', () => {
		expect( clampWidth( 10, 'text' ) ).toBe( DEFAULT_MIN_WIDTH );
		expect( clampWidth( 10, 'title' ) ).toBe( MIN_WIDTHS.title );
	} );

	it( 'clamps above-max widths down to the cap', () => {
		expect( clampWidth( 9999, 'text' ) ).toBe( MAX_COLUMN_WIDTH );
	} );

	it( 'rounds to a whole pixel', () => {
		expect( clampWidth( 240.6, 'text' ) ).toBe( 241 );
	} );

	it( 'falls back to the per-type floor for non-finite values', () => {
		expect( clampWidth( NaN, 'boolean' ) ).toBe( DEFAULT_MIN_WIDTH );
		expect( clampWidth( null, 'title' ) ).toBe( MIN_WIDTHS.title );
	} );

	it( 'uses the default floor when no type is provided', () => {
		expect( clampWidth( 10 ) ).toBe( DEFAULT_MIN_WIDTH );
	} );

	it( 'includes header icon chrome in the floor for icon-bearing fields', () => {
		expect( clampWidth( 10, 'text', 'field-10' ) ).toBe(
			DEFAULT_MIN_WIDTH + FIELD_HEADER_ICON_CHROME
		);
		expect( clampWidth( 10, 'datetime', 'created_at' ) ).toBe(
			MIN_WIDTHS.datetime + FIELD_HEADER_ICON_CHROME
		);
	} );
} );

describe( 'isDefaultVisibleField', () => {
	it( 'shows editable fields and user-created read-only fields', () => {
		expect( isDefaultVisibleField( { id: 'title', editable: true } ) ).toBe(
			true
		);
		expect(
			isDefaultVisibleField( {
				id: 'field-10',
				recordId: 10,
				editable: false,
				cortextType: 'rollup',
			} )
		).toBe( true );
	} );

	it( 'keeps system fields hidden by default', () => {
		expect(
			isDefaultVisibleField( {
				id: 'created_at',
				editable: false,
			} )
		).toBe( false );
	} );
} );

describe( 'pruneFiltersForFields', () => {
	it( 'preserves grouped filters when every descendant field is valid', () => {
		const filters = [
			{
				relation: 'OR',
				filters: [
					{ field: 'title', operator: 'contains', value: 'A' },
					{ field: 'field-1', operator: 'is', value: 'open' },
				],
			},
		];

		expect(
			pruneFiltersForFields(
				filters,
				new Set( [ TITLE_FIELD_ID, 'field-1' ] )
			)
		).toBe( filters );
	} );

	it( 'prunes stale leaves inside groups without dropping the whole group', () => {
		const filters = [
			{
				relation: 'AND',
				filters: [
					{ field: 'field-1', operator: 'is', value: 'open' },
					{ field: 'field-deleted', operator: 'is', value: 'gone' },
				],
			},
		];

		expect(
			pruneFiltersForFields(
				filters,
				new Set( [ TITLE_FIELD_ID, 'field-1' ] )
			)
		).toEqual( [
			{
				relation: 'AND',
				filters: [
					{ field: 'field-1', operator: 'is', value: 'open' },
				],
			},
		] );
	} );

	it( 'drops groups that have no valid descendants', () => {
		const filters = [
			{
				relation: 'OR',
				filters: [
					{ field: 'field-deleted', operator: 'is', value: 'gone' },
				],
			},
		];

		expect(
			pruneFiltersForFields(
				filters,
				new Set( [ TITLE_FIELD_ID, 'field-1' ] )
			)
		).toEqual( [] );
	} );
} );

// The keys `Importer::view_hash` reads.
const IMPORTED_VIEW_KEYS = [
	'type',
	'fields',
	'fieldsByType',
	'sort',
	'filters',
	'groupBy',
	'mediaField',
];

describe( 'normalizeView', () => {
	const baseView = () => ( {
		type: 'table',
		fields: [ TITLE_FIELD_ID, 'field-1', 'field-2' ],
		sort: null,
		filters: [],
		layout: { density: 'compact' },
	} );

	it( 'returns the same reference when nothing changes', () => {
		const view = baseView();
		const next = normalizeView(
			view,
			new Set( [ TITLE_FIELD_ID, 'field-1', 'field-2' ] )
		);
		expect( next ).toBe( view );
	} );

	// `Importer::apply_views` hashes the views it writes to tell later whether
	// each changed in Cortext, so opening the collection mustn't rewrite it.
	it.each( [
		[
			'table',
			{
				type: 'table',
				fields: [ TITLE_FIELD_ID, 'field-1', 'field-2' ],
				groupBy: { field: 'field-1', direction: 'asc' },
				layout: {
					density: 'compact',
					styles: { 'field-2': { width: 120 } },
				},
				layoutByType: {
					table: {
						density: 'compact',
						styles: { 'field-2': { width: 120 } },
					},
					grid: { previewSize: 230 },
					list: {},
				},
				fieldsByType: {
					grid: [],
					list: [],
					board: [],
					calendar: [],
					timeline: [],
				},
			},
		],
		[
			'grid',
			{
				type: 'grid',
				fields: [ TITLE_FIELD_ID, 'field-1', 'field-2' ],
				mediaField: 'cover',
				layout: { previewSize: 230 },
				layoutByType: {
					table: { density: 'compact' },
					grid: { previewSize: 230 },
					list: {},
				},
				fieldsByType: {
					grid: [ 'field-2' ],
					list: [],
					board: [],
					calendar: [],
					timeline: [],
				},
			},
		],
		[
			'board',
			{
				type: 'board',
				fields: [ TITLE_FIELD_ID, 'field-1', 'field-2' ],
				mediaField: 'cover',
				layout: {
					previewSize: 230,
					groupField: 'field-1',
					statusColumns: 'groups',
				},
				layoutByType: {
					table: { density: 'compact' },
					grid: { previewSize: 230 },
					list: {},
					board: {
						previewSize: 230,
						groupField: 'field-1',
						statusColumns: 'groups',
					},
				},
				fieldsByType: {
					grid: [],
					list: [],
					board: [ 'field-2' ],
					calendar: [],
					timeline: [],
				},
			},
		],
		[
			'grid with a files preview',
			{
				type: 'grid',
				fields: [ TITLE_FIELD_ID, 'field-1', 'field-2' ],
				mediaField: 'preview-field-2',
				layout: { previewSize: 230 },
				layoutByType: {
					table: { density: 'compact' },
					grid: { previewSize: 230 },
					list: {},
				},
				fieldsByType: {
					grid: [ 'field-1' ],
					list: [],
					board: [],
					calendar: [],
					timeline: [],
				},
			},
		],
	] )(
		'keeps the %s view a Notion import writes as it is',
		( _type, settings ) => {
			const view = {
				sort: { field: 'field-2', direction: 'desc' },
				filters: [
					{ field: 'field-1', operator: 'isAny', value: [ 'Done' ] },
				],
				calculations: {},
				perPage: 25,
				page: 1,
				search: '',
				rowDetailMode: 'side',
				...settings,
			};
			const next = normalizeView(
				view,
				new Set( [
					TITLE_FIELD_ID,
					'cover',
					'field-1',
					'field-2',
					'preview-field-2',
				] ),
				{
					fields: [
						{ id: TITLE_FIELD_ID, cortextType: 'title' },
						{ id: 'field-1', cortextType: 'select' },
						{ id: 'field-2', cortextType: 'number' },
					],
				}
			);
			expect( next ).toBe( view );

			// Nor may a change from the toolbar that leaves these settings
			// alone, like the page size.
			const saved = mergeDataViewsChange(
				view,
				adaptViewForDataViews( view )
			);
			for ( const key of IMPORTED_VIEW_KEYS ) {
				expect( saved[ key ] ).toEqual( view[ key ] );
			}
			expect( saved.layout.styles ).toEqual( view.layout.styles );
			// For a board, `Importer::view_hash` also reads its grouping.
			expect( saved.layoutByType.board?.groupField ).toEqual(
				view.layoutByType.board?.groupField
			);
			expect( saved.layoutByType.board?.statusColumns ).toEqual(
				view.layoutByType.board?.statusColumns
			);
		}
	);

	it( 'drops fields whose ids are no longer in the schema', () => {
		const view = baseView();
		const next = normalizeView(
			view,
			new Set( [ TITLE_FIELD_ID, 'field-1' ] )
		);
		expect( next.fields ).toEqual( [ TITLE_FIELD_ID, 'field-1' ] );
	} );

	it( 'drops grouping when its field no longer exists', () => {
		const view = {
			...baseView(),
			groupBy: { field: 'field-removed', direction: 'asc' },
		};
		const next = normalizeView(
			view,
			new Set( [ TITLE_FIELD_ID, 'field-1', 'field-2' ] )
		);

		expect( next.groupBy ).toBeUndefined();
	} );

	it( 'preserves grouping while its field still exists', () => {
		const view = {
			...baseView(),
			groupBy: { field: 'field-2', direction: 'desc' },
		};
		const next = normalizeView(
			view,
			new Set( [ TITLE_FIELD_ID, 'field-1', 'field-2' ] )
		);

		expect( next ).toBe( view );
	} );

	it( 'drops the legacy add-field ghost column', () => {
		const view = {
			...baseView(),
			fields: [ TITLE_FIELD_ID, 'field-1', '__add_field' ],
		};
		const next = normalizeView(
			view,
			new Set( [ TITLE_FIELD_ID, 'field-1' ] )
		);
		expect( next.fields ).toEqual( [ TITLE_FIELD_ID, 'field-1' ] );
	} );

	it( 'prepends the title id when fields filtered it out', () => {
		const view = { ...baseView(), fields: [ 'field-1', 'field-2' ] };
		const next = normalizeView(
			view,
			new Set( [ TITLE_FIELD_ID, 'field-1', 'field-2' ] )
		);
		expect( next.fields[ 0 ] ).toBe( TITLE_FIELD_ID );
	} );

	it( 'can prune fields without forcing the title id', () => {
		const view = { ...baseView(), fields: [ 'field-removed' ] };
		const next = normalizeView(
			view,
			new Set( [ TITLE_FIELD_ID, 'field-1' ] ),
			{ ensureTitle: false }
		);
		expect( next.fields ).toEqual( [] );
	} );

	it( 'prunes layout.styles entries for fields that no longer exist', () => {
		const view = {
			...baseView(),
			layout: {
				density: 'compact',
				styles: {
					'field-1': { width: 200 },
					'field-removed': { width: 200 },
				},
			},
		};
		const next = normalizeView(
			view,
			new Set( [ TITLE_FIELD_ID, 'field-1', 'field-2' ] )
		);
		expect( next.layout.styles ).toEqual( {
			'field-1': { width: 200 },
		} );
	} );

	it( 'clamps persisted widths to the [0, max] range and rejects negatives', () => {
		const view = {
			...baseView(),
			layout: {
				density: 'compact',
				styles: {
					'field-1': { width: -10 },
					'field-2': { width: 9999 },
				},
			},
		};
		const next = normalizeView(
			view,
			new Set( [ TITLE_FIELD_ID, 'field-1', 'field-2' ] )
		);
		expect( next.layout.styles[ 'field-1' ].width ).toBe( 0 );
		expect( next.layout.styles[ 'field-2' ].width ).toBe(
			MAX_COLUMN_WIDTH
		);
	} );

	it( 'preserves CSS string widths supported by DataViews', () => {
		const view = {
			...baseView(),
			layout: {
				density: 'compact',
				styles: {
					'field-1': {
						width: '240px',
						minWidth: '12ch',
						maxWidth: '30rem',
					},
					'field-2': { width: '20ch' },
				},
			},
		};
		const next = normalizeView(
			view,
			new Set( [ TITLE_FIELD_ID, 'field-1', 'field-2' ] )
		);
		expect( next ).toBe( view );
		expect( next.layout.styles[ 'field-1' ] ).toEqual( {
			width: '240px',
			minWidth: '12ch',
			maxWidth: '30rem',
		} );
		expect( next.layout.styles[ 'field-2' ].width ).toBe( '20ch' );
	} );

	it( 'does not rewrite legacy numeric maxWidth values during normalization', () => {
		const view = {
			...baseView(),
			fields: [ TITLE_FIELD_ID, 'field-1' ],
			layout: {
				density: 'compact',
				styles: {
					'field-1': {
						width: 180,
						minWidth: 52,
						maxWidth: 180,
					},
				},
			},
		};
		const next = normalizeView(
			view,
			new Set( [ TITLE_FIELD_ID, 'field-1' ] )
		);
		expect( next ).toBe( view );
	} );

	it( 'preserves layout.density and other layout keys', () => {
		const view = {
			...baseView(),
			layout: { density: 'comfortable', somethingElse: 'keep' },
		};
		const next = normalizeView(
			view,
			new Set( [ TITLE_FIELD_ID, 'field-1' ] )
		);
		expect( next.layout.density ).toBe( 'comfortable' );
		expect( next.layout.somethingElse ).toBe( 'keep' );
	} );

	it( 'drops the styles key entirely when no entries survive', () => {
		const view = {
			...baseView(),
			layout: {
				density: 'compact',
				styles: { 'field-removed': { width: 200 } },
			},
		};
		const next = normalizeView(
			view,
			new Set( [ TITLE_FIELD_ID, 'field-1' ] )
		);
		expect( next.layout.styles ).toBeUndefined();
		expect( next.layout.density ).toBe( 'compact' );
	} );

	it( 'prunes stale display field ids', () => {
		const view = {
			...baseView(),
			titleField: TITLE_FIELD_ID,
			mediaField: 'field-removed',
			descriptionField: 'field-1',
		};
		const next = normalizeView(
			view,
			new Set( [ TITLE_FIELD_ID, 'field-1' ] )
		);

		expect( next.titleField ).toBe( TITLE_FIELD_ID );
		expect( next.descriptionField ).toBe( 'field-1' );
		expect( next.mediaField ).toBeUndefined();
	} );

	it( 'drops stale hidden title state outside table layouts', () => {
		const view = {
			...baseView(),
			type: 'list',
			showTitle: false,
		};
		const next = normalizeView(
			view,
			new Set( [ TITLE_FIELD_ID, 'field-1', 'field-2' ] )
		);

		expect( next.showTitle ).toBeUndefined();
	} );

	it( 'drops unsupported DataViews infinite-scroll state from saved views', () => {
		const view = {
			...baseView(),
			type: 'grid',
			infiniteScrollEnabled: true,
			startPosition: 26,
		};
		const next = normalizeView(
			view,
			new Set( [ TITLE_FIELD_ID, 'field-1', 'field-2' ] )
		);

		expect( next.infiniteScrollEnabled ).toBeUndefined();
		expect( next.startPosition ).toBeUndefined();
	} );

	it( 'prunes stale grid badge fields', () => {
		const view = {
			...baseView(),
			type: 'grid',
			layout: {
				previewSize: 290,
				badgeFields: [ 'field-1', 'field-removed' ],
			},
		};
		const next = normalizeView(
			view,
			new Set( [ TITLE_FIELD_ID, 'field-1' ] )
		);

		expect( next.layout ).toEqual( {
			previewSize: 290,
			badgeFields: [ 'field-1' ],
		} );
	} );

	it( 'prunes stale fields from layoutByType buckets', () => {
		const view = {
			...baseView(),
			layoutByType: {
				table: {
					density: 'compact',
					styles: {
						'field-1': { width: 200 },
						'field-removed': { width: 240 },
					},
				},
				grid: {
					previewSize: 290,
					badgeFields: [ 'field-1', 'field-removed' ],
				},
				list: {},
				gallery: { something: 'ignored' },
			},
		};
		const next = normalizeView(
			view,
			new Set( [ TITLE_FIELD_ID, 'field-1' ] )
		);

		expect( next.layoutByType ).toEqual( {
			table: {
				density: 'compact',
				styles: {
					'field-1': { width: 200 },
				},
			},
			grid: {
				previewSize: 290,
				badgeFields: [ 'field-1' ],
			},
			list: {},
		} );
	} );

	it( 'drops a board grouping by a removed property', () => {
		const view = {
			...baseView(),
			layoutByType: {
				board: { groupField: 'field-removed', statusColumns: 'groups' },
			},
		};
		const next = normalizeView(
			view,
			new Set( [ TITLE_FIELD_ID, 'field-1' ] )
		);

		expect( next.layoutByType ).toEqual( {
			board: { statusColumns: 'groups' },
		} );
	} );

	it( 'drops a calendar date that was removed', () => {
		const view = {
			...baseView(),
			layoutByType: {
				calendar: { dateField: 'field-removed', scale: 'week' },
			},
		};
		const next = normalizeView(
			view,
			new Set( [ TITLE_FIELD_ID, 'field-1' ] )
		);

		expect( next.layoutByType ).toEqual( {
			calendar: { scale: 'week' },
		} );
	} );

	it( 'drops a color property that was removed', () => {
		const view = {
			...baseView(),
			layoutByType: {
				calendar: { colorField: 'field-removed' },
			},
		};
		const next = normalizeView(
			view,
			new Set( [ TITLE_FIELD_ID, 'field-1' ] )
		);

		expect( next.layoutByType ).toEqual( { calendar: {} } );
	} );

	it( 'drops a timeline end that was removed', () => {
		const view = {
			...baseView(),
			layoutByType: {
				timeline: { dateField: 'field-1', endField: 'field-removed' },
			},
		};
		const next = normalizeView(
			view,
			new Set( [ TITLE_FIELD_ID, 'field-1' ] )
		);

		expect( next.layoutByType ).toEqual( {
			timeline: { dateField: 'field-1' },
		} );
	} );

	it( 'prunes stale fields from fieldsByType buckets', () => {
		const view = {
			...baseView(),
			fieldsByType: {
				grid: [ 'field-1', TITLE_FIELD_ID, 'field-removed', 'field-1' ],
				list: [ 'field-removed' ],
				table: [ 'field-1' ],
			},
		};
		const next = normalizeView(
			view,
			new Set( [ TITLE_FIELD_ID, 'field-1' ] )
		);

		expect( next.fieldsByType ).toEqual( {
			grid: [ 'field-1' ],
			list: [],
		} );
	} );

	it( 'drops sort, filters, and grouping that reference removed fields', () => {
		const view = {
			...baseView(),
			sort: { field: 'field-removed', direction: 'asc' },
			filters: [
				{ field: 'field-1', operator: 'is', value: 'keep' },
				{ field: 'field-removed', operator: 'is', value: 'drop' },
			],
			groupByField: 'field-removed',
			groupBy: { field: 'field-removed' },
		};
		const next = normalizeView(
			view,
			new Set( [ TITLE_FIELD_ID, 'field-1' ] )
		);

		expect( next.sort ).toBeNull();
		expect( next.filters ).toEqual( [
			{ field: 'field-1', operator: 'is', value: 'keep' },
		] );
		expect( next.groupByField ).toBeUndefined();
		expect( next.groupBy ).toBeUndefined();
	} );

	it( 'drops a sort on a property that can no longer be sorted', () => {
		const view = {
			...baseView(),
			sort: { field: 'field-1', direction: 'asc' },
		};
		const fields = [
			{ id: TITLE_FIELD_ID },
			{ id: 'field-1', enableSorting: false },
		];

		const next = normalizeView(
			view,
			new Set( fields.map( ( field ) => field.id ) ),
			{ fields }
		);

		expect( next.sort ).toBeNull();
	} );

	it( 'preserves sort, filters, grouping, and row detail mode for live fields', () => {
		const view = {
			...baseView(),
			sort: { field: 'field-1', direction: 'asc' },
			filters: [ { field: 'field-1', operator: 'is', value: 'keep' } ],
			groupByField: 'field-1',
			groupBy: { field: 'field-1' },
			rowDetailMode: 'modal',
		};
		const next = normalizeView(
			view,
			new Set( [ TITLE_FIELD_ID, 'field-1', 'field-2' ] )
		);
		expect( next ).toBe( view );
		expect( next.rowDetailMode ).toBe( 'modal' );
	} );

	it( 'keeps calculations for hidden fields that still exist', () => {
		const view = {
			...baseView(),
			fields: [ TITLE_FIELD_ID ],
			calculations: { 'field-1': 'sum' },
		};
		const next = normalizeView(
			view,
			new Set( [ TITLE_FIELD_ID, 'field-1' ] ),
			{
				fields: [
					{ id: TITLE_FIELD_ID, cortextType: 'title' },
					{ id: 'field-1', cortextType: 'number' },
				],
			}
		);
		expect( next.calculations ).toEqual( { 'field-1': 'sum' } );
	} );

	it( 'prunes calculations for removed, ghost, and disallowed fields', () => {
		const view = {
			...baseView(),
			calculations: {
				'field-1': 'sum',
				'field-2': 'max',
				'field-removed': 'count',
				__add_field: 'count',
			},
		};
		const next = normalizeView(
			view,
			new Set( [ TITLE_FIELD_ID, 'field-1', 'field-2' ] ),
			{
				fields: [
					{ id: TITLE_FIELD_ID, cortextType: 'title' },
					{ id: 'field-1', cortextType: 'text' },
					{ id: 'field-2', cortextType: 'number' },
				],
			}
		);
		expect( next.calculations ).toEqual( { 'field-2': 'max' } );
	} );
} );

describe( 'withNewlyVisibleFields', () => {
	const fields = [
		{ id: TITLE_FIELD_ID, editable: true },
		{ id: 'field-1', recordId: 1, editable: true },
		{ id: 'field-99', recordId: 99, editable: true },
		{ id: 'field-2', recordId: 2, editable: true },
	];
	const known = new Set( [ TITLE_FIELD_ID, 'field-1', 'field-2' ] );

	it( 'puts fields created from Add field at the end', () => {
		const view = { fields: [ TITLE_FIELD_ID, 'field-1', 'field-2' ] };
		const next = withNewlyVisibleFields( view, fields, known, 'field-99' );
		expect( next.fields ).toEqual( [
			TITLE_FIELD_ID,
			'field-1',
			'field-2',
			'field-99',
		] );
	} );

	it( 'keeps other schema additions near their schema neighbors', () => {
		const view = { fields: [ TITLE_FIELD_ID, 'field-1', 'field-2' ] };
		const next = withNewlyVisibleFields( view, fields, known );
		expect( next.fields ).toEqual( [
			TITLE_FIELD_ID,
			'field-1',
			'field-99',
			'field-2',
		] );
	} );

	it( 'leaves first-render saved views alone', () => {
		const view = { fields: [ TITLE_FIELD_ID, 'field-1', 'field-2' ] };
		expect( withNewlyVisibleFields( view, fields, null, 'field-99' ) ).toBe(
			view
		);
	} );
} );

describe( 'withColumnWidth', () => {
	it( 'stores the clamped width and type minimum without capping future resizes', () => {
		const view = { layout: { density: 'compact' } };
		const next = withColumnWidth( view, 'field-1', 220, 'text' );
		expect( next.layout.styles[ 'field-1' ] ).toEqual( {
			width: 220,
			minWidth: DEFAULT_MIN_WIDTH + FIELD_HEADER_ICON_CHROME,
			maxWidth: MAX_COLUMN_WIDTH,
		} );
	} );

	it( 'lets short-content columns commit a smaller width than the title', () => {
		const view = { layout: { density: 'compact' } };
		const text = withColumnWidth( view, 'field-t', 10, 'text' );
		const title = withColumnWidth( view, TITLE_FIELD_ID, 10, 'title' );
		expect( text.layout.styles[ 'field-t' ].width ).toBeLessThan(
			title.layout.styles[ TITLE_FIELD_ID ].width
		);
		expect( text.layout.styles[ 'field-t' ].width ).toBe(
			DEFAULT_MIN_WIDTH + FIELD_HEADER_ICON_CHROME
		);
	} );

	it( 'preserves layout.density and existing styles for other fields', () => {
		const view = {
			layout: {
				density: 'compact',
				styles: { 'field-other': { width: 160 } },
			},
		};
		const next = withColumnWidth( view, 'field-1', 220, 'text' );
		expect( next.layout.density ).toBe( 'compact' );
		expect( next.layout.styles[ 'field-other' ] ).toEqual( {
			width: 160,
		} );
	} );
} );

describe( 'withColumnOrder', () => {
	const view = ( fields ) => ( { fields } );

	it( 'moves a column to the requested index', () => {
		const next = withColumnOrder(
			view( [ TITLE_FIELD_ID, 'a', 'b', 'c' ] ),
			1,
			3
		);
		expect( next.fields ).toEqual( [ TITLE_FIELD_ID, 'b', 'c', 'a' ] );
	} );

	it( 'moves the title id like any other column', () => {
		const next = withColumnOrder(
			view( [ TITLE_FIELD_ID, 'a', 'b' ] ),
			0,
			2
		);
		expect( next.fields ).toEqual( [ 'a', 'b', TITLE_FIELD_ID ] );
	} );

	it( 'allows a column to land left of the title', () => {
		const next = withColumnOrder(
			view( [ TITLE_FIELD_ID, 'a', 'b' ] ),
			2,
			0
		);
		expect( next.fields ).toEqual( [ 'b', TITLE_FIELD_ID, 'a' ] );
	} );

	it( 'returns the same view for invalid indices', () => {
		const v = view( [ TITLE_FIELD_ID, 'a', 'b' ] );
		expect( withColumnOrder( v, -1, 1 ) ).toBe( v );
		expect( withColumnOrder( v, 1, 99 ) ).toBe( v );
		expect( withColumnOrder( v, 1, 1 ) ).toBe( v );
	} );
} );
