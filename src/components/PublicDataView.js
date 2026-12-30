import {
	Component,
	useState,
	useMemo,
	useCallback,
	useRef,
} from '@wordpress/element';
import { DataViews } from '@wordpress/dataviews/wp';
import { __ } from '@wordpress/i18n';

import usePublicRows, { isPublicSortSupported } from '../hooks/usePublicRows';
import usePublicSubItems from '../hooks/usePublicSubItems';
import { buildPublicFields } from '../hooks/publicFieldMapping';
import { normalizeView } from './dataViewColumns';
import {
	DEFAULT_LAYOUTS,
	adaptViewForDataViews,
	layoutForType,
	mergeDataViewsChange,
	savedGroupBy,
} from './dataViewAdapter';
import {
	BOARD_LAYOUT_TYPE,
	DATA_VIEW_FIELD_LAYOUT_TYPES as DISPLAY_FIELD_LAYOUT_TYPES,
	CALENDAR_LAYOUT_TYPE,
	DATA_VIEW_LAYOUT_TYPES as PUBLIC_LAYOUT_TYPES,
	normalizeLayoutType,
} from './dataViewLayouts';
import { INFINITE_SCROLL_KEYS } from './dataViewViewState';
import PublicBoard from './board/PublicBoard';
import { PublicSubItemsContext } from './PublicTitle';
import CalendarView from './calendar/CalendarView';
import useCalendarScreen from './calendar/useCalendarScreen';
import { resolveCalendarDateField } from './calendar/calendarGrid';
import PublicViewTabs from './PublicViewTabs';
import { resolveBoardGroupField } from './board/boardColumns';
import { placeId, withGroupBucketField } from '../utils/groupBuckets';
import { sortFromList, sortList } from '../utils/viewSorts';

const DEFAULT_PUBLIC_VIEW = {
	type: 'table',
	perPage: 25,
	page: 1,
	search: '',
	fields: [],
	sort: null,
	filters: [],
	layout: { density: 'compact' },
	layoutByType: {
		table: { density: 'compact' },
		grid: { ...DEFAULT_LAYOUTS.grid.layout },
		list: {},
	},
	fieldsByType: {
		grid: [],
		list: [],
	},
};

function isObject( value ) {
	return Boolean(
		value && typeof value === 'object' && ! Array.isArray( value )
	);
}

function cloneObject( value ) {
	return isObject( value ) ? { ...value } : {};
}

function normalizeFieldIds( fields ) {
	if ( ! Array.isArray( fields ) ) {
		return [];
	}

	const seen = new Set();
	return fields
		.map( ( fieldId ) =>
			typeof fieldId === 'string' ? fieldId : String( fieldId ?? '' )
		)
		.filter( ( fieldId ) => {
			if ( ! fieldId || seen.has( fieldId ) ) {
				return false;
			}
			seen.add( fieldId );
			return true;
		} );
}

function normalizeSort( sort ) {
	if ( ! isObject( sort ) || ! sort.field ) {
		return null;
	}

	return {
		...sort,
		field: String( sort.field ),
		direction: sort.direction === 'asc' ? 'asc' : 'desc',
	};
}

function normalizeStyles( styles ) {
	if ( ! isObject( styles ) ) {
		return undefined;
	}

	const normalized = {};
	for ( const [ fieldId, style ] of Object.entries( styles ) ) {
		if ( isObject( style ) ) {
			normalized[ fieldId ] = { ...style };
		}
	}
	return Object.keys( normalized ).length > 0 ? normalized : undefined;
}

function normalizeLayout( layout, type ) {
	const normalized = layoutForType( type, cloneObject( layout ) );

	const styles = normalizeStyles( normalized.styles );
	if ( styles ) {
		normalized.styles = styles;
	} else {
		delete normalized.styles;
	}

	if ( normalized.badgeFields !== undefined ) {
		const badgeFields = normalizeFieldIds( normalized.badgeFields );
		if ( badgeFields.length > 0 ) {
			normalized.badgeFields = badgeFields;
		} else {
			delete normalized.badgeFields;
		}
	}

	return normalized;
}

function normalizeLayoutByType( layoutByType ) {
	const source = isObject( layoutByType ) ? layoutByType : {};
	return PUBLIC_LAYOUT_TYPES.reduce( ( buckets, type ) => {
		buckets[ type ] = normalizeLayout( source[ type ], type );
		return buckets;
	}, {} );
}

function normalizeFieldsByType( fieldsByType ) {
	const source = isObject( fieldsByType ) ? fieldsByType : {};
	return DISPLAY_FIELD_LAYOUT_TYPES.reduce( ( buckets, type ) => {
		buckets[ type ] = normalizeFieldIds( source[ type ] ).filter(
			( fieldId ) => fieldId !== 'title'
		);
		return buckets;
	}, {} );
}

function positiveInteger( value, fallback ) {
	const number = Number( value );
	return Number.isFinite( number ) && number > 0
		? Math.floor( number )
		: fallback;
}

export function normalizePublicView( view ) {
	const source = isObject( view ) ? view : {};
	const type = normalizeLayoutType( source.type ?? DEFAULT_PUBLIC_VIEW.type );
	const layoutByType = normalizeLayoutByType( source.layoutByType );

	const normalized = {
		...DEFAULT_PUBLIC_VIEW,
		...source,
		type,
		perPage: positiveInteger( source.perPage, DEFAULT_PUBLIC_VIEW.perPage ),
		page: positiveInteger( source.page, DEFAULT_PUBLIC_VIEW.page ),
		search:
			typeof source.search === 'string'
				? source.search
				: DEFAULT_PUBLIC_VIEW.search,
		fields: normalizeFieldIds( source.fields ),
		sort: normalizeSort( source.sort ),
		filters: Array.isArray( source.filters ) ? source.filters : [],
		layout: isObject( source.layout )
			? normalizeLayout( source.layout, type )
			: { ...layoutByType[ type ] },
		layoutByType,
		fieldsByType: normalizeFieldsByType( source.fieldsByType ),
	};
	for ( const key of INFINITE_SCROLL_KEYS ) {
		delete normalized[ key ];
	}
	return normalized;
}

export function PublicDataViewErrorFallback() {
	return (
		<div className="cortext-public-data-view-error" role="status">
			{ __( "Couldn't load this collection view.", 'cortext' ) }
		</div>
	);
}

export class PublicDataViewErrorBoundary extends Component {
	constructor( props ) {
		super( props );
		this.state = { hasError: false };
	}

	static getDerivedStateFromError() {
		return { hasError: true };
	}

	render() {
		if ( this.state.hasError ) {
			return <PublicDataViewErrorFallback />;
		}

		return this.props.children;
	}
}

// Every view of a published collection, the first one open. A page saved
// before views were published as tabs has only `view` and `rows`.
export function PublicDataViews( { init } ) {
	const views = Array.isArray( init?.views )
		? init.views
		: [
				{
					slug: 'default',
					title: '',
					view: init?.view,
					rows: init?.rows,
				},
		  ];
	const [ activeSlug, setActiveSlug ] = useState( views[ 0 ]?.slug );
	const active =
		views.find( ( entry ) => entry.slug === activeSlug ) ?? views[ 0 ];
	// A view the server can't filter has no rows to show, see
	// DataView::rows_init().
	const dataView =
		active.rows?.mode === 'error' ? (
			<PublicDataViewErrorFallback />
		) : (
			<PublicDataView
				key={ active.slug }
				rows={ active.rows }
				view={ active.view }
			/>
		);

	if ( views.length < 2 ) {
		return dataView;
	}
	return (
		<PublicViewTabs
			views={ views }
			activeSlug={ active.slug }
			onSelect={ setActiveSlug }
		>
			{ dataView }
		</PublicViewTabs>
	);
}

export default function PublicDataView( {
	rows: savedRowsInit,
	view: initialView,
} ) {
	// A page cached before boards and calendars loaded by parts asks for `all`.
	const rowsInit = useMemo(
		() =>
			savedRowsInit?.mode === 'all'
				? {
						...savedRowsInit,
						mode:
							initialView?.type === CALENDAR_LAYOUT_TYPE
								? 'days'
								: 'columns',
				  }
				: savedRowsInit,
		[ savedRowsInit, initialView?.type ]
	);
	const [ view, setView ] = useState( () =>
		normalizePublicView( initialView )
	);
	const safeView = useMemo( () => normalizePublicView( view ), [ view ] );

	const screen = useCalendarScreen( safeView.layout );
	const {
		data,
		fields: fieldDefs,
		paginationInfo,
		isLoading,
		error,
		retry,
		...parts
	} = usePublicRows( rowsInit, safeView.page, screen );
	const { rows, subItems } = usePublicSubItems( rowsInit, data );
	const viewRef = useRef();

	const onChangeView = useCallback( ( next ) => {
		setView( ( current ) =>
			normalizePublicView(
				mergeDataViewsChange(
					normalizePublicView( current ),
					isObject( next ) ? next : {}
				)
			)
		);
	}, [] );

	// The Retry button goes away once clicked, so focus moves to the view.
	const onRetry = () => {
		viewRef.current?.focus();
		retry();
	};

	return (
		<div
			ref={ viewRef }
			className="cortext-public-data-view"
			tabIndex={ -1 }
		>
			{ /* Mounted from the start, so screen readers announce the error. */ }
			<div role="status">
				{ error && (
					<div className="cortext-public-data-view-error">
						{ __( "Couldn't load documents.", 'cortext' ) }{ ' ' }
						<button
							type="button"
							className="cortext-public-data-view-error__retry"
							onClick={ onRetry }
						>
							{ __( 'Retry', 'cortext' ) }
						</button>
					</div>
				) }
			</div>
			<PublicSubItemsContext.Provider value={ subItems }>
				<ReadOnlyDataView
					view={ safeView }
					fieldDefs={ fieldDefs }
					data={ rows }
					paginationInfo={ paginationInfo }
					isLoading={ isLoading }
					screen={ screen }
					parts={ parts }
					onChangeView={ onChangeView }
				/>
			</PublicSubItemsContext.Provider>
		</div>
	);
}

/**
 * A saved view of a collection without its editing UI: the layout and,
 * unless turned off, the page controls.
 *
 * @param {Object}   props
 * @param {Object}   props.view             View from normalizePublicView().
 * @param {Object[]} props.fieldDefs        Field definitions from the rows endpoint.
 * @param {Object[]} props.data             Rows.
 * @param {Object}   props.paginationInfo   Totals from the rows endpoint.
 * @param {boolean}  props.isLoading        Whether rows are on their way.
 * @param {Function} props.onChangeView     Called with DataViews' view changes.
 * @param {boolean}  [props.showPagination] Whether to show the page controls.
 * @param {Object}   [props.screen]         Days on screen, from useCalendarScreen().
 * @param {Object}   [props.parts]          What is loaded of a board or a calendar, from
 *                                          usePublicRows(). Without it, `data` is all there is.
 */
export function ReadOnlyDataView( {
	view: safeView,
	fieldDefs,
	data,
	paginationInfo,
	isLoading,
	onChangeView,
	showPagination = true,
	screen,
	parts,
} ) {
	const fields = useMemo(
		() => buildPublicFields( fieldDefs ),
		[ fieldDefs ]
	);

	// Reconcile view.fields against the live field set: drop stale IDs
	// and pin title first. When view.fields is empty (no saved field
	// order), seed it with the collection's own properties, as the editor
	// does the first time it opens the view. Skip reconciliation while the
	// REST response is in flight. The field list is incomplete then, and
	// seeding against it would lock out fields that arrive later. A later
	// page keeps the fields it has.
	const reconciledView = useMemo( () => {
		if ( fieldDefs.length === 0 ) {
			return safeView;
		}
		const validIds = new Set( fields.map( ( f ) => f.id ) );
		const seeded =
			safeView.fields.length === 0
				? {
						...safeView,
						fields: fieldDefs.map( ( { id } ) => `field-${ id }` ),
				  }
				: safeView;
		const normalized = normalizeView( seeded, validIds );
		if (
			normalized.sort?.field &&
			! isPublicSortSupported( normalized.sort, fieldDefs )
		) {
			return {
				...normalized,
				sort: sortFromList(
					sortList( normalized.sort ).filter( ( entry ) =>
						isPublicSortSupported( entry, fieldDefs )
					)
				),
			};
		}
		return normalized;
	}, [ safeView, fields, fieldDefs ] );

	const dataViewsView = useMemo(
		() =>
			adaptViewForDataViews( reconciledView, {
				applyDefaultTableTitleWidth: false,
			} ),
		[ reconciledView ]
	);
	// A grouped view groups by a field of its own.
	const viewFields = useMemo(
		() => withGroupBucketField( fields, savedGroupBy( reconciledView ) ),
		[ fields, reconciledView ]
	);
	// A board whose grouping property is gone shows its cards as the grid
	// DataViews already has for it.
	if (
		reconciledView.type === BOARD_LAYOUT_TYPE &&
		resolveBoardGroupField( fields, reconciledView.layout?.groupField )
	) {
		return (
			<PublicBoard
				view={ dataViewsView }
				layout={ reconciledView.layout }
				fields={ fields }
				rows={ data }
				parts={ parts }
			/>
		);
	}

	// A calendar shows its saved scale and opens on today. Visitors can move
	// around and switch the scale, which only changes their own page. When
	// its date property can't place documents here, such as a rollup, it
	// falls back to the grid rather than show them by another date.
	const savedDateField = reconciledView.layout?.dateField;
	const calendarDateField = resolveCalendarDateField(
		fields,
		savedDateField
	);
	if (
		reconciledView.type === CALENDAR_LAYOUT_TYPE &&
		calendarDateField &&
		( ! savedDateField || calendarDateField.id === savedDateField )
	) {
		return (
			<CalendarView
				view={ dataViewsView }
				layout={ reconciledView.layout }
				fields={ fields }
				rows={ data }
				screen={ screen }
				parts={ parts && { ...parts, isLoading } }
				onChangeSettings={ ( settings ) =>
					onChangeView( {
						...dataViewsView,
						layout: { ...dataViewsView.layout, ...settings },
					} )
				}
			/>
		);
	}

	// Read-only: show the saved view, not an editable explorer. Render just
	// the layout and pagination and skip the search, filter, and config
	// toolbar.
	return (
		<DataViews
			data={ data }
			fields={ viewFields }
			view={ dataViewsView }
			onChangeView={ onChangeView }
			paginationInfo={ paginationInfo }
			defaultLayouts={ DEFAULT_LAYOUTS }
			getItemId={ placeId }
			isLoading={ isLoading }
		>
			<DataViews.Layout />
			{ showPagination && <DataViews.Pagination /> }
		</DataViews>
	);
}
