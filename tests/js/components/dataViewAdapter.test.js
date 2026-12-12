import {
	DEFAULT_GRID_PREVIEW_SIZE,
	adaptViewForDataViews,
	changeLayoutType,
	mergeDataViewsChange,
} from '../../../src/components/dataViewAdapter';

describe( 'dataViewAdapter', () => {
	const canonicalView = {
		type: 'table',
		fields: [ 'title', 'field-1', 'field-2' ],
		sort: { field: 'field-1', direction: 'asc' },
		filters: [ { field: 'field-2', operator: 'is', value: 'open' } ],
		search: 'needle',
		page: 2,
		perPage: 25,
		layout: { density: 'compact', styles: { title: { width: 280 } } },
		layoutByType: {
			table: { density: 'compact', styles: { title: { width: 280 } } },
			grid: { previewSize: 290, badgeFields: [ 'field-2' ] },
			list: {},
		},
		fieldsByType: {
			grid: [],
			list: [],
		},
		rowDetailMode: 'side',
	};

	it( 'keeps the table view shape canonical for DataViews', () => {
		const view = adaptViewForDataViews( canonicalView );

		expect( view.type ).toBe( 'table' );
		expect( view.titleField ).toBe( 'title' );
		expect( view.showTitle ).toBe( false );
		expect( view.fields ).toEqual( [ 'title', 'field-1', 'field-2' ] );
		expect( view.layout ).toEqual( {
			density: 'compact',
			styles: { title: { minWidth: 160, width: 280 } },
		} );
		expect( view.mediaField ).toBeUndefined();
	} );

	it( 'gives new table title columns enough room for row actions', () => {
		const view = adaptViewForDataViews( {
			...canonicalView,
			layout: { density: 'compact' },
			layoutByType: {
				...canonicalView.layoutByType,
				table: { density: 'compact' },
			},
		} );

		expect( view.layout.styles.title ).toEqual( {
			minWidth: 160,
			width: 320,
		} );
	} );

	it( 'omits default editor title widths without changing saved public widths', () => {
		const unsizedView = adaptViewForDataViews(
			{
				...canonicalView,
				layout: { density: 'compact' },
				layoutByType: {
					...canonicalView.layoutByType,
					table: { density: 'compact' },
				},
			},
			{ applyDefaultTableTitleWidth: false }
		);
		const savedWidthView = adaptViewForDataViews( canonicalView, {
			applyDefaultTableTitleWidth: false,
		} );

		expect( unsizedView.layout ).toEqual( { density: 'compact' } );
		expect( savedWidthView.layout.styles.title ).toEqual( { width: 280 } );
	} );

	it( 'keeps injected editor title widths out of saved views', () => {
		const canonicalUnsizedView = {
			...canonicalView,
			layout: { density: 'compact' },
			layoutByType: {
				...canonicalView.layoutByType,
				table: { density: 'compact' },
			},
		};
		const renderedView = adaptViewForDataViews( canonicalUnsizedView );

		expect( renderedView.layout.styles.title ).toEqual( {
			minWidth: 160,
			width: 320,
		} );

		const savedView = mergeDataViewsChange( canonicalUnsizedView, {
			...renderedView,
			page: 3,
		} );
		const publicView = adaptViewForDataViews( savedView, {
			applyDefaultTableTitleWidth: false,
		} );

		expect( savedView.layout ).toEqual( { density: 'compact' } );
		expect( savedView.layoutByType.table ).toEqual( {
			density: 'compact',
		} );
		expect( publicView.layout ).toEqual( { density: 'compact' } );
	} );

	it( 'preserves an explicitly saved default-sized title width', () => {
		const explicitlySizedView = {
			...canonicalView,
			layout: {
				density: 'compact',
				styles: { title: { width: 320, maxWidth: 1200 } },
			},
			layoutByType: {
				...canonicalView.layoutByType,
				table: {
					density: 'compact',
					styles: { title: { width: 320, maxWidth: 1200 } },
				},
			},
		};
		const renderedView = adaptViewForDataViews( explicitlySizedView );
		const savedView = mergeDataViewsChange(
			explicitlySizedView,
			renderedView
		);

		expect( savedView.layout.styles.title ).toEqual( {
			width: 320,
			maxWidth: 1200,
		} );
		expect( savedView.layoutByType.table.styles.title ).toEqual( {
			width: 320,
			maxWidth: 1200,
		} );
	} );

	it( 'uses titleField for grid without inheriting table fields', () => {
		const view = adaptViewForDataViews( {
			...canonicalView,
			type: 'grid',
			showTitle: false,
			layout: canonicalView.layoutByType.grid,
		} );

		expect( view.type ).toBe( 'grid' );
		expect( view.titleField ).toBe( 'title' );
		expect( view.showTitle ).toBeUndefined();
		expect( view.mediaField ).toBe( 'cover' );
		expect( view.fields ).toEqual( [] );
		expect( view.layout ).toEqual( {
			previewSize: 290,
			badgeFields: [ 'field-2' ],
		} );
	} );

	it( 'uses the Cortext grid preview size when no grid size is saved', () => {
		const view = adaptViewForDataViews( {
			...canonicalView,
			type: 'grid',
			layout: {},
			layoutByType: {
				...canonicalView.layoutByType,
				grid: {},
			},
		} );

		expect( view.layout.previewSize ).toBe( DEFAULT_GRID_PREVIEW_SIZE );
	} );

	it( 'preserves grid density state', () => {
		const view = adaptViewForDataViews( {
			...canonicalView,
			type: 'grid',
			layout: {
				previewSize: 290,
				badgeFields: [ 'field-2' ],
				density: 'comfortable',
			},
			layoutByType: {
				...canonicalView.layoutByType,
				grid: {
					previewSize: 290,
					badgeFields: [ 'field-2' ],
					density: 'comfortable',
				},
			},
		} );

		expect( view.layout ).toEqual( {
			previewSize: 290,
			badgeFields: [ 'field-2' ],
			density: 'comfortable',
		} );
		expect( view.layoutByType.grid ).toEqual( {
			previewSize: 290,
			badgeFields: [ 'field-2' ],
			density: 'comfortable',
		} );
	} );

	it( 'preserves the largest grid preview size', () => {
		const view = adaptViewForDataViews( {
			...canonicalView,
			type: 'grid',
			layout: { previewSize: 430 },
			layoutByType: {
				...canonicalView.layoutByType,
				grid: { previewSize: 430 },
			},
		} );

		expect( view.layout.previewSize ).toBe( 430 );
		expect( view.layoutByType.grid.previewSize ).toBe( 430 );
	} );

	it( 'uses titleField for list without inheriting table fields', () => {
		const view = adaptViewForDataViews( {
			...canonicalView,
			type: 'list',
			showTitle: false,
			layout: canonicalView.layoutByType.list,
			fieldsByType: { grid: [], list: [ 'field-2' ] },
		} );

		expect( view.type ).toBe( 'list' );
		expect( view.titleField ).toBe( 'title' );
		expect( view.showTitle ).toBeUndefined();
		expect( view.fields ).toEqual( [ 'field-2' ] );
	} );

	it( 'removes unsupported infinite-scroll state before rendering a DataViews view', () => {
		const view = adaptViewForDataViews( {
			...canonicalView,
			type: 'list',
			infiniteScrollEnabled: true,
			startPosition: 26,
			layout: canonicalView.layoutByType.list,
		} );

		expect( view.infiniteScrollEnabled ).toBeUndefined();
		expect( view.startPosition ).toBeUndefined();
	} );

	it( 'migrates legacy grouping to the DataViews 18 shape', () => {
		const legacyView = {
			...canonicalView,
			groupByField: 'field-2',
		};
		const renderedView = adaptViewForDataViews( legacyView );

		expect( renderedView.groupBy ).toEqual( {
			field: 'field-2',
			direction: 'asc',
		} );
		expect( renderedView.groupByField ).toBeUndefined();

		const persistedView = mergeDataViewsChange( legacyView, renderedView );
		expect( persistedView.groupBy ).toEqual( {
			field: 'field-2',
			direction: 'asc',
		} );
		expect( persistedView.groupByField ).toBeUndefined();
	} );

	it( 'round-trips table to grid to table without losing layout buckets', () => {
		const gridRenderView = adaptViewForDataViews( {
			...canonicalView,
			type: 'grid',
			layout: canonicalView.layoutByType.grid,
		} );
		const gridCanonical = mergeDataViewsChange(
			canonicalView,
			gridRenderView
		);
		const tableCanonical = mergeDataViewsChange( gridCanonical, {
			...gridCanonical,
			type: 'table',
			fields: [ 'title', 'field-1', 'field-2' ],
			layout: { density: 'balanced' },
		} );

		expect( tableCanonical.type ).toBe( 'table' );
		expect( tableCanonical.layout ).toEqual( {
			density: 'compact',
			styles: { title: { width: 280 } },
		} );
		expect( tableCanonical.layoutByType.grid ).toEqual( {
			previewSize: 290,
			badgeFields: [ 'field-2' ],
		} );
		expect( tableCanonical.layoutByType.table ).toEqual( {
			density: 'compact',
			styles: { title: { width: 280 } },
		} );
		expect( tableCanonical.fields ).toEqual( [
			'title',
			'field-1',
			'field-2',
		] );
		expect( tableCanonical.fieldsByType ).toEqual( {
			grid: [],
			list: [],
			board: [],
			calendar: [],
			timeline: [],
		} );
	} );

	it( 'does not copy table fields into grid when switching layouts', () => {
		const gridCanonical = mergeDataViewsChange( canonicalView, {
			type: 'grid',
			fields: [ 'title', 'field-1', 'field-2' ],
			layout: {},
		} );

		expect( gridCanonical.type ).toBe( 'grid' );
		expect( gridCanonical.fields ).toEqual( [
			'title',
			'field-1',
			'field-2',
		] );
		expect( gridCanonical.fieldsByType.grid ).toEqual( [] );
	} );

	it( 'preserves the Cortext grid preview size when DataViews emits an empty grid layout', () => {
		const gridCanonical = mergeDataViewsChange(
			{
				...canonicalView,
				type: 'grid',
				layout: {},
				layoutByType: {
					...canonicalView.layoutByType,
					grid: {},
				},
			},
			{
				type: 'grid',
				layout: {},
			}
		);

		expect( gridCanonical.layout.previewSize ).toBe(
			DEFAULT_GRID_PREVIEW_SIZE
		);
		expect( gridCanonical.layoutByType.grid.previewSize ).toBe(
			DEFAULT_GRID_PREVIEW_SIZE
		);
	} );

	it( 'keeps the largest grid preview size after a view change', () => {
		const gridCanonical = mergeDataViewsChange(
			{
				...canonicalView,
				type: 'grid',
				layout: { previewSize: 430 },
				layoutByType: {
					...canonicalView.layoutByType,
					grid: { previewSize: 430 },
				},
			},
			{
				type: 'grid',
				layout: { previewSize: 430 },
			}
		);

		expect( gridCanonical.layout.previewSize ).toBe( 430 );
		expect( gridCanonical.layoutByType.grid.previewSize ).toBe( 430 );
	} );

	it( 'stores grid density emitted by DataViews', () => {
		const gridCanonical = mergeDataViewsChange(
			{
				...canonicalView,
				type: 'grid',
				layout: canonicalView.layoutByType.grid,
			},
			{
				type: 'grid',
				layout: {
					previewSize: 290,
					badgeFields: [ 'field-2' ],
					density: 'comfortable',
				},
			}
		);

		expect( gridCanonical.layout ).toEqual( {
			previewSize: 290,
			badgeFields: [ 'field-2' ],
			density: 'comfortable',
		} );
		expect( gridCanonical.layoutByType.grid ).toEqual( {
			previewSize: 290,
			badgeFields: [ 'field-2' ],
			density: 'comfortable',
		} );
	} );

	it( 'stores grid field changes in the grid bucket only', () => {
		const gridCanonical = mergeDataViewsChange(
			{
				...canonicalView,
				type: 'grid',
				showTitle: false,
				layout: canonicalView.layoutByType.grid,
			},
			{
				...adaptViewForDataViews( {
					...canonicalView,
					type: 'grid',
					layout: canonicalView.layoutByType.grid,
				} ),
				fields: [ 'field-2', 'title', 'field-2' ],
			}
		);

		expect( gridCanonical.fields ).toEqual( [
			'title',
			'field-1',
			'field-2',
		] );
		expect( gridCanonical.fieldsByType.grid ).toEqual( [ 'field-2' ] );
		expect( gridCanonical.showTitle ).toBeUndefined();
	} );

	it( 'updates the active layout bucket when the type does not change', () => {
		const tableCanonical = mergeDataViewsChange( canonicalView, {
			...canonicalView,
			layout: { density: 'balanced' },
		} );

		expect( tableCanonical.layout ).toEqual( { density: 'balanced' } );
		expect( tableCanonical.layoutByType.table ).toEqual( {
			density: 'balanced',
		} );
	} );

	it( 'preserves query state and stores list fields outside table columns', () => {
		const previousListView = {
			...canonicalView,
			type: 'list',
			layout: canonicalView.layoutByType.list,
		};
		const listCanonical = mergeDataViewsChange( previousListView, {
			...adaptViewForDataViews( previousListView ),
			fields: [ 'field-2' ],
		} );

		expect( listCanonical.fields ).toEqual( [
			'title',
			'field-1',
			'field-2',
		] );
		expect( listCanonical.fieldsByType.list ).toEqual( [ 'field-2' ] );
		expect( listCanonical.sort ).toEqual( canonicalView.sort );
		expect( listCanonical.filters ).toEqual( canonicalView.filters );
		expect( listCanonical.search ).toBe( 'needle' );
		expect( listCanonical.page ).toBe( 2 );
		expect( listCanonical.perPage ).toBe( 25 );
		expect( listCanonical.titleField ).toBeUndefined();
	} );

	it( 'preserves query state when DataViews emits a partial view change', () => {
		const tableCanonical = mergeDataViewsChange( canonicalView, {
			type: 'table',
			layout: { density: 'comfortable' },
		} );

		expect( tableCanonical.sort ).toEqual( canonicalView.sort );
		expect( tableCanonical.filters ).toEqual( canonicalView.filters );
		expect( tableCanonical.search ).toBe( 'needle' );
		expect( tableCanonical.page ).toBe( 2 );
		expect( tableCanonical.perPage ).toBe( 25 );
	} );

	it( 'drops unsupported infinite-scroll state from DataViews changes', () => {
		const listCanonical = mergeDataViewsChange( canonicalView, {
			type: 'list',
			infiniteScrollEnabled: true,
			startPosition: 26,
			layout: {},
		} );

		expect( listCanonical.infiniteScrollEnabled ).toBeUndefined();
		expect( listCanonical.startPosition ).toBeUndefined();
	} );

	describe( 'board', () => {
		const boardView = {
			...canonicalView,
			type: 'board',
			layout: {
				previewSize: 260,
				groupField: 'field-2',
				statusColumns: 'groups',
			},
			layoutByType: {
				...canonicalView.layoutByType,
				board: {
					previewSize: 260,
					groupField: 'field-2',
					statusColumns: 'groups',
				},
			},
			fieldsByType: {
				...canonicalView.fieldsByType,
				board: [ 'field-1' ],
			},
			groupBy: { field: 'field-1', direction: 'asc' },
		};

		it( 'hands DataViews an unpaged, ungrouped grid', () => {
			const view = adaptViewForDataViews( boardView );

			expect( view.type ).toBe( 'grid' );
			expect( view.layout ).toEqual( { previewSize: 260 } );
			expect( view.fields ).toEqual( [ 'field-1' ] );
			expect( view.mediaField ).toBe( 'cover' );
			expect( view.groupBy ).toBeUndefined();
			expect( view.page ).toBeUndefined();
			expect( view.perPage ).toBeUndefined();
		} );

		it( 'keeps a grid change from DataViews on the board', () => {
			const next = mergeDataViewsChange( boardView, {
				...adaptViewForDataViews( boardView ),
				fields: [ 'field-1', 'field-2' ],
				layout: { previewSize: 320, density: 'compact' },
			} );

			expect( next.type ).toBe( 'board' );
			expect( next.layout ).toEqual( {
				previewSize: 320,
				density: 'compact',
				groupField: 'field-2',
				statusColumns: 'groups',
			} );
			expect( next.layoutByType.board ).toEqual( next.layout );
			expect( next.fieldsByType.board ).toEqual( [
				'field-1',
				'field-2',
			] );
			expect( next.fieldsByType.grid ).toEqual( [] );
			expect( next.groupBy ).toEqual( boardView.groupBy );
			expect( next.page ).toBe( 2 );
			expect( next.perPage ).toBe( 25 );
		} );

		it( 'switches between the board and the grid without mixing their settings', () => {
			const grid = changeLayoutType( boardView, 'grid' );

			expect( grid.type ).toBe( 'grid' );
			expect( grid.layout ).toEqual( {
				previewSize: 290,
				badgeFields: [ 'field-2' ],
			} );
			expect( grid.layoutByType.board.groupField ).toBe( 'field-2' );

			const board = changeLayoutType( grid, 'board' );

			expect( board.type ).toBe( 'board' );
			expect( board.layout ).toEqual( boardView.layout );
			expect( board.fieldsByType.board ).toEqual( [ 'field-1' ] );
		} );

		it( 'drops board settings it does not know', () => {
			const next = changeLayoutType(
				{
					...canonicalView,
					layoutByType: {
						...canonicalView.layoutByType,
						board: { groupField: '', statusColumns: 'rows' },
					},
				},
				'board'
			);

			expect( next.layout ).toEqual( { previewSize: 230 } );
		} );
	} );
	describe( 'calendar', () => {
		const calendarView = {
			...canonicalView,
			type: 'calendar',
			layout: { dateField: 'field-3', scale: 'week' },
			layoutByType: {
				...canonicalView.layoutByType,
				calendar: { dateField: 'field-3', scale: 'week' },
			},
			fieldsByType: {
				...canonicalView.fieldsByType,
				calendar: [ 'field-1' ],
			},
			groupBy: { field: 'field-1', direction: 'asc' },
		};

		it( 'hands DataViews an unpaged, ungrouped grid', () => {
			const view = adaptViewForDataViews( calendarView );

			expect( view.type ).toBe( 'grid' );
			expect( view.layout ).toEqual( { previewSize: 230 } );
			expect( view.fields ).toEqual( [ 'field-1' ] );
			expect( view.groupBy ).toBeUndefined();
			expect( view.page ).toBeUndefined();
			expect( view.perPage ).toBeUndefined();
		} );

		it( 'keeps a grid change from DataViews on the calendar', () => {
			const next = mergeDataViewsChange( calendarView, {
				...adaptViewForDataViews( calendarView ),
				fields: [ 'field-2' ],
				layout: { previewSize: 230, density: 'compact' },
			} );

			expect( next.type ).toBe( 'calendar' );
			expect( next.layout ).toEqual( {
				previewSize: 230,
				density: 'compact',
				dateField: 'field-3',
				scale: 'week',
			} );
			expect( next.fieldsByType.calendar ).toEqual( [ 'field-2' ] );
			expect( next.fieldsByType.board ).toEqual( [] );
		} );

		it( 'keeps hidden weekends and forgets shown ones', () => {
			const hidden = changeLayoutType(
				{
					...canonicalView,
					layoutByType: {
						...canonicalView.layoutByType,
						calendar: { weekends: false },
					},
				},
				'calendar'
			);
			expect( hidden.layout.weekends ).toBe( false );

			const shown = mergeDataViewsChange( hidden, {
				...adaptViewForDataViews( hidden ),
				layout: { weekends: true },
			} );
			expect( shown.layout.weekends ).toBeUndefined();
		} );

		it( 'keeps timeline arrows hidden and forgets them shown', () => {
			const hidden = changeLayoutType(
				{
					...canonicalView,
					layoutByType: {
						...canonicalView.layoutByType,
						timeline: { dependencies: false },
					},
				},
				'timeline'
			);
			expect( hidden.layout.dependencies ).toBe( false );

			const shown = mergeDataViewsChange( hidden, {
				...adaptViewForDataViews( hidden ),
				layout: { dependencies: true },
			} );
			expect( shown.layout.dependencies ).toBeUndefined();
		} );

		it( 'drops calendar settings it does not know', () => {
			const next = changeLayoutType(
				{
					...canonicalView,
					layoutByType: {
						...canonicalView.layoutByType,
						calendar: { dateField: '', scale: 'year' },
					},
				},
				'calendar'
			);

			expect( next.layout ).toEqual( { previewSize: 230 } );
		} );
	} );
	describe( 'timeline', () => {
		it( 'hands DataViews an unpaged grid that keeps its groups', () => {
			const view = adaptViewForDataViews( {
				...canonicalView,
				type: 'timeline',
				layout: {
					dateField: 'field-3',
					endField: 'field-4',
					scale: 'quarter',
				},
				groupBy: { field: 'field-1', direction: 'asc' },
			} );

			expect( view.type ).toBe( 'grid' );
			expect( view.groupBy ).toEqual( {
				field: 'field-1',
				direction: 'asc',
			} );
			expect( view.page ).toBeUndefined();
			expect( view.layoutByType.timeline ).toEqual( {
				previewSize: 230,
				dateField: 'field-3',
				endField: 'field-4',
				scale: 'quarter',
			} );
		} );
	} );
} );
