import {
	addNamedView,
	createDefaultView,
	createDefaultViewConfig,
	deleteActiveView,
	duplicateActiveView,
	getActiveView,
	restoreView,
	getActiveViewEntry,
	moveView,
	normalizeViewConfig,
	normalizeViewConfigForFields,
	prepareViewConfigForStorage,
	renameActiveView,
	setActiveView,
	updateActiveView,
	viewConfigsEqual,
} from '../../../src/components/collectionViewConfig';
import { TITLE_FIELD_ID } from '../../../src/components/dataViewColumns';

// PHP's json encoding writes empty associative arrays as `[]`.
function asPhpResponse( viewConfig ) {
	return JSON.parse( JSON.stringify( viewConfig ).replace( /\{\}/g, '[]' ) );
}

describe( 'collection view config', () => {
	it( 'opens a block saved with a single view as its only named view', () => {
		const legacyView = createDefaultView( {
			search: 'books',
			rowDetailMode: 'modal',
		} );
		const viewConfig = normalizeViewConfig( null, { legacyView } );

		expect( viewConfig.active_view ).toBe( 'default' );
		expect( viewConfig.view_list ).toHaveLength( 1 );
		expect( viewConfig.view_list[ 0 ].title ).toBe( 'Table' );
		expect( viewConfig.view_list[ 0 ].view.search ).toBeUndefined();
		expect( viewConfig.view_list[ 0 ].view.rowDetailMode ).toBe( 'modal' );
		expect( viewConfig.default_view ).toEqual(
			createDefaultViewConfig().default_view
		);
	} );

	it( 'names a block saved with a single grid view after its layout', () => {
		const viewConfig = normalizeViewConfig( null, {
			legacyView: createDefaultView( { type: 'grid' } ),
		} );

		expect( viewConfig.view_list[ 0 ].title ).toBe( 'Grid' );
	} );

	it( 'keeps settings cleared from a view seeded by a single saved view', () => {
		const legacyView = createDefaultView( {
			calculations: { 'field-1': 'sum' },
			layout: {
				density: 'compact',
				styles: { 'field-1': { width: 300 } },
			},
		} );
		const viewConfig = normalizeViewConfig( null, { legacyView } );
		const cleared = { ...getActiveView( viewConfig ) };
		delete cleared.calculations;

		const next = updateActiveView( viewConfig, cleared );

		expect( getActiveView( viewConfig ).calculations ).toEqual( {
			'field-1': 'sum',
		} );
		expect( viewConfigsEqual( next, viewConfig ) ).toBe( false );
		expect( getActiveView( next ).calculations ).toEqual( {} );
		expect(
			getActiveView( addNamedView( viewConfig ) ).layout.styles
		).toBeUndefined();
	} );

	it( 'fills in the default layout only for views of its type', () => {
		const viewConfig = normalizeViewConfig( {
			view_list: [
				{
					slug: 'default',
					view: { type: 'table', layout: { styles: {} } },
				},
				{
					slug: 'view-1',
					view: { type: 'grid', layout: { previewSize: 230 } },
				},
				{ slug: 'view-2', view: { type: 'list' } },
			],
		} );

		expect( viewConfig.view_list[ 0 ].view.layout ).toEqual( {
			density: 'compact',
			styles: {},
		} );
		expect( viewConfig.view_list[ 1 ].view.layout ).toEqual( {
			previewSize: 230,
		} );
		expect( viewConfig.view_list[ 2 ].view.layout ).toBeUndefined();
		expect( viewConfig.view_list[ 2 ].title ).toBe( 'List' );
	} );

	it( 'offers layouts added after a config was saved', () => {
		const viewConfig = normalizeViewConfig( {
			default_layouts: { table: { layout: { density: 'comfortable' } } },
			view_list: [ { slug: 'default', view: createDefaultView() } ],
		} );

		expect( viewConfig.default_layouts ).toEqual( {
			table: { layout: { density: 'comfortable' } },
			grid: { layout: { previewSize: 230 } },
			list: {},
		} );
	} );

	it( 'reads empty PHP arrays as the empty objects they stand for', () => {
		const stored = prepareViewConfigForStorage(
			addNamedView( createDefaultViewConfig() )
		);
		const response = asPhpResponse( stored );
		const normalized = normalizeViewConfig( response );

		expect( response.view_list[ 0 ].view.calculations ).toEqual( [] );
		expect( normalized.view_list[ 0 ].view.calculations ).toEqual( {} );
		expect( response.default_layouts.list ).toEqual( [] );
		expect( normalized.default_layouts ).toEqual( {
			table: { layout: { density: 'compact' } },
			grid: { layout: { previewSize: 230 } },
			list: {},
		} );
		expect( normalized.view_list[ 0 ].view.layoutByType.list ).toEqual(
			{}
		);
		expect( viewConfigsEqual( normalized, stored ) ).toBe( true );
		// The surface saves whatever this pass changes, so a response it
		// still rewrites would be saved again on every round trip.
		const reconciled = normalizeViewConfigForFields(
			normalized,
			new Set( [ TITLE_FIELD_ID ] ),
			{
				ensureTitle: false,
				fields: [ { id: TITLE_FIELD_ID, cortextType: 'title' } ],
			}
		);
		expect( JSON.stringify( reconciled ) ).toBe(
			JSON.stringify( normalized )
		);
	} );

	it( 'falls back to the first view when the active slug is stale', () => {
		const viewConfig = normalizeViewConfig( {
			active_view: 'missing',
			view_list: [
				{ slug: 'alpha', title: 'Alpha', view: createDefaultView() },
				{ slug: 'beta', title: 'Beta', view: createDefaultView() },
			],
		} );

		expect( viewConfig.active_view ).toBe( 'alpha' );
	} );

	it( 'updates only the active view config', () => {
		const viewConfig = normalizeViewConfig( {
			active_view: 'beta',
			view_list: [
				{ slug: 'alpha', title: 'Alpha', view: createDefaultView() },
				{ slug: 'beta', title: 'Beta', view: createDefaultView() },
			],
		} );

		const next = updateActiveView(
			viewConfig,
			createDefaultView( { rowDetailMode: 'modal' } )
		);

		expect( next.view_list[ 0 ].view.rowDetailMode ).toBe( 'side' );
		expect( next.view_list[ 1 ].view.rowDetailMode ).toBe( 'modal' );
		expect( getActiveView( next ).fields ).toEqual( [] );
	} );

	it( 'adds a fresh view and selects it', () => {
		const next = addNamedView( createDefaultViewConfig() );

		expect( next.view_list ).toHaveLength( 2 );
		expect( next.active_view ).toBe( 'view-1' );
		expect( getActiveView( next ).fields ).toEqual( [] );
	} );

	it( 'adds a view with the layout picked, named after it unless named', () => {
		const board = addNamedView( createDefaultViewConfig(), {
			type: 'board',
		} );
		const named = addNamedView( board, { type: 'grid', title: 'Shelf' } );
		const table = addNamedView( named );

		expect( named.view_list.map( ( entry ) => entry.title ) ).toEqual( [
			'Table',
			'Board',
			'Shelf',
		] );
		expect( getActiveView( named ).type ).toBe( 'grid' );
		expect( getActiveView( named ).layout ).toEqual(
			createDefaultView().layoutByType.grid
		);
		expect( getActiveView( table ).fields ).toEqual( [] );
		expect( getActiveViewEntry( table ).title ).toBe( 'Table 2' );
	} );

	it( 'moves a view to another place', () => {
		const viewConfig = addNamedView(
			addNamedView( createDefaultViewConfig() )
		);

		const next = moveView( viewConfig, 'view-2', 0 );

		expect( next.view_list.map( ( entry ) => entry.slug ) ).toEqual( [
			'view-2',
			'default',
			'view-1',
		] );
		expect( moveView( viewConfig, 'view-2', 3 ) ).toEqual(
			normalizeViewConfig( viewConfig )
		);
	} );

	it( 'renames the active view', () => {
		const next = renameActiveView( createDefaultViewConfig(), 'Planning' );

		expect( next.view_list[ 0 ].title ).toBe( 'Planning' );
	} );

	it( 'duplicates the active view after the source and selects the copy', () => {
		const viewConfig = updateActiveView(
			createDefaultViewConfig(),
			createDefaultView( { rowDetailMode: 'modal' } )
		);
		const next = duplicateActiveView( viewConfig );

		expect( next.view_list.map( ( view ) => view.title ) ).toEqual( [
			'Table',
			'Copy of Table',
		] );
		expect( next.active_view ).toBe( 'view-1' );
		expect( getActiveView( next ).rowDetailMode ).toBe( 'modal' );
		expect( next.view_list[ 0 ].view ).not.toBe( next.view_list[ 1 ].view );
	} );

	it( 'deletes the active view and selects the nearest remaining view', () => {
		const viewConfig = addNamedView(
			addNamedView( createDefaultViewConfig() )
		);
		const next = deleteActiveView( viewConfig );

		expect( next.view_list.map( ( view ) => view.slug ) ).toEqual( [
			'default',
			'view-1',
		] );
		expect( next.active_view ).toBe( 'view-1' );
	} );

	it( 'does not delete the final view', () => {
		const viewConfig = createDefaultViewConfig();
		const next = deleteActiveView( viewConfig );

		expect( next.view_list ).toHaveLength( 1 );
		expect( next.active_view ).toBe( 'default' );
	} );

	it( 'restores a deleted view under a free slug when its own was reused', () => {
		const withTwo = addNamedView( createDefaultViewConfig() );
		const deleted = getActiveViewEntry( withTwo );
		const reused = addNamedView( deleteActiveView( withTwo ) );

		const restored = restoreView( reused, deleted, 1 );

		expect( restored.view_list.map( ( entry ) => entry.slug ) ).toEqual( [
			'default',
			'view-2',
			'view-1',
		] );
		expect( restored.active_view ).toBe( 'view-2' );
	} );

	it( 'strips the view on screen, the current page and the search before storage', () => {
		const next = prepareViewConfigForStorage(
			updateActiveView(
				addNamedView( createDefaultViewConfig() ),
				createDefaultView( {
					page: 3,
					search: 'draft',
					rowDetailMode: 'full',
				} )
			)
		);

		expect( next ).not.toHaveProperty( 'active_view' );
		expect( next.view_list[ 1 ].view.page ).toBeUndefined();
		expect( next.view_list[ 1 ].view.search ).toBeUndefined();
		expect( next.view_list[ 1 ].view.rowDetailMode ).toBe( 'full' );
	} );

	it( 'treats view on screen, page and search changes as the same stored config', () => {
		const viewConfig = updateActiveView(
			createDefaultViewConfig(),
			createDefaultView( { fields: [ 'title' ] } )
		);
		const runtimeOnly = {
			...viewConfig,
			view_list: [
				{
					...viewConfig.view_list[ 0 ],
					view: {
						...viewConfig.view_list[ 0 ].view,
						page: 4,
						search: 'passing',
					},
				},
			],
		};
		const withSecondView = addNamedView( viewConfig );

		expect( viewConfigsEqual( viewConfig, runtimeOnly ) ).toBe( true );
		expect(
			viewConfigsEqual(
				withSecondView,
				setActiveView( withSecondView, 'default' )
			)
		).toBe( true );
		expect(
			viewConfigsEqual(
				viewConfig,
				updateActiveView(
					viewConfig,
					createDefaultView( { fields: [ 'title', 'status' ] } )
				)
			)
		).toBe( false );
	} );

	it( 'normalizes all view configs against the live fields', () => {
		const viewConfig = normalizeViewConfig( {
			active_view: 'default',
			view_list: [
				{
					slug: 'default',
					title: 'One',
					view: createDefaultView( {
						fields: [ TITLE_FIELD_ID, 'field-1', 'field-dead' ],
						sort: { field: 'field-dead', direction: 'asc' },
						filters: [
							{ field: 'field-1', operator: 'is', value: 'x' },
							{ field: 'field-dead', operator: 'is', value: 'y' },
						],
						groupByField: 'field-dead',
						groupBy: { field: 'field-dead' },
					} ),
				},
				{
					slug: 'view-1',
					title: 'Two',
					view: createDefaultView( {
						fields: [ TITLE_FIELD_ID, 'field-dead' ],
						layout: {
							styles: {
								'field-dead': { width: 120 },
							},
						},
						rowDetailMode: 'full',
					} ),
				},
			],
		} );

		const next = normalizeViewConfigForFields(
			viewConfig,
			new Set( [ TITLE_FIELD_ID, 'field-1' ] ),
			{
				fields: [
					{ id: TITLE_FIELD_ID, cortextType: 'title' },
					{ id: 'field-1', cortextType: 'text' },
				],
			}
		);

		expect( next.view_list[ 0 ].view.fields ).toEqual( [
			TITLE_FIELD_ID,
			'field-1',
		] );
		expect( next.view_list[ 0 ].view.sort ).toBeNull();
		expect( next.view_list[ 0 ].view.filters ).toEqual( [
			{ field: 'field-1', operator: 'is', value: 'x' },
		] );
		expect( next.view_list[ 0 ].view.groupByField ).toBeUndefined();
		expect( next.view_list[ 0 ].view.groupBy ).toBeUndefined();
		expect( next.view_list[ 1 ].view.fields ).toEqual( [ TITLE_FIELD_ID ] );
		expect( next.view_list[ 1 ].view.layout.styles ).toBeUndefined();
		expect( next.view_list[ 1 ].view.rowDetailMode ).toBe( 'full' );
	} );
} );
