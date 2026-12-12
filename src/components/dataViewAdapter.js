import { COVER_FIELD_ID, MIN_WIDTHS, TITLE_FIELD_ID } from './dataViewColumns';
import {
	BOARD_LAYOUT_TYPE,
	CALENDAR_LAYOUT_TYPE,
	DATA_VIEW_FIELD_LAYOUT_TYPES,
	TIMELINE_LAYOUT_TYPE,
	DATA_VIEW_LAYOUT_TYPES,
	dataViewsLayoutType,
	isCortextLayout,
	normalizeLayoutType,
} from './dataViewLayouts';
import { restoreGroupBucket, viewWithGroupBucket } from '../utils/groupBuckets';

// tech-debt.md#td-dataviews-view-state-shape: DataViews only carries the active layout shape. Cortext keeps
// per-layout buckets and hydrates the active shape before rendering.
export const DEFAULT_GRID_PREVIEW_SIZE = 230;

export const DEFAULT_LAYOUTS = {
	table: { layout: { density: 'compact' } },
	grid: { layout: { previewSize: DEFAULT_GRID_PREVIEW_SIZE } },
	list: {},
};

export const BOARD_STATUS_COLUMNS = [ 'options', 'groups' ];
export const CALENDAR_SCALES = [ 'month', 'week', 'day', 'agenda' ];
export const TIMELINE_SCALES = [ 'week', 'month', 'quarter' ];

const DEFAULT_TABLE_TITLE_WIDTH = 320;
const UNSUPPORTED_DATAVIEWS_KEYS = [ 'infiniteScrollEnabled', 'startPosition' ];

function isObject( value ) {
	return Boolean(
		value && typeof value === 'object' && ! Array.isArray( value )
	);
}

function cloneLayout( layout ) {
	return isObject( layout ) ? { ...layout } : {};
}

function withoutUnsupportedDataViewsState( view ) {
	const next = { ...view };
	if (
		! Object.prototype.hasOwnProperty.call( next, 'groupBy' ) &&
		typeof next.groupByField === 'string' &&
		next.groupByField
	) {
		next.groupBy = { field: next.groupByField, direction: 'asc' };
	}
	delete next.groupByField;
	for ( const key of UNSUPPORTED_DATAVIEWS_KEYS ) {
		delete next[ key ];
	}
	return next;
}

function layoutForTableDataViews(
	layout,
	{ applyDefaultTableTitleWidth = true } = {}
) {
	const nextLayout = cloneLayout( layout );
	if ( ! applyDefaultTableTitleWidth ) {
		return nextLayout;
	}

	const styles = isObject( nextLayout.styles )
		? { ...nextLayout.styles }
		: {};
	const titleStyle = isObject( styles[ TITLE_FIELD_ID ] )
		? { ...styles[ TITLE_FIELD_ID ] }
		: {};

	styles[ TITLE_FIELD_ID ] = {
		minWidth: MIN_WIDTHS.title,
		...titleStyle,
		width: titleStyle.width ?? DEFAULT_TABLE_TITLE_WIDTH,
	};

	return {
		...nextLayout,
		styles,
	};
}

function withoutInjectedTableTitleDefaults( previousLayout, nextLayout ) {
	const next = cloneLayout( nextLayout );
	const previousStyles = isObject( previousLayout?.styles )
		? previousLayout.styles
		: {};
	const nextStyles = isObject( next.styles ) ? { ...next.styles } : null;
	const previousTitleStyle = isObject( previousStyles[ TITLE_FIELD_ID ] )
		? previousStyles[ TITLE_FIELD_ID ]
		: {};
	const nextTitleStyle = isObject( nextStyles?.[ TITLE_FIELD_ID ] )
		? { ...nextStyles[ TITLE_FIELD_ID ] }
		: null;

	if ( ! nextStyles || ! nextTitleStyle ) {
		return next;
	}

	if (
		previousTitleStyle.width === undefined &&
		nextTitleStyle.width === DEFAULT_TABLE_TITLE_WIDTH
	) {
		delete nextTitleStyle.width;
	}
	if (
		previousTitleStyle.minWidth === undefined &&
		nextTitleStyle.minWidth === MIN_WIDTHS.title
	) {
		delete nextTitleStyle.minWidth;
	}

	if ( Object.keys( nextTitleStyle ).length > 0 ) {
		nextStyles[ TITLE_FIELD_ID ] = nextTitleStyle;
	} else {
		delete nextStyles[ TITLE_FIELD_ID ];
	}
	if ( Object.keys( nextStyles ).length > 0 ) {
		next.styles = nextStyles;
	} else {
		delete next.styles;
	}

	return next;
}

function layoutForGridDataViews( layout ) {
	const sourceLayout = cloneLayout( layout );
	const nextLayout = {};
	const previewSize = Number( sourceLayout.previewSize );

	nextLayout.previewSize = Number.isFinite( previewSize )
		? previewSize
		: DEFAULT_GRID_PREVIEW_SIZE;

	if ( Array.isArray( sourceLayout.badgeFields ) ) {
		nextLayout.badgeFields = sourceLayout.badgeFields;
	}

	if (
		[ 'compact', 'balanced', 'comfortable' ].includes(
			sourceLayout.density
		)
	) {
		nextLayout.density = sourceLayout.density;
	}

	return nextLayout;
}

// A board column is as wide as a grid card, so the grid's preview size and
// density options size the board too. `groupField` and `statusColumns` are the
// board's own settings, which DataViews never sees.
function layoutForBoard( layout ) {
	const sourceLayout = cloneLayout( layout );
	const nextLayout = layoutForGridDataViews( sourceLayout );

	if (
		typeof sourceLayout.groupField === 'string' &&
		sourceLayout.groupField
	) {
		nextLayout.groupField = sourceLayout.groupField;
	}
	if ( BOARD_STATUS_COLUMNS.includes( sourceLayout.statusColumns ) ) {
		nextLayout.statusColumns = sourceLayout.statusColumns;
	}

	return nextLayout;
}

// `dateField`, `scale`, `weekends` and `colorField` are the calendar's or
// the timeline's own settings. The grid's density sets the space around their cards and rows.
function layoutForDates( layout, scales ) {
	const sourceLayout = cloneLayout( layout );
	const nextLayout = layoutForGridDataViews( sourceLayout );

	if (
		typeof sourceLayout.dateField === 'string' &&
		sourceLayout.dateField
	) {
		nextLayout.dateField = sourceLayout.dateField;
	}
	if ( scales.includes( sourceLayout.scale ) ) {
		nextLayout.scale = sourceLayout.scale;
	}
	// Weekends show unless the view hides them.
	if ( sourceLayout.weekends === false ) {
		nextLayout.weekends = false;
	}
	if (
		typeof sourceLayout.colorField === 'string' &&
		sourceLayout.colorField
	) {
		nextLayout.colorField = sourceLayout.colorField;
	}

	return nextLayout;
}

// A timeline can also end its bars on a second date property, `endField`,
// and hide the arrows between bars with `dependencies: false`.
function layoutForTimeline( layout ) {
	const nextLayout = layoutForDates( layout, TIMELINE_SCALES );
	if ( typeof layout?.endField === 'string' && layout.endField ) {
		nextLayout.endField = layout.endField;
	}
	// Arrows between bars show unless the view hides them.
	if ( layout?.dependencies === false ) {
		nextLayout.dependencies = false;
	}
	return nextLayout;
}

function defaultLayoutForType( type ) {
	return cloneLayout( DEFAULT_LAYOUTS[ type ]?.layout );
}

export function layoutForType( type, layout ) {
	const nextLayout = {
		...defaultLayoutForType( type ),
		...cloneLayout( layout ),
	};

	if ( type === 'grid' ) {
		return layoutForGridDataViews( nextLayout );
	}
	if ( type === BOARD_LAYOUT_TYPE ) {
		return layoutForBoard( nextLayout );
	}
	if ( type === CALENDAR_LAYOUT_TYPE ) {
		return layoutForDates( nextLayout, CALENDAR_SCALES );
	}
	if ( type === TIMELINE_LAYOUT_TYPE ) {
		return layoutForTimeline( nextLayout );
	}

	return nextLayout;
}

function uniqueFields( fields = [] ) {
	const seen = new Set();
	return fields.filter( ( fieldId ) => {
		if ( ! fieldId || seen.has( fieldId ) ) {
			return false;
		}
		seen.add( fieldId );
		return true;
	} );
}

function tableFields( fields = [] ) {
	const withoutTitle = uniqueFields( fields ).filter(
		( fieldId ) => fieldId !== TITLE_FIELD_ID
	);
	return [ TITLE_FIELD_ID, ...withoutTitle ];
}

function displayFields( fields = [] ) {
	return uniqueFields( fields ).filter(
		( fieldId ) => fieldId !== TITLE_FIELD_ID
	);
}

function layoutByTypeFromView( view = {} ) {
	const currentType = normalizeLayoutType( view?.type );
	const buckets = {};
	const stored = isObject( view?.layoutByType ) ? view.layoutByType : {};

	DATA_VIEW_LAYOUT_TYPES.forEach( ( type ) => {
		buckets[ type ] = layoutForType( type, stored[ type ] );
	} );

	if ( isObject( view?.layout ) ) {
		buckets[ currentType ] = layoutForType( currentType, {
			...buckets[ currentType ],
			...view.layout,
		} );
	}

	return buckets;
}

function fieldsByTypeFromView( view = {} ) {
	const buckets = {};
	const stored = isObject( view?.fieldsByType ) ? view.fieldsByType : {};

	DATA_VIEW_FIELD_LAYOUT_TYPES.forEach( ( type ) => {
		buckets[ type ] = Array.isArray( stored[ type ] )
			? displayFields( stored[ type ] )
			: [];
	} );

	return buckets;
}

function withActiveLayout( view, type, layoutByType, fieldsByType, options ) {
	const layout = cloneLayout( layoutByType[ type ] );
	const next = {
		...withoutUnsupportedDataViewsState( view ),
		type,
		layout,
		layoutByType,
		fieldsByType,
	};

	if ( type === 'table' ) {
		next.titleField = TITLE_FIELD_ID;
		next.showTitle = false;
		next.layout = layoutForTableDataViews( next.layout, options );
		delete next.mediaField;
		delete next.descriptionField;
		return next;
	}

	next.titleField = TITLE_FIELD_ID;
	delete next.showTitle;
	next.fields = fieldsByType[ type ] ?? [];

	if ( isCortextLayout( type ) ) {
		// tech-debt.md#td-dataviews-custom-layouts: DataViews renders the
		// toolbar of a board, a calendar or a timeline as a grid. They show
		// every row, so DataViews gets no page to cut. A board's columns are
		// its groups and a calendar's days are its, so they get no groups;
		// a timeline keeps its group by, which its rows follow.
		next.type = dataViewsLayoutType( type );
		next.layout = layoutForGridDataViews( layout );
		if ( type !== TIMELINE_LAYOUT_TYPE ) {
			delete next.groupBy;
		}
		delete next.page;
		delete next.perPage;
	}
	if ( next.type === 'grid' && ! next.mediaField ) {
		next.mediaField = COVER_FIELD_ID;
	}
	return next;
}

export function adaptViewForDataViews( view = {}, options = {} ) {
	const type = normalizeLayoutType( view?.type );
	return viewWithGroupBucket(
		withActiveLayout(
			view,
			type,
			layoutByTypeFromView( view ),
			fieldsByTypeFromView( view ),
			options
		)
	);
}

// DataViews reports a board, calendar or timeline view as a grid. A grid change on
// one of those views is a change to it.
function nextTypeFromDataViews( previousType, nextView ) {
	if (
		isCortextLayout( previousType ) &&
		nextView?.type === dataViewsLayoutType( previousType )
	) {
		return previousType;
	}
	return normalizeLayoutType( nextView?.type );
}

export function mergeDataViewsChange( previousView = {}, nextView = {} ) {
	return mergeViewChange(
		previousView,
		nextView,
		nextTypeFromDataViews(
			normalizeLayoutType( previousView?.type ),
			nextView
		)
	);
}

// Switches the layout, keeping each layout's own settings.
export function changeLayoutType( previousView = {}, type ) {
	return mergeViewChange( previousView, {}, normalizeLayoutType( type ) );
}

function mergeViewChange( previousView, nextView, nextType ) {
	const previousType = normalizeLayoutType( previousView?.type );
	const layoutByType = layoutByTypeFromView( previousView );
	const fieldsByType = fieldsByTypeFromView( previousView );

	if ( isObject( nextView?.fieldsByType ) ) {
		DATA_VIEW_FIELD_LAYOUT_TYPES.forEach( ( type ) => {
			if ( Array.isArray( nextView.fieldsByType[ type ] ) ) {
				fieldsByType[ type ] = displayFields(
					nextView.fieldsByType[ type ]
				);
			}
		} );
	}

	if ( isObject( previousView?.layout ) ) {
		layoutByType[ previousType ] = layoutForType(
			previousType,
			previousView.layout
		);
	}
	if ( previousType === nextType && isObject( nextView?.layout ) ) {
		let nextLayout = nextView.layout;
		if ( nextType === 'table' ) {
			nextLayout = withoutInjectedTableTitleDefaults(
				layoutByType[ nextType ],
				nextView.layout
			);
		} else if ( isCortextLayout( nextType ) ) {
			nextLayout = {
				...layoutByType[ nextType ],
				...nextView.layout,
			};
		}
		layoutByType[ nextType ] = layoutForType( nextType, nextLayout );
	}

	const canonicalFields = tableFields(
		Array.isArray( previousView?.fields ) ? previousView.fields : []
	);
	let fields = canonicalFields;
	if (
		nextType === 'table' &&
		previousType === nextType &&
		Array.isArray( nextView?.fields )
	) {
		fields = tableFields( nextView.fields );
	}
	if (
		nextType !== 'table' &&
		previousType === nextType &&
		Array.isArray( nextView?.fields )
	) {
		fieldsByType[ nextType ] = displayFields( nextView.fields );
	}

	const next = {
		...withoutUnsupportedDataViewsState( previousView ),
		...withoutUnsupportedDataViewsState( nextView ),
		type: nextType,
		fields,
		fieldsByType,
		layout: layoutForType( nextType, layoutByType[ nextType ] ),
		layoutByType,
	};

	if ( Object.prototype.hasOwnProperty.call( nextView ?? {}, 'groupBy' ) ) {
		next.groupBy = restoreGroupBucket(
			previousView?.groupBy,
			next.groupBy
		);
	}
	if ( next.titleField === TITLE_FIELD_ID ) {
		delete next.titleField;
	}
	if ( nextType !== 'table' ) {
		delete next.showTitle;
	}
	return next;
}
