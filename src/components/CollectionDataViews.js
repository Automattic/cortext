import apiFetch from '@wordpress/api-fetch';
import {
	Button,
	Notice,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { useMergeRefs, useViewportMatch } from '@wordpress/compose';
import { DataViews } from '@wordpress/dataviews/wp';
import { useDispatch, useSelect } from '@wordpress/data';
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import {
	box as archiveIcon,
	copy,
	lock,
	people as peopleIcon,
	plus,
	starEmpty,
	starFilled,
	trash,
	unlock,
} from '@wordpress/icons';

import './CollectionDataViews.scss';
import './CollectionDataViews.grid.scss';
import './CollectionDataViews.list.scss';

import DataViewColumnInteractions from './DataViewColumnInteractions';
import {
	DataViewStateShell,
	DataViewsBulkSelectionControls,
	DataViewsChrome,
	DataViewsSelectionFooter,
} from './CollectionDataViewChrome';
import DataViewNewRowButton from './DataViewNewRowButton';
import DataViewRowReorder from './DataViewRowReorder';
import SubItemRowReorder from './SubItemRowReorder';
import {
	useDocumentPeekActions,
	useOpenDocumentId,
} from './DocumentPeekProvider';
import { CurrentViewModeProvider } from './CurrentViewModeContext';
import {
	CELL_SELECTOR,
	NESTED_LINK_SELECTOR,
	RowMutationContext,
} from './EditableCell';
import CardPreviewPicker from './CardPreviewPicker';
import BoardLayout from './board/BoardLayout';
import BoardSettings from './board/BoardSettings';
import GroupSettings from './GroupSettings';
import FilterSettings from './FilterSettings';
import SortSettings from './SortSettings';
import LayoutSwitcher from './board/LayoutSwitcher';
import {
	isBoardGroupField,
	resolveBoardGroupField,
} from './board/boardColumns';
import { placeRow } from './board/boardMoves';
import CalendarLayout from './calendar/CalendarLayout';
import CalendarSettings from './calendar/CalendarSettings';
import { resolveCalendarDateField } from './calendar/calendarGrid';
import { postRowReorder } from './rowsManualOrder';
import { countFeature } from '../usageStats';
import useClaimEditingKeys from '../hooks/useClaimEditingKeys';
import useTabBetweenValues from '../hooks/useTabBetweenValues';
import useCellGrid from '../hooks/useCellGrid';
import {
	BOARD_LAYOUT_TYPE,
	CALENDAR_LAYOUT_TYPE,
	dataViewsLayoutType,
	isCortextLayout,
} from './dataViewLayouts';
import {
	OpenRowActionContext,
	collectionViewFields,
} from './CollectionDataViewFields';
import GridNewRowPortal from './GridNewRowPortal';
import { CollectionRowsSkeleton } from './Skeleton';
import afterNextPaint from '../hooks/afterNextPaint';
import { whenViewTransitionsSettled } from '../hooks/viewTransition';
import allSettledWithConcurrency from './allSettledWithConcurrency';
import {
	DEFAULT_LAYOUTS,
	adaptViewForDataViews,
	changeLayoutType,
	mergeDataViewsChange,
	savedGroupBy,
} from './dataViewAdapter';
import { nextViewAfterRowCreated } from './dataViewCreation';
import { filterSortAndPaginateWithGroups } from './groupedFilters';
import {
	filterBarFilters,
	mergeFilterBarFilters,
	usableFilters,
} from '../utils/filterTree';
import TableCalculationsFooter from './TableCalculationsFooter';
import ColumnHeaderActions from './fields/ColumnHeaderActions';
import { dataViewFieldIcon } from './fields/fieldTypes';
import {
	MANUAL_SORT_ID,
	isDefaultVisibleField,
	normalizeView,
	withNewlyVisibleFields,
} from './dataViewColumns';
import {
	DATA_VIEW_LIST_ROW_SELECTOR,
	INTERACTIVE_DATA_VIEW_ITEM_IGNORE_SELECTOR,
	findDataViewItemFromEvent,
} from './dataViewItemLookup';
import { scrollToEndQuickly } from './dataViewScroll';
import { useSaveRowDocumentField } from './rowDocumentMutations';
import { useActiveEditor } from './ActiveEditorContext';
import {
	ROW_DETAIL_MODE_ICONS,
	ROW_DETAIL_MODE_OPEN_LABELS,
	getRowDetailMode,
	withRowDetailMode,
} from './rowDetailUtils';
import {
	applyVisibleSelectionChange,
	mergeVisibleSelection,
	normalizeRowId,
	rangeSelection,
	removeDeletedSelection,
	rowIds,
	rowsInDataViewRenderOrder,
	toggleVisibleSelection,
} from './dataViewSelection';
import { useCollectionFieldsContext } from './CollectionFieldsContext';
import { toDataViewId, toRecordId } from '../hooks/fieldIds';
import { warnBeforeLeaving } from '../utils/leaveWarning';
import useCollectionRows from '../hooks/useCollectionRows';
import useSubItemRows from '../hooks/useSubItemRows';
import { selectSubItemsSettings } from '../hooks/useSubItemsSwitch';
import { SubItemsViewOption } from './SubItemsSwitch';
import { canNestView, settleFromTheTop } from './subItems';
import { useRecents } from '../hooks/useRecents';
import { filterFavoritesByDeletedIds, useFavoriteToggle } from '../documents';
import {
	archiveDocument,
	archiveSaveFailureMessage,
	duplicateDocument,
	freezeDocument,
	requestTrash,
	restoreDocuments,
	runWithEditorsLocked,
	syncLifecycleEntityRecords,
	trashDocument,
	trashSaveFailureMessage,
	unarchiveDocuments,
	undoAction,
	unfreezeDocument,
	useCreateRowDocument,
} from '../documents/actions';
import { DOCUMENT_POST_TYPE } from '../collections';
import { canEditRow } from '../documents/readOnly';
import { openDocumentVisibility } from './DocumentVisibilityHost';
import {
	afterDocumentTrash,
	applyInvalidationPack,
} from '../documents/invalidation';
import { useFavorites } from '../hooks/useFavorites';
import { elementsFromOptions } from '../hooks/optionElements';
import { notifyDocumentTrashChanged } from '../hooks/documentTrashInvalidation';
import { notifyDocumentArchiveChanged } from '../hooks/documentArchiveInvalidation';
import { notifyCollectionRowsChanged } from '../hooks/rowInvalidation';
import { notifySidebarTreeChanged } from '../hooks/sidebarTreeInvalidation';
import {
	getCollectionSurfaceFocusTarget,
	isCollectionTrulyEmpty,
	isSurfaceFocusOriginCurrent,
} from './collectionSurfaceFocus';
import {
	GROUP_BUCKET_PREFIX,
	placeId,
	selectedDocuments,
	withGroupBucketField,
} from '../utils/groupBuckets';

// A board or a calendar has no pages, so its view options leave out the page
// size.
const CORTEXT_LAYOUT_DATA_VIEWS_CONFIG = { perPageSizes: [] };
const CARD_MOVE_NOTICE_ID = 'cortext-card-move-failed';
const BULK_LIFECYCLE_CONCURRENCY = 4;
// Cell saves patch their row from the save response, then the page is read
// again once edits pause, so totals, order, formulas and other rows catch up.
const ROW_SAVE_REFRESH_DELAY_MS = 400;
// tech-debt.md#td-dataviews-list-row-hooks: DataViews ties list focus to its own selection. Cortext
// uses blank-row clicks and keyboard activation to open the row instead.
const EMPTY_DATA_VIEW_SELECTION = [];
const LIST_ROW_EMPTY_CLICK_TARGET_SELECTOR = '.dataviews-view-list__item';
const CELL_LINK_SELECTOR = `.cortext-editable-cell ${ NESTED_LINK_SELECTOR }`;
const ignoreDataViewsSelectionChange = () => {};
const SELECT_ALL_CHECKBOX_SELECTOR =
	'.dataviews-view-table-selection-checkbox, thead .dataviews-view-table__checkbox-column';

// DataViews checkboxes come from `@wordpress/ui`, which forwards each click to
// a hidden native input placed next to the visible control. Read that second
// click as a click on the control so it keeps the selection intent.
function getSelectionClickTarget( target ) {
	if ( target.matches( 'input[type="checkbox"][aria-hidden="true"]' ) ) {
		return target.previousElementSibling ?? target;
	}
	return target;
}

// tech-debt.md#td-dataviews-selection-page-local: after a header select-all,
// DataViews moves focus to its own toolbar, which Cortext hides. Land on the
// footer's select-all checkbox when focus would otherwise be lost.
function moveLostFocusToFooterCheckbox( wrapper ) {
	window.requestAnimationFrame( () => {
		const ownerDocument = wrapper?.ownerDocument;
		const active = ownerDocument?.activeElement;
		if (
			active &&
			active !== ownerDocument.body &&
			! active.closest( '[inert]' )
		) {
			return;
		}
		wrapper
			.querySelector(
				'.dataviews-bulk-actions-footer__container .dataviews-view-table-selection-checkbox input'
			)
			?.focus();
	} );
}

export default function CollectionDataViews( {
	collectionId,
	view,
	// Identifies which saved view `view` is. Changing it means a different
	// view, not an edit to the current one.
	viewKey,
	onChangeView,
	defaultLayouts = DEFAULT_LAYOUTS,
	header,
	empty,
	invalid,
	error,
	onReady,
	revealFieldId = null,
	onFieldRevealed,
	surfaceFocusRequest = null,
	isEditorSurfaceDisplayed = false,
	isSurfaceFocusPending = false,
	isSurfaceFocusReadOnly = false,
	completeSurfaceFocus,
} ) {
	const { fields, collection, isResolving, fieldsResolved } =
		useCollectionFieldsContext();
	const { invalidateResolution, receiveEntityRecords } =
		useDispatch( 'core' );
	const { createErrorNotice, createSuccessNotice } =
		useDispatch( 'core/notices' );
	const { touchRecent } = useRecents();
	// Field IDs from the last schema sync. We use this to auto-show fields
	// the user just created. `null` on first run means the saved view should
	// stay untouched.
	const knownFieldIdsRef = useRef( null );
	// Known as soon as the two properties are, before the rows reload.
	const subItemsSettings = useSelect(
		( select ) => selectSubItemsSettings( select, collectionId ),
		[ collectionId ]
	);
	// The Parent column sub-items came with, which the table doesn't scroll to.
	const addedParentFieldRef = useRef( null );

	// A grouped view groups by a field of its own, sortable here so rows sorted on the client keep its groups
	// in order, and not in DataViews' sort menu.
	const availableFields = useMemo(
		() =>
			withGroupBucketField(
				collectionViewFields( fields ),
				savedGroupBy( {
					groupBy: view?.groupBy,
					groupByField: view?.groupByField,
				} )
			),
		[ fields, view?.groupBy, view?.groupByField ]
	);
	const dataViewsView = useMemo(
		() =>
			adaptViewForDataViews( {
				...view,
				filters: filterBarFilters( view?.filters, availableFields ),
			} ),
		[ view, availableFields ]
	);
	const viewRef = useRef( view );
	viewRef.current = view;
	const availableFieldsRef = useRef( availableFields );
	availableFieldsRef.current = availableFields;
	const onChangeViewRef = useRef( onChangeView );
	onChangeViewRef.current = onChangeView;
	const onDataViewsChange = useCallback( ( nextView ) => {
		onChangeViewRef.current( {
			...mergeDataViewsChange( viewRef.current, nextView ),
			filters: mergeFilterBarFilters(
				viewRef.current?.filters,
				nextView.filters,
				availableFieldsRef.current
			),
		} );
	}, [] );
	const onChangeLayoutType = useCallback( ( type ) => {
		onChangeViewRef.current( changeLayoutType( viewRef.current, type ) );
	}, [] );
	const onChangeGroupBy = useCallback( ( groupBy ) => {
		onChangeViewRef.current( { ...viewRef.current, groupBy } );
	}, [] );
	const onChangeFilters = useCallback( ( filters ) => {
		onChangeViewRef.current( { ...viewRef.current, filters, page: 1 } );
	}, [] );
	const onChangeSort = useCallback( ( sort ) => {
		onChangeViewRef.current( { ...viewRef.current, sort } );
	}, [] );
	const onChangeLayoutSettings = useCallback(
		( settings ) =>
			onDataViewsChange( {
				...dataViewsView,
				layout: { ...dataViewsView.layout, ...settings },
			} ),
		[ dataViewsView, onDataViewsChange ]
	);

	// Compute a reconciled view synchronously so that useCollectionRows
	// never fetches with stale/deleted field references or a sort its field
	// no longer supports. While fields are still resolving we don't know
	// which IDs are valid, so defer the fetch.
	const reconciledView = useMemo( () => {
		if ( isResolving ) {
			return view;
		}
		const validIds = new Set( availableFields.map( ( f ) => f.id ) );
		return normalizeView( view, validIds, { fields: availableFields } );
	}, [ view, availableFields, isResolving ] );

	// A table or a list without groups, search or filters shows sub-items
	// under their parent, so it reads its top level and each open row's sub-items.
	const canNest = canNestView( reconciledView );
	const {
		data,
		collection: rowsCollection,
		calculations: serverCalculations,
		paginationInfo: serverPaginationInfo,
		lastValidPage,
		loadSeq,
		isLoading,
		hasResolved: rowsReadResolved,
		error: rowError,
		refresh,
		mutateRows,
		patchRow,
		queryMode,
		isFilteredByServer,
		queryArgs,
	} = useCollectionRows(
		isResolving ? null : collectionId,
		reconciledView,
		availableFields,
		{
			// A board or a calendar shows every row that passes the filters,
			// so it loads them all, and searches and sorts them here.
			forceClient: isCortextLayout( view?.type ),
			topLevel: canNest,
		}
	);
	// The collection's parent and sub-items properties, when it has sub-items.
	const subItemFields = rowsCollection?.sub_items ?? null;
	const isNested = canNest && Boolean( subItemFields );

	useEffect( () => {
		if ( view?.type ) {
			countFeature( view.type );
		}
	}, [ view?.type ] );

	const isTableLayout = view?.type === 'table';
	const isGridLayout = view?.type === 'grid';
	const isListLayout = view?.type === 'list';
	const isBoardLayout = view?.type === BOARD_LAYOUT_TYPE;
	const isCalendarLayout = view?.type === CALENDAR_LAYOUT_TYPE;
	const isOwnLayout = isBoardLayout || isCalendarLayout;
	// The server refuses new rows in a collection the user can't edit.
	const canAddRows = rowsCollection?.can_add_rows === true;
	let skeletonLayout = 'table';
	if ( isGridLayout || isOwnLayout ) {
		skeletonLayout = 'grid';
	} else if ( isListLayout ) {
		skeletonLayout = 'list';
	}
	const supportsRowSelection = isTableLayout || isGridLayout;
	const isServerPaginated = queryMode === 'server';

	// A page past the end is still loading: the view is about to step back,
	// so it shows the skeleton rather than an empty collection.
	const rowsResolved = rowsReadResolved && ! lastValidPage;
	useEffect( () => {
		if ( lastValidPage ) {
			onChangeViewRef.current( {
				...viewRef.current,
				page: lastValidPage,
			} );
		}
	}, [ lastValidPage ] );
	const dataViewFields = useMemo(
		() =>
			availableFields.map( ( field ) => ( {
				...field,
				icon: dataViewFieldIcon( field ),
				...( field.id.startsWith( GROUP_BUCKET_PREFIX )
					? { enableSorting: false }
					: {} ),
			} ) ),
		[ availableFields ]
	);
	const isRowsLoadingShell = ! rowsResolved && data.length === 0;
	// Treat field loading and first-page row loading as one shell state. While
	// either is still running, hide DataViews chrome and show the rows skeleton
	// so the user does not see three quick states: generic placeholder, empty
	// DataViews chrome, then real rows. The skeleton fades in only when loading
	// takes a moment, so rows can replace it as soon as they arrive.
	const showLoadingShell = isResolving || isRowsLoadingShell;

	const tableWrapperRef = useRef( null );
	// The loading shell hides the tabs and controls, and a hidden element loses
	// the focus. What had it takes it back when the shell goes, unless the
	// person has moved somewhere else.
	const focusedBeforeShellRef = useRef( null );
	useLayoutEffect( () => {
		const wrapper = tableWrapperRef.current;
		if ( ! wrapper ) {
			return;
		}
		const { ownerDocument } = wrapper;
		const { activeElement, body } = ownerDocument;
		if ( showLoadingShell ) {
			focusedBeforeShellRef.current = wrapper.contains( activeElement )
				? activeElement
				: null;
			return;
		}
		if ( activeElement === body && ownerDocument.hasFocus() ) {
			focusedBeforeShellRef.current?.focus();
		}
		focusedBeforeShellRef.current = null;
	}, [ showLoadingShell ] );
	const claimEditingKeysRef = useClaimEditingKeys( {
		escapeWithin: CELL_SELECTOR,
	} );
	const tabBetweenValuesRef = useTabBetweenValues();
	const cellGridRef = useCellGrid( isTableLayout );
	const dataViewRef = useMergeRefs( [
		tableWrapperRef,
		claimEditingKeysRef,
		tabBetweenValuesRef,
		cellGridRef,
	] );
	const surfaceFocusRequestRef = useRef( surfaceFocusRequest );
	surfaceFocusRequestRef.current = surfaceFocusRequest;
	const claimedSurfaceFocusTokenRef = useRef( null );
	const [ localRevealFieldId, setLocalRevealFieldId ] = useState( null );
	const pendingRevealFieldId = revealFieldId ?? localRevealFieldId;
	const requestRevealCreatedField = useCallback( ( created ) => {
		const fieldId = toDataViewId( created?.id );
		if ( fieldId ) {
			setLocalRevealFieldId( fieldId );
		}
	}, [] );
	// editRequest is the "open this cell for editing" channel: cells that
	// match its `{ rowId, fieldId }` flip to edit mode and clear it. Used
	// to open the title of a fresh row.
	const [ editRequest, setEditRequest ] = useState( null );
	const clearEditRequest = useCallback( () => setEditRequest( null ), [] );
	const [ optionOverrides, setOptionOverrides ] = useState( {} );
	const updateFieldOptions = useCallback( ( recordId, nextOptions ) => {
		const fieldId = `field-${ recordId }`;
		const elements = elementsFromOptions( nextOptions ) || [];
		setOptionOverrides( ( current ) => ( {
			...current,
			[ fieldId ]: elements,
		} ) );
	}, [] );
	const [ formatOverrides, setFormatOverrides ] = useState( {} );
	const updateFieldFormat = useCallback( ( recordId, nextFormat ) => {
		const fieldId = `field-${ recordId }`;
		setFormatOverrides( ( current ) => ( {
			...current,
			[ fieldId ]: nextFormat ?? null,
		} ) );
	}, [] );

	// Says why a view shows nothing when it's the view's own filter.
	const emptyMessage =
		empty ??
		( ! view?.search && usableFilters( view?.filters ).length > 0
			? __( 'No documents match this view’s filter.', 'cortext' )
			: undefined );
	// What's left to do to rows that don't come as a finished page.
	const clientView = useMemo(
		() => ( {
			...dataViewsView,
			filters: isFilteredByServer ? [] : view?.filters ?? [],
		} ),
		[ dataViewsView, isFilteredByServer, view?.filters ]
	);
	const { data: pageRows, paginationInfo: clientPaginationInfo } =
		useMemo( () => {
			if ( isServerPaginated ) {
				return {
					data,
					paginationInfo: serverPaginationInfo,
				};
			}
			return filterSortAndPaginateWithGroups(
				data,
				clientView,
				availableFields
			);
		}, [
			data,
			clientView,
			availableFields,
			isServerPaginated,
			serverPaginationInfo,
		] );
	const { data: dataFilteredForCalculations } = useMemo( () => {
		if ( isServerPaginated ) {
			return { data };
		}
		const calculationView = { ...clientView };
		// tech-debt.md#td-dataviews-layout-slots: summaries need the filtered row set before
		// pagination, which DataViews does not expose as a separate result.
		delete calculationView.page;
		delete calculationView.perPage;
		return filterSortAndPaginateWithGroups(
			data,
			calculationView,
			availableFields
		);
	}, [ data, clientView, availableFields, isServerPaginated ] );
	const activePaginationInfo = isServerPaginated
		? serverPaginationInfo
		: clientPaginationInfo;

	// The server orders sub-items like the page; a view that sorts in the
	// browser orders each parent's here.
	const sortSubItems = useMemo(
		() =>
			isServerPaginated
				? undefined
				: ( level ) =>
						filterSortAndPaginateWithGroups(
							level,
							{ sort: dataViewsView?.sort },
							availableFields
						).data,
		[ availableFields, dataViewsView?.sort, isServerPaginated ]
	);
	const showSubItemsError = useCallback( () => {
		createErrorNotice( __( "Couldn't load the sub-items.", 'cortext' ), {
			id: 'cortext-sub-items-load-failed',
			type: 'snackbar',
		} );
	}, [ createErrorNotice ] );
	// The page's rows, with the sub-items of each open row after it.
	const {
		rows: dataFiltered,
		depths: subItemDepths,
		expandedIds: expandedRowIds,
		expandRow,
		toggleRow,
		loadSubItems,
		moveRow: moveNestedRow,
		patchRow: patchSubItemRow,
	} = useSubItemRows( {
		collectionId,
		isNested,
		rows: pageRows,
		loadSeq,
		queryArgs,
		sortRows: sortSubItems,
		onError: showSubItemsError,
	} );
	// What the title cell needs to show a row's place: how deep each row
	// sits, which rows are open, and how to open or close one.
	const subItems = useMemo(
		() =>
			isNested
				? {
						depths: subItemDepths,
						expandedIds: expandedRowIds,
						toggleRow,
				  }
				: null,
		[ expandedRowIds, isNested, subItemDepths, toggleRow ]
	);
	// DataViews changes its scroll wrapper while loading. For a background row
	// refresh, keep the painted rows steady; our shell covers the empty load.
	const showDataViewsLoading = isLoading && dataFiltered.length === 0;

	const dataFilteredInRenderOrder = useMemo(
		() =>
			rowsInDataViewRenderOrder(
				dataFiltered,
				dataViewsView,
				dataViewFields
			),
		[ dataFiltered, dataViewsView, dataViewFields ]
	);
	const visibleRowIds = useMemo(
		() => rowIds( dataFilteredInRenderOrder ),
		[ dataFilteredInRenderOrder ]
	);
	const visibleRowsById = useMemo(
		() =>
			new Map(
				dataFiltered.map( ( row ) => [ normalizeRowId( row.id ), row ] )
			),
		[ dataFiltered ]
	);
	const findVisibleRow = useCallback(
		( id ) => visibleRowsById.get( normalizeRowId( id ) ),
		[ visibleRowsById ]
	);
	const [ selectedRowIds, setSelectedRowIds ] = useState( [] );
	const [ selectedRowsById, setSelectedRowsById ] = useState( {} );
	const [ selectionAnchorId, setSelectionAnchorId ] = useState( null );
	// tech-debt.md#td-document-layer-thin: DataViews only gives layouts the current-page
	// selection, so Cortext owns off-page ids and click-intent merging.
	const selectionInteractionRef = useRef( null );

	const cacheSelectedRows = useCallback(
		( ids ) => {
			setSelectedRowsById( ( current ) => {
				let next = current;
				ids.forEach( ( id ) => {
					const row = visibleRowsById.get( normalizeRowId( id ) );
					if ( ! row ) {
						return;
					}
					if ( next === current ) {
						next = { ...current };
					}
					next[ normalizeRowId( id ) ] = row;
				} );
				return next;
			} );
		},
		[ visibleRowsById ]
	);

	const selectedRows = useMemo(
		() =>
			selectedRowIds
				.map(
					( id ) =>
						selectedRowsById[ id ] ?? visibleRowsById.get( id )
				)
				.filter( Boolean ),
		[ selectedRowIds, selectedRowsById, visibleRowsById ]
	);

	const updateSelectedRowIds = useCallback(
		( updater ) => {
			setSelectedRowIds( ( current ) => {
				const next =
					typeof updater === 'function'
						? updater( current )
						: updater;
				cacheSelectedRows( next );
				return next;
			} );
		},
		[ cacheSelectedRows ]
	);

	// In a grouped view a document can show in several places, all selected
	// when it is.
	const selectedPlaces = useMemo( () => {
		const repeated = dataFiltered.filter(
			( row ) =>
				row.group?.repeat &&
				selectedRowIds.includes( normalizeRowId( row.id ) )
		);
		return repeated.length > 0
			? [ ...selectedRowIds, ...repeated.map( placeId ) ]
			: selectedRowIds;
	}, [ dataFiltered, selectedRowIds ] );

	const onChangeSelection = useCallback(
		( nextVisiblePlaces ) => {
			if ( ! supportsRowSelection ) {
				return;
			}
			const interaction = selectionInteractionRef.current ?? {};
			selectionInteractionRef.current = null;
			if ( ! interaction.type ) {
				return;
			}
			updateSelectedRowIds( ( current ) =>
				applyVisibleSelectionChange(
					current,
					selectedDocuments( nextVisiblePlaces, selectedPlaces ),
					visibleRowIds,
					interaction
				)
			);
			if ( interaction.targetId ) {
				setSelectionAnchorId( interaction.targetId );
			}
			if ( interaction.source === 'select-all' ) {
				moveLostFocusToFooterCheckbox( tableWrapperRef.current );
			}
		},
		[
			selectedPlaces,
			supportsRowSelection,
			updateSelectedRowIds,
			visibleRowIds,
		]
	);
	const dataViewsSelectionProps = useMemo( () => {
		if ( supportsRowSelection ) {
			return {
				selection: selectedPlaces,
				onChangeSelection,
			};
		}

		// DataViews list keeps an internal selected row when uncontrolled.
		// Cortext uses list clicks for row open / cell edit, so keep selection
		// controlled and empty in this layout.
		if ( isListLayout ) {
			return {
				selection: EMPTY_DATA_VIEW_SELECTION,
				onChangeSelection: ignoreDataViewsSelectionChange,
			};
		}

		return {};
	}, [
		isListLayout,
		onChangeSelection,
		selectedPlaces,
		supportsRowSelection,
	] );

	const clearSelection = useCallback( () => {
		setSelectedRowIds( [] );
		setSelectedRowsById( {} );
		setSelectionAnchorId( null );
	}, [] );

	const toggleVisibleRows = useCallback( () => {
		updateSelectedRowIds( ( current ) =>
			toggleVisibleSelection( current, visibleRowIds )
		);
	}, [ updateSelectedRowIds, visibleRowIds ] );

	const captureSelectionIntent = useCallback(
		( event ) => {
			if ( ! supportsRowSelection ) {
				return;
			}
			selectionInteractionRef.current = null;
			if ( ! event.target?.closest ) {
				return;
			}
			const target = getSelectionClickTarget( event.target );
			if ( target.closest( '.dataviews-footer' ) ) {
				return;
			}

			if ( target.closest( SELECT_ALL_CHECKBOX_SELECTOR ) ) {
				selectionInteractionRef.current = {
					type: 'merge',
					source: 'select-all',
				};
				return;
			}

			const rowInfo = findDataViewItemFromEvent(
				event,
				tableWrapperRef.current,
				isGridLayout ? 'grid' : 'table',
				dataFilteredInRenderOrder
			);

			if ( target.closest( '.dataviews-selection-checkbox' ) ) {
				selectionInteractionRef.current = {
					type: 'merge',
					source: 'checkbox',
					targetId: rowInfo?.id,
				};
				return;
			}

			if (
				target.closest( INTERACTIVE_DATA_VIEW_ITEM_IGNORE_SELECTOR )
			) {
				return;
			}

			if ( ! rowInfo ) {
				return;
			}

			if ( event.shiftKey ) {
				event.preventDefault();
				event.stopPropagation();
				const nextVisibleSelection = rangeSelection(
					visibleRowIds,
					selectionAnchorId,
					rowInfo.id
				);
				updateSelectedRowIds( ( current ) =>
					mergeVisibleSelection(
						current,
						nextVisibleSelection,
						visibleRowIds
					)
				);
				setSelectionAnchorId( rowInfo.id );
				return;
			}

			if ( event.metaKey || event.ctrlKey ) {
				selectionInteractionRef.current = {
					type: 'merge',
					targetId: rowInfo.id,
				};
				return;
			}

			setSelectionAnchorId( rowInfo.id );
		},
		[
			dataFilteredInRenderOrder,
			isGridLayout,
			selectionAnchorId,
			supportsRowSelection,
			updateSelectedRowIds,
			visibleRowIds,
		]
	);

	// Inline field saves still in flight, registered with the active editor so
	// every archive or trash waits for them instead of racing them to the
	// server, including one started from the sidebar on this collection.
	const pendingRowFieldSaves = useRef( new Set() );
	// Board and calendar drops save one at a time on this chain, which never
	// rejects.
	const cardMovesRef = useRef( Promise.resolve() );
	const {
		flushActiveEditor,
		lockEditors,
		registerPendingSaves,
		waitForOpenDocuments,
	} = useActiveEditor();
	useEffect(
		() =>
			registerPendingSaves( async () => {
				await cardMovesRef.current;
				const results = await Promise.allSettled( [
					...pendingRowFieldSaves.current,
				] );
				return results.every(
					( result ) => result.status === 'fulfilled'
				);
			} ),
		[ registerPendingSaves ]
	);
	const rowSaveRefreshTimer = useRef( null );
	// Board and calendar drops still waiting to save. A refresh before
	// they're done would show their cards back where they were. A read already under way
	// when a drop lands can still do that for a moment; the refresh after the
	// last drop puts the card back.
	const pendingCardMoves = useRef( 0 );
	const scheduleRowSaveRefresh = useCallback( () => {
		clearTimeout( rowSaveRefreshTimer.current );
		rowSaveRefreshTimer.current = setTimeout( () => {
			rowSaveRefreshTimer.current = null;
			// The last save to settle schedules the refresh again.
			if (
				pendingRowFieldSaves.current.size > 0 ||
				pendingCardMoves.current > 0
			) {
				return;
			}
			refresh();
			notifyCollectionRowsChanged( collectionId );
		}, ROW_SAVE_REFRESH_DELAY_MS );
	}, [ collectionId, refresh ] );
	useEffect(
		() => () => {
			// Other views of this collection still need the refresh this one
			// was holding back.
			if ( rowSaveRefreshTimer.current ) {
				clearTimeout( rowSaveRefreshTimer.current );
				rowSaveRefreshTimer.current = null;
				notifyCollectionRowsChanged( collectionId );
			}
		},
		[ collectionId ]
	);
	const saveRowDocumentField = useSaveRowDocumentField();
	const saveRowField = useCallback(
		async ( rowId, fieldId, value ) => {
			if ( ! collectionId || ! rowId ) {
				return null;
			}
			const save = saveRowDocumentField( rowId, fieldId, value );
			pendingRowFieldSaves.current.add( save );
			const settleSave = () => {
				pendingRowFieldSaves.current.delete( save );
				scheduleRowSaveRefresh();
			};
			save.then( settleSave, settleSave );
			const updated = await save;
			patchRow( updated );
			patchSubItemRow( updated );
			return updated;
		},
		[
			collectionId,
			patchRow,
			patchSubItemRow,
			saveRowDocumentField,
			scheduleRowSaveRefresh,
		]
	);

	// Cards keep the place they're dropped at while the view has no sort of
	// its own.
	const canPlaceBoardCards =
		! view?.sort?.field || view.sort.field === MANUAL_SORT_ID;
	const rowsDataRef = useRef( data );
	rowsDataRef.current = data;
	// A card dropped on the calendar takes the dates of the day it lands on.
	// A card dropped on the board takes its column's value and, when the
	// view is ordered by hand, the place it was dropped at. The card moves at
	// once; the saves go out one drop at a time, so each drop's neighbors
	// already hold the places the drops before it gave them, and the board
	// reads the rows again only once the last drop is saved. When the value
	// can't be saved the card goes back; when only the place can't, the card
	// stays in its new column and that read puts it where the server has it.
	const moveCardRow = useCallback(
		( row, fieldId, value, position ) => {
			let nextData = rowsDataRef.current;
			if ( value !== undefined ) {
				nextData = nextData.map( ( item ) =>
					item.id === row.id
						? {
								...item,
								meta: { ...item.meta, [ fieldId ]: value },
						  }
						: item
				);
			}
			if ( position ) {
				nextData = placeRow( nextData, row.id, position );
			}
			mutateRows( nextData );
			pendingCardMoves.current += 1;
			// A move waits for the ones before it, here in the page: closing
			// it meanwhile would lose the move.
			const saved = warnBeforeLeaving();

			const save = async () => {
				try {
					if ( value !== undefined ) {
						await saveRowField( row.id, fieldId, value );
					}
				} catch {
					const previousValue = row.meta?.[ fieldId ] ?? null;
					mutateRows( ( rows ) =>
						rows.map( ( item ) =>
							item.id === row.id
								? {
										...item,
										meta: {
											...item.meta,
											[ fieldId ]: previousValue,
										},
								  }
								: item
						)
					);
					createErrorNotice(
						__( "Couldn't move the card.", 'cortext' ),
						{ id: CARD_MOVE_NOTICE_ID, type: 'snackbar' }
					);
					return;
				}
				if ( ! position ) {
					return;
				}
				try {
					await postRowReorder(
						collectionId,
						row.id,
						position,
						viewRef.current?.sort ?? null
					);
				} catch {
					createErrorNotice(
						__( "Couldn't keep the card's place.", 'cortext' ),
						{ id: CARD_MOVE_NOTICE_ID, type: 'snackbar' }
					);
				}
			};
			const settle = () => {
				saved();
				pendingCardMoves.current -= 1;
				scheduleRowSaveRefresh();
			};
			cardMovesRef.current = cardMovesRef.current
				.then( save )
				.then( settle );
			return cardMovesRef.current;
		},
		[
			collectionId,
			createErrorNotice,
			mutateRows,
			saveRowField,
			scheduleRowSaveRefresh,
		]
	);

	const dataViewLayoutType = dataViewsLayoutType( view?.type );
	const mutationContext = useMemo(
		() => ( {
			saveRowField,
			canEditCells:
				isTableLayout || isGridLayout || isListLayout || isOwnLayout,
			layoutType: dataViewLayoutType,
			editRequest,
			clearEditRequest,
			optionOverrides,
			updateFieldOptions,
			formatOverrides,
			updateFieldFormat,
			refreshRows: refresh,
		} ),
		[
			saveRowField,
			dataViewLayoutType,
			isOwnLayout,
			isGridLayout,
			isListLayout,
			isTableLayout,
			editRequest,
			clearEditRequest,
			optionOverrides,
			updateFieldOptions,
			formatOverrides,
			updateFieldFormat,
			refresh,
		]
	);

	// `editTitle: false` leaves the title alone, for a row that opens instead.
	const onCreated = useCallback(
		( created, { editTitle = true } = {} ) => {
			// In an unconstrained view, rows append to the stored order, so the
			// new row belongs on the last page. Search, filters, and explicit
			// sorts make that guess unsafe; refresh in place instead.
			//
			// tech-debt.md#td-rows-not-in-core-data: lastPage arithmetic is optimistic against
			// possibly stale paginationInfo. A board or a calendar has no
			// pages.
			const nextView = isOwnLayout
				? view
				: nextViewAfterRowCreated( view, activePaginationInfo );
			if ( nextView !== view ) {
				onChangeView( nextView );
			} else {
				refresh();
			}
			if ( created?.id && editTitle ) {
				setEditRequest( { rowId: created.id, fieldId: 'title' } );
			}
		},
		[ refresh, view, activePaginationInfo, isOwnLayout, onChangeView ]
	);

	// The board's columns each create rows with their own value, in place of
	// the footer's New. A card has no title field to type in, so the new row
	// opens.
	const renderBoardNewRow = ( presetMeta ) => (
		<DataViewNewRowButton
			collectionId={ collectionId }
			view={ view }
			fields={ fields }
			onCreated={ ( created ) => {
				onCreated( created );
				requestOpenRow( created );
			} }
			presetMeta={ presetMeta }
			presentation="board-column"
		/>
	);
	// A calendar day creates rows on its date, and opens them like the board.
	const renderCalendarNewRow = ( presetMeta, label ) => (
		<DataViewNewRowButton
			collectionId={ collectionId }
			view={ view }
			fields={ fields }
			onCreated={ ( created ) => {
				onCreated( created );
				requestOpenRow( created );
			} }
			presetMeta={ presetMeta }
			presentation="calendar-day"
			label={ label }
		/>
	);

	const previousVisibleFieldsRef = useRef( null );
	const savedRowDetailMode = getRowDetailMode( view );
	const postType = collectionId ? 'crtxt_document' : null;
	const { openDocument, closeDocument, registerPeekSource } =
		useDocumentPeekActions();
	const openRowId = useOpenDocumentId();

	// Keep the table's row context with the peek. The host uses it for
	// next/previous, refresh, and writing mode changes back to this view. Refs
	// keep row order current without replacing the source object each render.
	const rowsRef = useRef( null );
	const rowListSubscribersRef = useRef( new Set() );
	rowsRef.current = dataFiltered;
	useEffect( () => {
		rowListSubscribersRef.current.forEach( ( listener ) => listener() );
	}, [ dataFiltered ] );
	const subscribeToRowList = useCallback( ( listener ) => {
		rowListSubscribersRef.current.add( listener );
		return () => {
			rowListSubscribersRef.current.delete( listener );
		};
	}, [] );
	const source = useMemo(
		() => ( {
			kind: 'collection',
			collectionId,
			// Previous and Next in the peek only step through rows the user
			// can open, like the table's own Open buttons.
			getRowList: () => ( rowsRef.current ?? [] ).filter( canEditRow ),
			subscribeToRowList,
			refresh,
			updateFieldOptions,
			updateFieldFormat,
			onModeChange: ( mode ) => {
				onChangeViewRef.current(
					withRowDetailMode( viewRef.current, mode )
				);
			},
		} ),
		[
			collectionId,
			refresh,
			subscribeToRowList,
			updateFieldFormat,
			updateFieldOptions,
		]
	);

	// A peek rebuilt from the address picks up this table when it holds the
	// peeked document.
	useEffect(
		() => registerPeekSource( source ),
		[ registerPeekSource, source ]
	);

	const requestOpenRow = useCallback(
		( row ) => {
			// Opening loads the row for editing, so rows the user can't edit
			// stay closed.
			if ( ! row?.id || ! canEditRow( row ) ) {
				return;
			}
			if ( String( row.id ) === String( openRowId ) ) {
				return;
			}
			openDocument( {
				id: row.id,
				slug: row.slug ?? '',
				postType,
				collectionId,
				preferredMode: savedRowDetailMode,
				source,
			} );
		},
		[
			collectionId,
			openDocument,
			openRowId,
			postType,
			savedRowDetailMode,
			source,
		]
	);

	// The view bar's New opens the row it makes: it lands away from the
	// button, at the end of the table or in a board column.
	const toolbarNewRow = (
		<DataViewNewRowButton
			collectionId={ collectionId }
			view={ view }
			fields={ fields }
			onCreated={ ( created ) => {
				onCreated( created, { editTitle: false } );
				requestOpenRow( created );
			} }
			presentation="toolbar"
		/>
	);

	const isNarrow = useViewportMatch( 'medium', '<' );
	const openRowActionContext = useMemo(
		() => ( {
			enabled:
				isTableLayout || isGridLayout || isListLayout || isOwnLayout,
			icon: ROW_DETAIL_MODE_ICONS[ savedRowDetailMode ],
			openRowId,
			requestOpenRow,
			showInlineOpen: isTableLayout,
			subItems,
			showOpenLabel: ! isNarrow,
		} ),
		[
			isOwnLayout,
			isGridLayout,
			isListLayout,
			isNarrow,
			isTableLayout,
			openRowId,
			requestOpenRow,
			savedRowDetailMode,
			subItems,
		]
	);
	const handleDataViewClick = useCallback(
		( event ) => {
			let clickLayout = null;
			if ( isGridLayout ) {
				clickLayout = 'grid';
			} else if ( isListLayout ) {
				clickLayout = 'list';
			}
			if ( ! clickLayout || event.defaultPrevented ) {
				return;
			}
			if (
				event.metaKey ||
				event.ctrlKey ||
				event.shiftKey ||
				event.altKey
			) {
				return;
			}
			const target = event.target;
			if ( ! target?.closest ) {
				return;
			}
			if (
				target.closest( INTERACTIVE_DATA_VIEW_ITEM_IGNORE_SELECTOR )
			) {
				return;
			}
			const rowInfo = findDataViewItemFromEvent(
				event,
				tableWrapperRef.current,
				clickLayout,
				dataFilteredInRenderOrder
			);
			if ( ! rowInfo?.row ) {
				return;
			}
			requestOpenRow( rowInfo.row );
		},
		[
			dataFilteredInRenderOrder,
			isGridLayout,
			isListLayout,
			requestOpenRow,
		]
	);
	const handleDataViewPointerDownCapture = useCallback(
		( event ) => {
			if ( ! isListLayout || event.defaultPrevented ) {
				return;
			}
			if ( event.button !== undefined && event.button !== 0 ) {
				return;
			}
			if (
				event.metaKey ||
				event.ctrlKey ||
				event.shiftKey ||
				event.altKey
			) {
				return;
			}
			const target = event.target;
			if ( ! target?.closest ) {
				return;
			}
			if (
				target.closest( INTERACTIVE_DATA_VIEW_ITEM_IGNORE_SELECTOR )
			) {
				return;
			}
			if ( ! target.closest( LIST_ROW_EMPTY_CLICK_TARGET_SELECTOR ) ) {
				return;
			}
			const rowInfo = findDataViewItemFromEvent(
				event,
				tableWrapperRef.current,
				'list',
				dataFilteredInRenderOrder
			);
			if ( ! rowInfo?.row ) {
				return;
			}
			event.preventDefault();
			event.stopPropagation();
			requestOpenRow( rowInfo.row );
		},
		[ dataFilteredInRenderOrder, isListLayout, requestOpenRow ]
	);
	const handleDataViewKeyDownCapture = useCallback(
		( event ) => {
			if ( ! isListLayout || event.defaultPrevented ) {
				return;
			}
			const target = event.target;
			if (
				! target?.closest ||
				! target.matches?.( LIST_ROW_EMPTY_CLICK_TARGET_SELECTOR )
			) {
				return;
			}

			const wrapper = tableWrapperRef.current;
			const rowElement = target.closest( DATA_VIEW_LIST_ROW_SELECTOR );
			if (
				! wrapper ||
				! rowElement ||
				! wrapper.contains( rowElement )
			) {
				return;
			}

			if ( event.key === 'Enter' || event.key === ' ' ) {
				const rowInfo = findDataViewItemFromEvent(
					event,
					wrapper,
					'list',
					dataFilteredInRenderOrder
				);
				if ( ! rowInfo?.row ) {
					return;
				}
				event.preventDefault();
				event.stopPropagation();
				requestOpenRow( rowInfo.row );
				return;
			}

			const renderedRows = Array.from(
				wrapper.querySelectorAll( DATA_VIEW_LIST_ROW_SELECTOR )
			);
			const currentIndex = renderedRows.indexOf( rowElement );
			if ( currentIndex < 0 ) {
				return;
			}

			let nextIndex = null;
			if ( event.key === 'ArrowDown' ) {
				nextIndex = Math.min(
					currentIndex + 1,
					renderedRows.length - 1
				);
			} else if ( event.key === 'ArrowUp' ) {
				nextIndex = Math.max( currentIndex - 1, 0 );
			} else if ( event.key === 'Home' ) {
				nextIndex = 0;
			} else if ( event.key === 'End' ) {
				nextIndex = renderedRows.length - 1;
			}

			if ( nextIndex === null || nextIndex === currentIndex ) {
				return;
			}
			const nextTarget = renderedRows[ nextIndex ]?.querySelector(
				LIST_ROW_EMPTY_CLICK_TARGET_SELECTOR
			);
			if ( ! nextTarget ) {
				return;
			}

			event.preventDefault();
			event.stopPropagation();
			nextTarget.focus();
		},
		[ dataFilteredInRenderOrder, isListLayout, requestOpenRow ]
	);
	const handleDataViewClickCapture = useCallback(
		( event ) => {
			// DataViews turns modifier clicks anywhere in a row into row
			// selection. On a link inside a cell, they open the link the
			// browser's way instead (new tab or window).
			if (
				( event.metaKey || event.ctrlKey || event.shiftKey ) &&
				event.target?.closest?.( CELL_LINK_SELECTOR )
			) {
				event.stopPropagation();
				return;
			}
			captureSelectionIntent( event );
			handleDataViewClick( event );
		},
		[ captureSelectionIntent, handleDataViewClick ]
	);

	const [ rowActionError, setRowActionError ] = useState( null );

	const {
		isFavorite: isRowFavorite,
		toggle: toggleRowFavorite,
		disabled: areFavoriteActionsDisabled,
	} = useFavoriteToggle( { onError: setRowActionError } );
	const { setFavorites } = useFavorites();

	const openRowInMode = useCallback(
		( row, mode ) => {
			if ( ! row?.id ) {
				return;
			}
			// Save an explicit side/modal choice before opening. Full is a URL
			// jump, not a saved "open rows like this" preference.
			if ( mode !== 'full' && savedRowDetailMode !== mode ) {
				onChangeView( withRowDetailMode( view, mode ) );
			}
			openDocument( {
				id: row.id,
				slug: row.slug ?? '',
				postType,
				collectionId,
				preferredMode: mode,
				source,
			} );
		},
		[
			collectionId,
			onChangeView,
			openDocument,
			postType,
			savedRowDetailMode,
			source,
			view,
		]
	);

	// What the single-document actions need, so a row action behaves and
	// reports the same as in the sidebar and the inspector. They show their
	// own failures in a snackbar.
	const documentActionCtx = useMemo(
		() => ( {
			createErrorNotice,
			createSuccessNotice,
			flushActiveEditor,
			invalidateResolution,
			lockEditors,
			receiveEntityRecords,
			setFavorites,
			touchRecent,
			waitForOpenDocuments,
		} ),
		[
			createErrorNotice,
			createSuccessNotice,
			flushActiveEditor,
			invalidateResolution,
			lockEditors,
			receiveEntityRecords,
			setFavorites,
			touchRecent,
			waitForOpenDocuments,
		]
	);

	const toggleRowFreeze = useCallback(
		async ( item ) => {
			if ( ! item?.id ) {
				return;
			}
			try {
				await ( item.cortext_frozen
					? unfreezeDocument
					: freezeDocument )( { id: item.id }, documentActionCtx );
			} catch {}
		},
		[ documentActionCtx ]
	);

	// The copy stays out of the way: the table keeps its place, and the
	// snackbar offers to open it.
	const duplicateRow = useCallback(
		async ( row ) => {
			if ( ! collectionId || ! row?.id ) {
				return;
			}
			let created;
			try {
				created = await duplicateDocument( row, documentActionCtx );
			} catch {
				return;
			}
			refresh();
			if ( ! created?.id ) {
				return;
			}
			createSuccessNotice( __( 'Document duplicated.', 'cortext' ), {
				id: 'cortext-document-duplicate-success',
				type: 'snackbar',
				actions: [
					{
						label: __( 'Open', 'cortext' ),
						onClick: () =>
							requestOpenRow( created.post ?? created ),
					},
				],
			} );
		},
		[
			collectionId,
			createSuccessNotice,
			documentActionCtx,
			refresh,
			requestOpenRow,
		]
	);

	const createRowDocument = useCreateRowDocument();
	// The new sub-item shows under its parent, ready for its title. A list's
	// titles aren't edited in place, so there it opens.
	const addSubItem = useCallback(
		async ( row ) => {
			if ( ! collectionId || ! row?.id || ! subItemFields ) {
				return;
			}
			let created;
			try {
				created = await createRowDocument( {
					collectionId,
					meta: { [ subItemFields.parent_field ]: [ row.id ] },
				} );
			} catch ( createError ) {
				createErrorNotice(
					createError?.message ??
						__( "Couldn't create the sub-item.", 'cortext' ),
					{ type: 'snackbar' }
				);
				return;
			}
			expandRow( row.id );
			refresh();
			if ( isTableLayout ) {
				setEditRequest( { rowId: created.id, fieldId: 'title' } );
			} else {
				requestOpenRow( created );
			}
		},
		[
			collectionId,
			createErrorNotice,
			createRowDocument,
			expandRow,
			isTableLayout,
			refresh,
			requestOpenRow,
			subItemFields,
		]
	);

	const showSubItemMove = useCallback(
		( move ) => {
			const nextRows = moveNestedRow( rowsDataRef.current, move );
			rowsDataRef.current = nextRows;
			mutateRows( nextRows );
		},
		[ moveNestedRow, mutateRows ]
	);
	// The documents a move changed may be open or loaded elsewhere, and their
	// editors send every property back when they save.
	const onSubItemMoved = useCallback(
		( { move, back, response } ) => {
			if ( response?.post ) {
				receiveEntityRecords( 'postType', DOCUMENT_POST_TYPE, [
					response.post,
				] );
				[ move.parentId, back.parentId ]
					.filter( Boolean )
					.forEach( ( id ) =>
						invalidateResolution( 'getEntityRecord', [
							'postType',
							DOCUMENT_POST_TYPE,
							id,
						] )
					);
			}
			// This table reads its rows again with the rest.
			notifyCollectionRowsChanged( collectionId );
		},
		[ collectionId, invalidateResolution, receiveEntityRecords ]
	);

	const forgetLifecycleRows = useCallback(
		( deletedIds, options = {} ) => {
			if ( options.clearSelection ) {
				clearSelection();
				return;
			}
			setSelectedRowIds( ( current ) =>
				removeDeletedSelection( current, deletedIds )
			);
			setSelectedRowsById( ( current ) => {
				const deleted = new Set( deletedIds.map( normalizeRowId ) );
				let next = current;
				deleted.forEach( ( id ) => {
					if ( Object.prototype.hasOwnProperty.call( next, id ) ) {
						if ( next === current ) {
							next = { ...current };
						}
						delete next[ id ];
					}
				} );
				return next;
			} );
		},
		[ clearSelection ]
	);

	// Stores the new status of each changed row and waits for any open editor
	// on a cascaded document to reload, so none unlocks on its old status.
	const syncSettledLifecycleRecords = useCallback(
		async ( settledRequests, cascadeKey ) => {
			const results = await settledRequests;
			const cascadeIds = [];
			results.forEach( ( result ) => {
				if ( result.status === 'fulfilled' ) {
					syncLifecycleEntityRecords(
						result.value,
						{ invalidateResolution, receiveEntityRecords },
						cascadeKey
					);
					cascadeIds.push(
						...( result.value?.[ cascadeKey ] ?? [] )
					);
				}
			} );
			if ( cascadeIds.length > 0 ) {
				await waitForOpenDocuments( cascadeIds );
			}
			return results;
		},
		[ invalidateResolution, receiveEntityRecords, waitForOpenDocuments ]
	);

	const requestDeleteRows = useCallback(
		async ( rows, options = {} ) => {
			const nextRows = ( rows ?? [] ).filter( ( row ) => row?.id );
			if ( nextRows.length === 0 || ! postType ) {
				return;
			}

			if ( nextRows.length === 1 ) {
				const [ row ] = nextRows;
				const response = await trashDocument(
					row,
					documentActionCtx
				).catch( () => null );
				if ( ! response ) {
					return;
				}
				const deletedIds = [
					row.id,
					...( response.cascade_deleted ?? [] ),
				].map( normalizeRowId );
				if (
					openRowId &&
					deletedIds.includes( normalizeRowId( openRowId ) )
				) {
					closeDocument();
				}
				forgetLifecycleRows( deletedIds, {
					clearSelection: options.clearSelectionOnSuccess ?? false,
				} );
				refresh();
				return;
			}

			let outcome = false;
			try {
				outcome = await runWithEditorsLocked(
					{ flushActiveEditor, lockEditors },
					() =>
						settleFromTheTop(
							nextRows,
							findVisibleRow,
							'cascade_deleted',
							( batch ) =>
								syncSettledLifecycleRecords(
									allSettledWithConcurrency(
										batch,
										BULK_LIFECYCLE_CONCURRENCY,
										( row ) =>
											requestTrash(
												row.id,
												documentActionCtx
											)
									),
									'cascade_deleted'
								)
						)
				);
			} catch {}
			if ( outcome === false ) {
				createErrorNotice( trashSaveFailureMessage(), {
					id: 'cortext-document-trash-save-error',
					type: 'snackbar',
				} );
				return;
			}

			const deletedIds = [];
			const failedRows = [];
			const { requested, results } = outcome;
			results.forEach( ( result, index ) => {
				const row = requested[ index ];
				if ( result.status === 'fulfilled' ) {
					const response = result.value;
					const cascadeIds = new Set( [
						row.id,
						...( Array.isArray( response?.cascade_deleted )
							? response.cascade_deleted
							: [] ),
					] );
					cascadeIds.forEach( ( id ) =>
						deletedIds.push( normalizeRowId( id ) )
					);
				} else {
					failedRows.push( row );
				}
			} );

			if ( deletedIds.length > 0 ) {
				const deleted = new Set( deletedIds );
				const deletedDocumentIds = new Set(
					deletedIds.map( Number ).filter( ( id ) => id > 0 )
				);
				if ( openRowId && deleted.has( normalizeRowId( openRowId ) ) ) {
					closeDocument();
				}
				forgetLifecycleRows( deletedIds, {
					clearSelection:
						failedRows.length === 0 &&
						( options.clearSelectionOnSuccess ??
							nextRows.length > 1 ),
				} );
				refresh();
				applyInvalidationPack(
					invalidateResolution,
					afterDocumentTrash
				);
				notifySidebarTreeChanged();
				notifyDocumentTrashChanged();
				notifyDocumentArchiveChanged( { action: 'trash' } );
				notifyCollectionRowsChanged();
				// Prune favorites for the documents we just trashed. The server cleans
				// stale entries on the next read, but doing it here keeps the next
				// favorites PUT from sending these document ids back.
				setFavorites( ( current ) =>
					filterFavoritesByDeletedIds( current, deletedDocumentIds )
				).catch( () => {
					// Keep this quiet. The next favorites read asks the server to
					// prune stale documents anyway.
				} );

				const trashedCount = nextRows.filter( ( row ) =>
					deleted.has( normalizeRowId( row.id ) )
				).length;
				const trashedRows = requested.filter(
					( row ) => ! failedRows.includes( row )
				);
				const noticeCtx = {
					createErrorNotice,
					createSuccessNotice,
					invalidateResolution,
					receiveEntityRecords,
				};
				createSuccessNotice(
					sprintf(
						/* translators: %d: number of documents moved to Trash */
						_n(
							'%d document moved to Trash.',
							'%d documents moved to Trash.',
							trashedCount,
							'cortext'
						),
						trashedCount
					),
					{
						id: 'cortext-document-trash-success',
						type: 'snackbar',
						actions: undoAction(
							noticeCtx,
							() =>
								restoreDocuments(
									trashedRows,
									noticeCtx,
									trashedCount
								),
							'cortext-document-trash-success'
						),
					}
				);
			}

			if ( failedRows.length > 0 ) {
				createErrorNotice(
					failedRows.length === requested.length
						? __(
								"Couldn't move selected documents to Trash.",
								'cortext'
						  )
						: sprintf(
								/* translators: %d: number of documents that failed to move to Trash. */
								_n(
									"%d document couldn't be moved to Trash.",
									"%d documents couldn't be moved to Trash.",
									failedRows.length,
									'cortext'
								),
								failedRows.length
						  ),
					{ id: 'cortext-document-trash-error', type: 'snackbar' }
				);
			}
		},
		[
			closeDocument,
			createErrorNotice,
			createSuccessNotice,
			documentActionCtx,
			findVisibleRow,
			flushActiveEditor,
			forgetLifecycleRows,
			invalidateResolution,
			lockEditors,
			openRowId,
			postType,
			receiveEntityRecords,
			refresh,
			setFavorites,
			syncSettledLifecycleRecords,
		]
	);

	const requestArchiveRows = useCallback(
		async ( rows, options = {} ) => {
			const nextRows = ( rows ?? [] ).filter( ( row ) => row?.id );
			if ( nextRows.length === 0 || ! postType ) {
				return;
			}

			const closesOpenRow =
				openRowId &&
				nextRows.some(
					( row ) =>
						normalizeRowId( row.id ) === normalizeRowId( openRowId )
				);

			if ( nextRows.length === 1 ) {
				const [ row ] = nextRows;
				const response = await archiveDocument( row, {
					...documentActionCtx,
					// The open row closes once the editors are saved, before
					// the request, so it never shows as archived.
					beforeRequest: () =>
						closesOpenRow ? closeDocument() : true,
				} ).catch( () => null );
				if ( ! response ) {
					return;
				}
				forgetLifecycleRows(
					( response.archived ?? [ row.id ] ).map( normalizeRowId ),
					{
						clearSelection:
							options.clearSelectionOnSuccess ?? false,
					}
				);
				refresh();
				return;
			}

			let outcome = false;
			try {
				outcome = await runWithEditorsLocked(
					{ flushActiveEditor, lockEditors },
					async () => {
						if ( closesOpenRow && ! ( await closeDocument() ) ) {
							return false;
						}
						return settleFromTheTop(
							nextRows,
							findVisibleRow,
							'archived',
							( batch ) =>
								syncSettledLifecycleRecords(
									allSettledWithConcurrency(
										batch,
										BULK_LIFECYCLE_CONCURRENCY,
										( row ) =>
											apiFetch( {
												path: `/cortext/v1/documents/${ row.id }/archive`,
												method: 'POST',
											} )
									),
									'archived'
								)
						);
					}
				);
			} catch {}
			if ( outcome === false ) {
				createErrorNotice( archiveSaveFailureMessage(), {
					id: 'cortext-document-archive-save-error',
					type: 'snackbar',
				} );
				return;
			}

			const archivedIds = [];
			const failedRows = [];
			const { requested, results } = outcome;
			results.forEach( ( result, index ) => {
				const row = requested[ index ];
				if ( result.status === 'fulfilled' ) {
					const response = result.value;
					const cascadeIds = Array.isArray( response?.archived )
						? response.archived
						: [ row.id ];
					cascadeIds.forEach( ( id ) =>
						archivedIds.push( normalizeRowId( id ) )
					);
				} else {
					failedRows.push( row );
				}
			} );

			if ( archivedIds.length > 0 ) {
				forgetLifecycleRows( archivedIds, {
					clearSelection:
						failedRows.length === 0 &&
						( options.clearSelectionOnSuccess ??
							nextRows.length > 1 ),
				} );
				refresh();
				applyInvalidationPack(
					invalidateResolution,
					afterDocumentTrash
				);
				notifySidebarTreeChanged();
				notifyDocumentArchiveChanged( { action: 'archive' } );
				notifyCollectionRowsChanged();

				const archivedCount = nextRows.filter( ( row ) =>
					archivedIds.includes( normalizeRowId( row.id ) )
				).length;
				const archivedRows = requested.filter(
					( row ) => ! failedRows.includes( row )
				);
				const noticeCtx = {
					createErrorNotice,
					createSuccessNotice,
					invalidateResolution,
					receiveEntityRecords,
				};
				createSuccessNotice(
					sprintf(
						/* translators: %d: number of documents archived */
						_n(
							'%d document archived.',
							'%d documents archived.',
							archivedCount,
							'cortext'
						),
						archivedCount
					),
					{
						id: 'cortext-document-archive-success',
						type: 'snackbar',
						actions: undoAction(
							noticeCtx,
							() =>
								unarchiveDocuments(
									archivedRows,
									noticeCtx,
									archivedCount
								),
							'cortext-document-archive-success'
						),
					}
				);
			}

			if ( failedRows.length > 0 ) {
				createErrorNotice(
					failedRows.length === requested.length
						? __(
								"Couldn't archive selected documents.",
								'cortext'
						  )
						: sprintf(
								/* translators: %d: number of documents that could not be archived */
								_n(
									"%d document couldn't be archived.",
									"%d documents couldn't be archived.",
									failedRows.length,
									'cortext'
								),
								failedRows.length
						  ),
					{ id: 'cortext-document-archive-error', type: 'snackbar' }
				);
			}
		},
		[
			closeDocument,
			createErrorNotice,
			createSuccessNotice,
			documentActionCtx,
			findVisibleRow,
			flushActiveEditor,
			forgetLifecycleRows,
			invalidateResolution,
			lockEditors,
			openRowId,
			postType,
			receiveEntityRecords,
			refresh,
			syncSettledLifecycleRecords,
		]
	);

	const requestArchiveSelectedRows = useCallback( () => {
		requestArchiveRows( selectedRows, { clearSelectionOnSuccess: true } );
	}, [ requestArchiveRows, selectedRows ] );

	const requestDeleteSelectedRows = useCallback( () => {
		requestDeleteRows( selectedRows, { clearSelectionOnSuccess: true } );
	}, [ requestDeleteRows, selectedRows ] );

	const rowActions = useMemo( () => {
		const actions = [];
		// The document itself opens in grid/list, and table has the inline Open
		// button in the title cell. Keep the mode choices in the document menu.
		for ( const mode of [ 'side', 'modal', 'full' ] ) {
			actions.push( {
				id: `open-in-${ mode }`,
				label: ROW_DETAIL_MODE_OPEN_LABELS[ mode ],
				icon: ROW_DETAIL_MODE_ICONS[ mode ],
				// Opening a row loads it for editing.
				isEligible: canEditRow,
				callback: ( items ) => openRowInMode( items?.[ 0 ], mode ),
			} );
		}
		actions.push( {
			id: 'add-row-to-favorites',
			label: __( 'Add to favorites', 'cortext' ),
			icon: starEmpty,
			disabled: areFavoriteActionsDisabled,
			isEligible: ( item ) =>
				canEditRow( item ) && ! isRowFavorite( item ),
			callback: ( items ) => toggleRowFavorite( items?.[ 0 ] ),
		} );
		actions.push( {
			id: 'remove-row-from-favorites',
			label: __( 'Remove from favorites', 'cortext' ),
			icon: starFilled,
			disabled: areFavoriteActionsDisabled,
			isEligible: ( item ) => canEditRow( item ) && isRowFavorite( item ),
			callback: ( items ) => toggleRowFavorite( items?.[ 0 ] ),
		} );
		actions.push( {
			id: 'lock-row',
			label: __( 'Lock', 'cortext' ),
			icon: lock,
			isEligible: ( item ) =>
				canEditRow( item ) && ! item?.cortext_frozen,
			callback: ( items ) => toggleRowFreeze( items?.[ 0 ] ),
		} );
		actions.push( {
			id: 'unlock-row',
			label: __( 'Unlock', 'cortext' ),
			icon: unlock,
			isEligible: ( item ) =>
				canEditRow( item ) && Boolean( item?.cortext_frozen ),
			callback: ( items ) => toggleRowFreeze( items?.[ 0 ] ),
		} );
		// Only where sub-items show under their parent: elsewhere the new
		// one would land out of sight.
		if ( isNested ) {
			actions.push( {
				id: 'add-sub-item',
				label: __( 'Add sub-item', 'cortext' ),
				icon: plus,
				context: 'single',
				isEligible: canEditRow,
				callback: ( items ) => addSubItem( items?.[ 0 ] ),
			} );
		}
		actions.push( {
			id: 'duplicate-row',
			label: __( 'Duplicate', 'cortext' ),
			icon: copy,
			context: 'single',
			isEligible: canEditRow,
			callback: ( items ) => duplicateRow( items?.[ 0 ] ),
		} );
		actions.push( {
			id: 'row-visibility',
			label: __( 'Who can see this document?', 'cortext' ),
			icon: peopleIcon,
			context: 'single',
			isEligible: canEditRow,
			callback: ( items ) => openDocumentVisibility( items?.[ 0 ]?.id ),
		} );
		actions.push( {
			id: 'archive-row',
			label: __( 'Archive', 'cortext' ),
			icon: archiveIcon,
			supportsBulk: true,
			isEligible: canEditRow,
			callback: ( items ) =>
				requestArchiveRows( items, {
					clearSelectionOnSuccess: ( items?.length ?? 0 ) > 1,
				} ),
		} );
		actions.push( {
			id: 'delete-row',
			label: __( 'Move to Trash', 'cortext' ),
			icon: trash,
			isDestructive: true,
			supportsBulk: true,
			isEligible: canEditRow,
			callback: ( items ) =>
				requestDeleteRows( items, {
					clearSelectionOnSuccess: ( items?.length ?? 0 ) > 1,
				} ),
		} );
		return actions;
	}, [
		addSubItem,
		areFavoriteActionsDisabled,
		duplicateRow,
		isNested,
		isRowFavorite,
		openRowInMode,
		requestArchiveRows,
		requestDeleteRows,
		toggleRowFavorite,
		toggleRowFreeze,
	] );

	const dataViewActions = rowActions;

	useEffect( () => {
		selectionInteractionRef.current = null;
		clearSelection();
	}, [ clearSelection, collectionId ] );

	// Reconcile saved view state with the live schema whenever the field
	// set or the saved view changes: seed defaults for a view without
	// columns, then hand off to `normalizeView` to drop references to fields
	// that no longer exist, clamp persisted widths and pin title in fields.
	// Other view settings (perPage, search, layout.density) are left alone.
	useEffect( () => {
		// Skip while we have no data, or while field records are refetching.
		// `fieldRecords` can briefly be empty for a new include query; pruning
		// against that temporary state would wipe the saved `view.fields`
		// until the refetch completes.
		if ( isResolving || ! fieldsResolved ) {
			return;
		}
		const validIds = new Set( availableFields.map( ( f ) => f.id ) );
		const currentView = viewRef.current;
		const currentFields = currentView?.fields ?? [];
		const previouslyKnown = knownFieldIdsRef.current;

		// The Sub-items property starts hidden, even while sub-items are off:
		// once they are on, rows show them nested. Turning sub-items on adds the Parent column in place.
		const columnFields = availableFields.filter(
			( { id } ) => id !== subItemsSettings?.children_field
		);
		const parentFieldId = subItemsSettings?.parent_field;
		if (
			parentFieldId &&
			previouslyKnown &&
			! previouslyKnown.has( parentFieldId )
		) {
			addedParentFieldRef.current = parentFieldId;
		}

		let seededView = currentView;
		if ( currentFields.length === 0 ) {
			// Default to user-created collection fields. System fields stay
			// hidden until enabled from the View config.
			seededView = {
				...currentView,
				fields: columnFields
					.filter( isDefaultVisibleField )
					.map( ( f ) => f.id ),
			};
		}

		let normalized = normalizeView( seededView, validIds, {
			fields: availableFields,
		} );

		// Add fields that just appeared in the schema to `view.fields`.
		// The first run leaves saved views alone. Fields created through
		// Add field go at the end; duplicates and outside schema changes
		// keep the old placement rule.
		normalized = withNewlyVisibleFields(
			normalized,
			columnFields,
			previouslyKnown,
			pendingRevealFieldId
		);

		knownFieldIdsRef.current = validIds;

		if ( normalized !== currentView ) {
			onChangeViewRef.current( normalized, {
				automatic: ! pendingRevealFieldId,
			} );
		}
	}, [
		availableFields,
		isTableLayout,
		isResolving,
		fieldsResolved,
		pendingRevealFieldId,
		subItemsSettings,
		viewKey,
	] );

	// Only the table scrolls to a new column. Grid and list let go of the
	// request as soon as the field is in the view, so switching to the table
	// later doesn't jump to a column created long before.
	useEffect( () => {
		if (
			isTableLayout ||
			! pendingRevealFieldId ||
			! ( view?.fields ?? [] ).includes( pendingRevealFieldId )
		) {
			return;
		}
		if ( localRevealFieldId === pendingRevealFieldId ) {
			setLocalRevealFieldId( null );
		}
		onFieldRevealed?.( pendingRevealFieldId );
	}, [
		isTableLayout,
		pendingRevealFieldId,
		localRevealFieldId,
		onFieldRevealed,
		view?.fields,
	] );

	useLayoutEffect( () => {
		if (
			! isTableLayout ||
			! pendingRevealFieldId ||
			isResolving ||
			! fieldsResolved ||
			showLoadingShell
		) {
			return undefined;
		}
		if ( ! ( view?.fields ?? [] ).includes( pendingRevealFieldId ) ) {
			return undefined;
		}

		const reveal = () => {
			const dataViewsWrapper =
				tableWrapperRef.current?.querySelector( '.dataviews-wrapper' );
			if ( ! dataViewsWrapper ) {
				return false;
			}
			const recordId = toRecordId( pendingRevealFieldId );
			if ( recordId ) {
				const marker = tableWrapperRef.current?.querySelector(
					`[data-cortext-field-marker="${ recordId }"]`
				);
				if ( ! marker ) {
					return false;
				}
			}
			const layoutScroller = dataViewsWrapper.querySelector(
				'.dataviews-layout__container'
			);
			scrollToEndQuickly( layoutScroller ?? dataViewsWrapper );
			if ( localRevealFieldId === pendingRevealFieldId ) {
				setLocalRevealFieldId( null );
			}
			onFieldRevealed?.( pendingRevealFieldId );
			return true;
		};

		if ( reveal() ) {
			return undefined;
		}

		let frame = 0;
		let attempts = 0;
		const retryReveal = () => {
			if ( reveal() || attempts >= 30 ) {
				return;
			}
			attempts += 1;
			frame = window.requestAnimationFrame( retryReveal );
		};
		frame = window.requestAnimationFrame( retryReveal );

		return () => {
			if ( frame ) {
				window.cancelAnimationFrame( frame );
			}
		};
	}, [
		fieldsResolved,
		isResolving,
		isTableLayout,
		localRevealFieldId,
		onFieldRevealed,
		pendingRevealFieldId,
		showLoadingShell,
		view?.fields,
	] );

	useLayoutEffect( () => {
		const currentFields = [ ...( view?.fields ?? [] ) ];
		const previous = previousVisibleFieldsRef.current;
		// A different saved view brings its own columns; only compare columns
		// within the same view.
		if ( ! previous || previous.viewKey !== viewKey ) {
			if ( fieldsResolved && ! isResolving && ! showLoadingShell ) {
				previousVisibleFieldsRef.current = {
					viewKey,
					fields: currentFields,
				};
			}
			return;
		}
		const previousFields = previous.fields;
		if (
			! isTableLayout ||
			isResolving ||
			! fieldsResolved ||
			showLoadingShell
		) {
			return;
		}

		const lastFieldId = currentFields[ currentFields.length - 1 ];
		const addedAtEnd =
			currentFields.length > previousFields.length &&
			lastFieldId &&
			! previousFields.includes( lastFieldId );
		if ( addedAtEnd ) {
			if ( lastFieldId === addedParentFieldRef.current ) {
				addedParentFieldRef.current = null;
			} else {
				setLocalRevealFieldId( lastFieldId );
			}
		}
		previousVisibleFieldsRef.current = { viewKey, fields: currentFields };
	}, [
		fieldsResolved,
		isResolving,
		isTableLayout,
		showLoadingShell,
		view?.fields,
		viewKey,
	] );

	useEffect( () => {
		const request = surfaceFocusRequest;
		const token = request?.token;
		const isMatchingCollection =
			request?.documentId !== undefined &&
			request?.documentId !== null &&
			String( request.documentId ) === String( collectionId );

		if (
			! isMatchingCollection ||
			! isEditorSurfaceDisplayed ||
			token === undefined ||
			token === null ||
			typeof completeSurfaceFocus !== 'function' ||
			claimedSurfaceFocusTokenRef.current === token
		) {
			return undefined;
		}

		const claimRequest = ( onConsume ) => {
			claimedSurfaceFocusTokenRef.current = token;
			return onConsume
				? completeSurfaceFocus( token, onConsume )
				: completeSurfaceFocus( token );
		};

		if ( isSurfaceFocusPending ) {
			return undefined;
		}

		if ( isSurfaceFocusReadOnly ) {
			claimRequest();
			return undefined;
		}

		// These states have no primary action, so consume the request without
		// moving focus to a notice.
		if (
			( ! isResolving && collectionId && ! collection ) ||
			( ! isResolving && rowError )
		) {
			claimRequest();
			return undefined;
		}

		if (
			isResolving ||
			! fieldsResolved ||
			! rowsResolved ||
			showLoadingShell
		) {
			return undefined;
		}

		let cancelled = false;
		async function focusCollectionSurface() {
			const root = tableWrapperRef.current;
			const ownerWindow = root?.ownerDocument?.defaultView;
			await whenViewTransitionsSettled( 0 );
			await afterNextPaint( ownerWindow );

			if ( cancelled ) {
				return;
			}

			const currentRequest = surfaceFocusRequestRef.current;
			if ( currentRequest?.token !== token ) {
				return;
			}

			// If focus moves while rows or the transition settle, consume the stale
			// request without moving it again.
			if (
				! isSurfaceFocusOriginCurrent( currentRequest.originElement )
			) {
				claimRequest();
				return;
			}

			const currentRoot = tableWrapperRef.current;
			const target = getCollectionSurfaceFocusTarget( currentRoot, {
				isTrulyEmpty: isCollectionTrulyEmpty( {
					rowsResolved,
					totalItems: activePaginationInfo?.totalItems,
					view,
				} ),
				layoutType: view?.type,
			} );

			// Claim the request before focusing the target. Otherwise, its `focusin`
			// event would cancel the request while it is still pending.
			claimRequest( () => {
				if ( target && currentRoot?.contains( target ) ) {
					target.focus();
				}
			} );
		}

		focusCollectionSurface();
		return () => {
			cancelled = true;
		};
	}, [
		activePaginationInfo?.totalItems,
		collection,
		collectionId,
		completeSurfaceFocus,
		fieldsResolved,
		isEditorSurfaceDisplayed,
		isResolving,
		isSurfaceFocusPending,
		isSurfaceFocusReadOnly,
		rowError,
		rowsResolved,
		showLoadingShell,
		surfaceFocusRequest,
		view,
	] );

	useEffect( () => {
		// If this collection is mounting behind an already-painted pane, keep the
		// old pane active until the first row request finishes. Otherwise the route
		// can reveal an empty DataViews shell. Row errors count as ready so the
		// error can render.
		if ( isResolving || ( ! rowsResolved && ! rowError ) ) {
			return;
		}

		// The canvas waits for the next paint itself before it reveals.
		onReady?.( collectionId );
	}, [ collectionId, isResolving, onReady, rowError, rowsResolved ] );

	// tech-debt.md#td-gutenberg-scrollbar-select: Gutenberg selects on any mousedown that bubbles up.
	// Dragging the dataviews scrollbar lands in the gutter (offset past the
	// scrollable element's clientWidth/Height); stop propagation there so
	// the scroll drag doesn't also pull a bounding box around the block.
	// Cell/row/header clicks still bubble. Capture phase so we beat any
	// descendant handler.
	useEffect( () => {
		const node = tableWrapperRef.current;
		if ( ! node ) {
			return;
		}
		const onMouseDown = ( event ) => {
			const target = event.target;
			if (
				! target ||
				typeof target.clientWidth !== 'number' ||
				typeof target.scrollWidth !== 'number'
			) {
				return;
			}
			// Only intercept on elements that actually scroll. Reading
			// `overflow*` and the `scrollWidth/Height > clientWidth/Height`
			// pair filters out clicks on non-scrolling elements (where
			// `offsetX > clientWidth` would otherwise misfire on padding /
			// border space).
			const styles = window.getComputedStyle( target );
			const canScrollY =
				( styles.overflowY === 'auto' ||
					styles.overflowY === 'scroll' ) &&
				target.scrollHeight > target.clientHeight;
			const canScrollX =
				( styles.overflowX === 'auto' ||
					styles.overflowX === 'scroll' ) &&
				target.scrollWidth > target.clientWidth;
			const onVerticalScrollbar =
				canScrollY && event.offsetX > target.clientWidth;
			const onHorizontalScrollbar =
				canScrollX && event.offsetY > target.clientHeight;
			if ( onVerticalScrollbar || onHorizontalScrollbar ) {
				event.stopPropagation();
			}
		};
		node.addEventListener( 'mousedown', onMouseDown, true );
		return () => node.removeEventListener( 'mousedown', onMouseDown, true );
	}, [ isResolving, rowsResolved, rowError ] );

	if ( ! isResolving && collectionId && ! collection ) {
		return (
			<DataViewStateShell status="invalid">
				{ invalid ?? (
					<p>
						{ __(
							'This collection is no longer available.',
							'cortext'
						) }
					</p>
				) }
			</DataViewStateShell>
		);
	}

	if ( ! isResolving && rowError && data.length === 0 ) {
		return (
			<DataViewStateShell status="error">
				<VStack spacing={ 3 } alignment="center">
					{ error ?? (
						<p>{ __( "Couldn't load documents.", 'cortext' ) }</p>
					) }
					<Button variant="secondary" onClick={ refresh }>
						{ __( 'Retry', 'cortext' ) }
					</Button>
				</VStack>
			</DataViewStateShell>
		);
	}

	const hasSelectionColumn = isTableLayout && dataFiltered.length > 0;
	const hasVisibleRows = visibleRowIds.length > 0;
	// tech-debt.md#td-dataviews-layout-slots: DataViews has no table footer slot, so table bulk
	// controls share the same portaled footer row as calculations.
	const tableBulkActions =
		isTableLayout && hasVisibleRows && selectedRowIds.length > 0 ? (
			<DataViewsBulkSelectionControls
				className="dataviews-bulk-actions-footer__container cortext-table-calculations__bulk-actions"
				selectedIds={ selectedRowIds }
				visibleIds={ visibleRowIds }
				onArchiveSelected={ requestArchiveSelectedRows }
				onClearSelection={ clearSelection }
				onDeleteSelected={ requestDeleteSelectedRows }
				onToggleVisibleSelection={ toggleVisibleRows }
			/>
		) : null;
	const dataViewsFooter = (
		<DataViewsSelectionFooter
			enabled={ supportsRowSelection && ! isTableLayout }
			selectedIds={ selectedRowIds }
			visibleIds={ visibleRowIds }
			totalItems={ activePaginationInfo?.totalItems ?? 0 }
			totalPages={ activePaginationInfo?.totalPages ?? 0 }
			onArchiveSelected={ requestArchiveSelectedRows }
			onClearSelection={ clearSelection }
			onDeleteSelected={ requestDeleteSelectedRows }
			onToggleVisibleSelection={ toggleVisibleRows }
		/>
	);
	// Cortext draws the board and the calendar in place of the DataViews
	// layout.
	let ownLayout;
	if ( isBoardLayout ) {
		ownLayout = (
			<BoardLayout
				view={ dataViewsView }
				layout={ view?.layout }
				fields={ availableFields }
				rows={ dataFiltered }
				optionOverrides={ optionOverrides }
				onOpenRow={ requestOpenRow }
				onMoveRow={ moveCardRow }
				canPlaceByHand={ canPlaceBoardCards }
				renderNewRow={ renderBoardNewRow }
				filters={ view?.filters }
				empty={ emptyMessage }
			/>
		);
	} else if ( isCalendarLayout ) {
		ownLayout = (
			<CalendarLayout
				collectionId={ collectionId }
				view={ dataViewsView }
				layout={ view?.layout }
				fields={ availableFields }
				rows={ dataFiltered }
				onOpenRow={ requestOpenRow }
				onChangeSettings={ onChangeLayoutSettings }
				onMoveRow={ moveCardRow }
				renderNewRow={ canAddRows ? renderCalendarNewRow : undefined }
				filters={ view?.filters }
			/>
		);
	}

	return (
		<CurrentViewModeProvider value={ savedRowDetailMode }>
			<RowMutationContext.Provider value={ mutationContext }>
				<OpenRowActionContext.Provider value={ openRowActionContext }>
					<div
						className="cortext-data-view-shell"
						data-row-detail-mode={ savedRowDetailMode }
						data-row-detail-open={ openRowId ? 'true' : 'false' }
					>
						<div
							className="cortext-data-view"
							data-narrow={ isNarrow || undefined }
							data-view-bar={ header ? '' : undefined }
							ref={ dataViewRef }
							onPointerDownCapture={
								handleDataViewPointerDownCapture
							}
							onKeyDownCapture={ handleDataViewKeyDownCapture }
							onClickCapture={ handleDataViewClickCapture }
							data-grid-card-clickable={
								isGridLayout ? 'true' : undefined
							}
							data-list-row-clickable={
								isListLayout ? 'true' : undefined
							}
							data-loading-shell={
								showLoadingShell ? 'true' : undefined
							}
							style={
								showLoadingShell
									? {
											// Hold the wrapper at skeleton
											// height so content below does not
											// jump when chrome and rows appear.
											// Cap matches the skeleton row cap.
											// Use the saved density too, so
											// balanced and comfortable tables
											// reserve enough room and do not
											// clip the skeleton.
											'--cortext-data-view-loading-rows':
												Math.max(
													1,
													Math.min(
														view?.perPage ?? 8,
														15
													)
												),
											'--cortext-data-view-loading-row-height': `var(--cortext-data-view-row-height-${
												view?.layout?.density ??
												'compact'
											})`,
									  }
									: undefined
							}
						>
							{ rowError && (
								<Notice
									status="error"
									isDismissible={ false }
									actions={ [
										{
											label: __( 'Retry', 'cortext' ),
											onClick: refresh,
										},
									] }
								>
									{ __(
										"Couldn't refresh documents.",
										'cortext'
									) }
								</Notice>
							) }
							{ rowActionError && (
								<Notice
									status="error"
									isDismissible
									onRemove={ () => setRowActionError( null ) }
								>
									{ rowActionError }
								</Notice>
							) }
							{ showLoadingShell && (
								<div className="cortext-data-view__rows-skeleton">
									<CollectionRowsSkeleton
										rowCount={ view?.perPage ?? 8 }
										columnCount={
											( view?.fields?.length ?? 0 ) + 1
										}
										density={
											view?.layout?.density ?? 'compact'
										}
										layout={ skeletonLayout }
									/>
								</div>
							) }
							{ ! isResolving && (
								<>
									<DataViews
										// DataViews keeps which filter it last opened and
										// reopens it when the chips mount again: a fresh
										// instance per view starts each view closed.
										key={ viewKey }
										data={ dataFiltered }
										fields={ dataViewFields }
										view={ dataViewsView }
										onChangeView={ onDataViewsChange }
										paginationInfo={ activePaginationInfo }
										defaultLayouts={ defaultLayouts }
										getItemId={ placeId }
										isLoading={ showDataViewsLoading }
										empty={ emptyMessage }
										actions={ dataViewActions }
										config={
											isOwnLayout
												? CORTEXT_LAYOUT_DATA_VIEWS_CONFIG
												: undefined
										}
										{ ...dataViewsSelectionProps }
									>
										<DataViewsChrome
											footer={ dataViewsFooter }
											header={ header }
											newButton={
												isCalendarLayout && ! canAddRows
													? undefined
													: toolbarNewRow
											}
											viewOptions={
												isTableLayout ||
												isListLayout ? (
													<SubItemsViewOption
														collectionId={
															collectionId
														}
													/>
												) : null
											}
											layoutSwitcher={
												<LayoutSwitcher
													type={ view?.type }
													canUseBoard={ availableFields.some(
														isBoardGroupField
													) }
													onChange={
														onChangeLayoutType
													}
												/>
											}
											layout={ ownLayout }
											viewControls={
												<>
													<FilterSettings
														fields={
															availableFields
														}
														filters={
															view?.filters
														}
														onChange={
															onChangeFilters
														}
													/>
													<SortSettings
														fields={
															availableFields
														}
														sort={ view?.sort }
														onChange={
															onChangeSort
														}
													/>
													{ isOwnLayout ? null : (
														<GroupSettings
															fields={
																availableFields
															}
															groupBy={
																view?.groupBy
															}
															onChange={
																onChangeGroupBy
															}
														/>
													) }
													{ isBoardLayout ? (
														<BoardSettings
															fields={
																availableFields
															}
															groupField={ resolveBoardGroupField(
																availableFields,
																view?.layout
																	?.groupField
															) }
															layout={
																view?.layout
															}
															onChange={
																onChangeLayoutSettings
															}
														/>
													) : null }
													{ isCalendarLayout ? (
														<CalendarSettings
															fields={
																availableFields
															}
															dateField={ resolveCalendarDateField(
																availableFields,
																view?.layout
																	?.dateField
															) }
															onChange={
																onChangeLayoutSettings
															}
														/>
													) : null }
													{ isGridLayout ||
													isBoardLayout ? (
														<CardPreviewPicker
															fields={ fields }
															mediaField={
																dataViewsView.mediaField
															}
															onChange={ (
																mediaField
															) =>
																onChangeView( {
																	...view,
																	mediaField,
																} )
															}
														/>
													) : null }
												</>
											}
										/>
										{ /* Inside DataViews so the column menu can open its filter panel. */ }
										{ isTableLayout && (
											<ColumnHeaderActions
												collectionId={ collectionId }
												fields={ availableFields }
												view={ view }
												onChangeView={ onChangeView }
												onFieldOptionsSaved={
													updateFieldOptions
												}
												onFieldFormatSaved={
													updateFieldFormat
												}
												onFieldCreated={
													requestRevealCreatedField
												}
												onRowsChanged={ refresh }
											/>
										) }
									</DataViews>
									{ isGridLayout && (
										<GridNewRowPortal
											wrapperRef={ tableWrapperRef }
											collectionId={ collectionId }
											view={ dataViewsView }
											fields={ fields }
											onCreated={ onCreated }
											hasRows={ dataFiltered.length > 0 }
										/>
									) }
									{ isNested && (
										<SubItemRowReorder
											wrapperRef={ tableWrapperRef }
											view={ view }
											onChangeView={ onChangeView }
											collectionId={ collectionId }
											rows={ dataFilteredInRenderOrder }
											depths={ subItemDepths }
											expandedIds={ expandedRowIds }
											onExpand={ expandRow }
											onPreload={ loadSubItems }
											onMove={ showSubItemMove }
											onMoved={ onSubItemMoved }
										/>
									) }
									{ ! isNested &&
										! isOwnLayout &&
										! dataViewsView?.groupBy?.field && (
											<DataViewRowReorder
												wrapperRef={ tableWrapperRef }
												view={ view }
												onChangeView={ onChangeView }
												collectionId={ collectionId }
												rows={
													dataFilteredInRenderOrder
												}
												data={ data }
												mutateRows={ mutateRows }
												onReordered={ refresh }
											/>
										) }
									{ isTableLayout && (
										<TableCalculationsFooter
											wrapperRef={ tableWrapperRef }
											view={ view }
											fields={ availableFields }
											data={ dataFilteredForCalculations }
											calculations={ serverCalculations }
											isServerPaginated={
												isServerPaginated
											}
											onChangeView={ onChangeView }
											hasSelectionColumn={
												hasSelectionColumn
											}
											bulkActions={ tableBulkActions }
										/>
									) }
									{ isTableLayout && (
										<DataViewColumnInteractions
											wrapperRef={ tableWrapperRef }
											view={ view }
											fields={ availableFields }
											onChangeView={ onChangeView }
										/>
									) }
									{ /* tech-debt.md#td-dataviews-layout-slots: table/list render New just
									   outside DataViews because there is no append
									   slot in the layout chrome. */ }
									{ ! isGridLayout && ! isOwnLayout && (
										<div
											className={
												'cortext-data-view__footer' +
												( isListLayout
													? ' cortext-data-view__footer--list'
													: '' )
											}
										>
											<DataViewNewRowButton
												collectionId={ collectionId }
												view={ view }
												fields={ fields }
												onCreated={ onCreated }
												presentation={
													isListLayout
														? 'list-row'
														: 'footer'
												}
											/>
										</div>
									) }
								</>
							) }
						</div>
					</div>
				</OpenRowActionContext.Provider>
			</RowMutationContext.Provider>
		</CurrentViewModeProvider>
	);
}
