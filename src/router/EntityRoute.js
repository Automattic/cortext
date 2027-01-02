import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import {
	store as coreStore,
	useEntityRecord,
	useEntityRecords,
} from '@wordpress/core-data';
import { useSelect } from '@wordpress/data';
import { __ } from '@wordpress/i18n';
import {
	lazy,
	Suspense,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useReducer,
	useRef,
	useState,
} from '@wordpress/element';

// Lazy-loading Canvas keeps its Cortext subtree (publish toggle, page
// inspector, autosave hook, snackbars, etc.) and the editor + interface
// stylesheets off the initial JS/CSS bundles. The parallel split in
// RowDetailView does the same for the row peek surface.
//
// This split does not change which WP core editor handles WP enqueues:
// wp-editor, wp-block-editor, wp-block-library, and wp-blocks still ship
// on every admin route because @wordpress/dependency-extraction-webpack-plugin
// only emits one asset manifest per entry and folds in externals reached
// through lazy chunks too. Those scripts are cached by WP and most sessions
// open an editor at some point, so we accept the cost.
const Canvas = lazy( () =>
	import( /* webpackChunkName: "editor" */ '../components/Canvas' )
);
// The graph pulls in a layout library, so it loads when first opened.
const GraphPane = lazy( () =>
	import( /* webpackChunkName: "graph" */ '../components/graph/GraphPane' )
);
import CanvasSkeleton from '../components/CanvasSkeleton';
import { RowMutationContext } from '../components/EditableCell';
import AiToolsPane from '../components/AiToolsPane';
import ExperimentsPane from '../components/ExperimentsPane';
import MapsPane from '../components/MapsPane';
import UsageStatsPane from '../components/UsageStatsPane';
import ImportPane from '../components/ImportPane';
import PublishedDocumentsPane from '../components/PublishedDocumentsPane';
import TemplatesPane from '../components/TemplatesPane';
import TraitsPane from '../components/TraitsPane';
import LifecycleView from '../components/lifecycle/LifecycleView';
import { ARCHIVED, TRASH } from '../components/lifecycle/lifecycleStates';
import { CanvasProgressBar } from '../components/Skeleton';
import useDelayedFlag from '../hooks/useDelayedFlag';
import CortextSnackbars from '../components/CortextSnackbars';
import DocumentVisibilityHost from '../components/DocumentVisibilityHost';
import { useSurfaceFocusIntent } from '../components/SurfaceFocusContext';
import { useActiveEditor } from '../components/ActiveEditorContext';
import { isSurfaceFocusOriginCurrent } from '../components/collectionSurfaceFocus';
import PreviewStage from '../components/app-preview/PreviewStage';
import WorkspaceTopBar from '../components/WorkspaceTopBar';
import {
	ACTIVE_PAGES_QUERY,
	HOME_FALLBACK_QUERY,
	POST_TYPE,
} from '../components/page-queries';
import { updateAppearanceState } from '../theming/appearanceStore';
import { firstDocumentInTree } from '../components/document-tree';
import { isPublicWebAffordancesEnabled } from '../settings';
import afterNextPaint from '../hooks/afterNextPaint';
import { dropHistoryRequest } from '../hooks/historyRequest';
import {
	whenViewTransitionsSettled,
	withViewTransition,
} from '../hooks/viewTransition';
import { useRecents } from '../hooks/useRecents';
import { useWorkspaceHome } from '../hooks/useWorkspaceHome';
import { usePreloadAncestors } from '../hooks/useAncestors';
import useCollectionFields from '../hooks/useCollectionFields';
import { revealRestoredDocument } from '../hooks/sidebarTreeInvalidation';
import { TEMPLATE_POST_TYPE, templateCollectionId } from '../templates/actions';
import EmptyState from './EmptyState';
import { computeDocumentUri, useResolveDocument } from './useResolveEntity';
import { init, parseTarget, reducer } from './entityRouteReducer';
import {
	makeRowDocumentContext,
	rememberRowDocumentContext,
	rowDocumentContextForEditorPost,
} from './rowContextCache';
import {
	rowSourceCollectionHint,
	useRowSourceCollectionId,
} from './rowSourceCollection';

function LoadingPane( { active } ) {
	const showProgress = useDelayedFlag( active );
	return (
		<div className="cortext-canvas__loading cortext-canvas__loading--document">
			{ showProgress ? <CanvasProgressBar /> : null }
			<CanvasSkeleton />
		</div>
	);
}

function NotFoundPane( { forbidden = false } ) {
	return (
		<div className="cortext-canvas__empty">
			<p>
				{ forbidden
					? __( "You don't have access to this document.", 'cortext' )
					: __( "That document doesn't exist.", 'cortext' ) }
			</p>
		</div>
	);
}

function WorkspacePane( {
	active,
	preservePaint = false,
	paneRef = null,
	children,
} ) {
	return (
		<div
			ref={ paneRef }
			className="cortext-workspace__pane"
			data-active={ active ? 'true' : 'false' }
			data-preserve-paint={ preservePaint ? 'true' : 'false' }
			aria-hidden={ ! active }
			{ ...( active ? {} : { inert: '' } ) }
		>
			{ children }
		</div>
	);
}

function useTerminalSurfaceFocus( {
	isActive,
	containerRef,
	request,
	documentId = null,
	complete,
} ) {
	const requestRef = useRef( request );
	requestRef.current = request;

	useEffect( () => {
		if (
			! isActive ||
			! request ||
			( documentId !== null &&
				Number( request.documentId ) !== Number( documentId ) )
		) {
			return undefined;
		}

		const token = request.token;
		let cancelled = false;
		async function focusTerminalAction() {
			await whenViewTransitionsSettled( 0 );
			await afterNextPaint(
				containerRef.current?.ownerDocument?.defaultView
			);
			if ( cancelled || requestRef.current?.token !== token ) {
				return;
			}
			if (
				! isSurfaceFocusOriginCurrent(
					requestRef.current?.originElement
				)
			) {
				complete?.( token );
				return;
			}

			const primaryAction = containerRef.current?.querySelector(
				'.components-button.is-primary:not(:disabled):not([aria-disabled="true"]), [data-cortext-primary-action]:not(:disabled):not([aria-disabled="true"])'
			);
			complete?.( token, () => primaryAction?.focus() );
		}
		focusTerminalAction();
		return () => {
			cancelled = true;
		};
	}, [ complete, containerRef, documentId, isActive, request ] );
}

// Default mutation context for documents reached by deep link or direct
// navigation rather than from a live CollectionDataViews mount. Inline
// option edits land in editor state regardless; refreshing the table on
// save isn't possible because no table is mounted, but the data layer
// stays sound.
const ROW_MUTATION_DEFAULT = {
	optionOverrides: {},
	updateFieldOptions: () => {},
	formatOverrides: {},
	updateFieldFormat: () => {},
	refreshRows: () => {},
};

function isContentPane( active ) {
	return active.kind === 'document';
}

export default function EntityRoute( { history, onOpenSidebar = null } ) {
	const params = useParams( { strict: false } );
	const search = useSearch( { strict: false } );
	const navigate = useNavigate();
	const splat = params._splat ?? '';
	const publicWebAffordances = isPublicWebAffordancesEnabled();
	const target = useMemo(
		() => parseTarget( splat, { publicWebAffordances } ),
		[ splat, publicWebAffordances ]
	);
	// Going elsewhere before a document shows gives up on opening its History.
	useEffect( () => dropHistoryRequest( target.id ), [ target.id ] );
	const { home, isResolving: isResolvingHome } = useWorkspaceHome();
	const { touchRecent } = useRecents();
	const { registerActiveEditor } = useActiveEditor();
	const [ state, rawDispatch ] = useReducer( reducer, target, init );
	const {
		active,
		mountedDocumentId,
		mountedPostType,
		displayedDocumentId,
		displayedPostType,
	} = state;

	const { records: firstPages, hasResolved: hasResolvedFirstPages } =
		useEntityRecords( 'postType', POST_TYPE, HOME_FALLBACK_QUERY );
	// No first document doesn't mean there are none: the user may not be able
	// to read it, or anything else at the top level. The whole list tells, but
	// it's slow in a large workspace, so it waits until an address with no
	// document needs it, and stays until the empty pane is out of sight.
	const needsAllPages =
		( target.kind === 'empty' || active.kind === 'empty' ) &&
		! home?.path &&
		hasResolvedFirstPages &&
		( firstPages?.length ?? 0 ) === 0;
	const { records: allPages, hasResolved: hasResolvedAllPages } =
		useEntityRecords( 'postType', POST_TYPE, ACTIVE_PAGES_QUERY, {
			enabled: needsAllPages,
		} );
	const pages = needsAllPages ? allPages : firstPages;
	const hasResolvedPages = needsAllPages
		? hasResolvedAllPages
		: hasResolvedFirstPages;

	// `pages` spans every non-row document (pages and collections), so an empty
	// list once resolved means a fresh install with nothing created yet. That is
	// the only state where the empty pane offers to seed sample content. Before
	// the first request starts the list is empty and nothing is resolving yet,
	// so only a resolved list counts.
	const isWorkspaceEmpty = hasResolvedPages && ( pages?.length ?? 0 ) === 0;
	// A preview of the app decides sooner: with no first document it shows the
	// sample, and the open document if the whole list finds one.
	let hasNothingToPreview = false;
	if ( target.kind === 'empty' && ! home?.path ) {
		hasNothingToPreview = hasResolvedFirstPages
			? ( pages?.length ?? 0 ) === 0
			: null;
	}
	useEffect(
		() => updateAppearanceState( { hasNothingToPreview } ),
		[ hasNothingToPreview ]
	);
	// Where an address with no document goes: the workspace's home, or else
	// the first document in the tree. Until that's known, or while the move
	// there is on its way, the empty pane stays blank instead of saying
	// there's nothing to edit.
	const hasFoundHome = ! isResolvingHome && hasResolvedPages;
	const homePath = useMemo( () => {
		if ( home?.path ) {
			return home.path;
		}
		const fallback = firstDocumentInTree( pages ?? [] );
		return fallback ? computeDocumentUri( fallback ) : null;
	}, [ home, pages ] );
	const isFindingHome = ! hasFoundHome || Boolean( homePath );
	const isMovingHome =
		target.kind === 'empty' && hasFoundHome && Boolean( homePath );
	// The graph mounts the first time it opens and stays, keeping its layout.
	const [ hasOpenedGraph, setHasOpenedGraph ] = useState( false );
	useEffect( () => {
		if ( active.kind === 'graph' ) {
			setHasOpenedGraph( true );
		}
	}, [ active.kind ] );
	// A template opens in the same canvas as a document, but it's loaded as
	// it is: it has no place in the tree or collections to look up.
	const isTemplateTarget =
		target.kind === 'document' && target.postType === TEMPLATE_POST_TYPE;
	const { request: surfaceFocusRequest, consume: consumeSurfaceFocus } =
		useSurfaceFocusIntent();
	const completeSurfaceFocus = useCallback(
		( token, onConsume ) => consumeSurfaceFocus?.( token, onConsume ),
		[ consumeSurfaceFocus ]
	);
	const notFoundPaneRef = useRef( null );
	useTerminalSurfaceFocus( {
		isActive: active.kind === 'document-not-found',
		containerRef: notFoundPaneRef,
		request: surfaceFocusRequest,
		documentId: target.kind === 'document' ? target.id : null,
		complete: completeSurfaceFocus,
	} );

	// Keep the old pane up until the next Canvas has painted.
	const isWorkspaceNavigating =
		target.kind === 'document' &&
		target.id !== null &&
		target.id !== displayedDocumentId &&
		active.kind !== 'document-not-found';
	const showWorkspaceProgress = useDelayedFlag( isWorkspaceNavigating );

	// Peek at the reducer result before dispatching. We only need a transition
	// when `active` changes; wrapping every resolve action would pin the canvas
	// even when the visible pane stayed put.
	const stateRef = useRef( state );
	stateRef.current = state;
	// A target change can wait inside a view transition while the URL moves on,
	// for example when Trash opens and then selects its first item. When the
	// held change finally runs it must apply the newest target, or it would
	// overwrite the one dispatched after it.
	const latestTargetRef = useRef( target );
	const dispatch = useCallback( ( action ) => {
		if ( action.type === 'TARGET_CHANGED' ) {
			latestTargetRef.current = action.target;
		}
		const deferredDispatch = () =>
			rawDispatch(
				action.type === 'TARGET_CHANGED'
					? { ...action, target: latestTargetRef.current }
					: action
			);
		const before = stateRef.current;
		const after = reducer( before, action );
		const visualChanged =
			before.active.kind !== after.active.kind ||
			( before.active.id ?? null ) !== ( after.active.id ?? null );
		if ( ! visualChanged ) {
			rawDispatch( action );
			return;
		}
		// Canvas owns document-to-document swaps because it can hold the old
		// editor snapshot until the new EditorProvider is ready. Letting
		// EntityRoute start another transition on DOCUMENT_DISPLAYED makes
		// Chrome skip one and exposes the canvas frame near the end of the
		// loader.
		if (
			action.type === 'DOCUMENT_DISPLAYED' &&
			before.active.kind === 'document' &&
			after.active.kind === 'document'
		) {
			rawDispatch( action );
			return;
		}
		if ( isContentPane( before.active ) && isContentPane( after.active ) ) {
			withViewTransition( deferredDispatch, {
				mode: 'hold-old-canvas',
			} );
			return;
		}
		// Traits, Settings, Trash and Archived panes are lightweight. A plain fade keeps
		// Chrome's default blend from washing out the transition to white.
		if (
			after.active.kind === 'traits' ||
			after.active.kind === 'graph' ||
			after.active.kind === 'ai-tools' ||
			after.active.kind === 'experiments' ||
			after.active.kind === 'maps' ||
			after.active.kind === 'usage-stats' ||
			after.active.kind === 'import' ||
			after.active.kind === 'templates' ||
			after.active.kind === 'published' ||
			after.active.kind === 'trash' ||
			after.active.kind === 'archived'
		) {
			withViewTransition( deferredDispatch, {
				mode: 'pane-crossfade',
			} );
			return;
		}
		withViewTransition( deferredDispatch );
	}, [] );

	const documentResolution = useResolveDocument(
		target.kind === 'document' && ! isTemplateTarget ? target.tail : ''
	);
	const { record: targetTemplate, hasResolved: hasTemplateResolved } =
		useEntityRecord(
			'postType',
			TEMPLATE_POST_TYPE,
			isTemplateTarget ? target.id : 0,
			{ enabled: isTemplateTarget }
		);

	// The document at the end of the breadcrumb's path: the open one, or the
	// collection a template or a list of templates belongs to.
	let trailDocumentId = target.id ?? null;
	if ( isTemplateTarget ) {
		trailDocumentId = templateCollectionId( targetTemplate );
	} else if ( target.kind === 'templates' ) {
		trailDocumentId = target.collectionId;
	}
	usePreloadAncestors( trailDocumentId );

	// For document targets that turn out to be rows, we still need a collection
	// field schema for the property panel. Prefer the collection the row was
	// opened from. It is persisted in the URL
	// so peek -> full navigation and reloads keep the same field/layout context,
	// but only while the locator still reports it as an active membership.
	const rowSourceHint = rowSourceCollectionHint( search, target.id );
	const rowParentCollectionId = useRowSourceCollectionId(
		target.id,
		documentResolution.traitIds,
		rowSourceHint
	);
	// The breadcrumb names only a collection the row was really opened from,
	// never the fallback the property panel uses without a hint.
	const rowOpenedFromCollectionId =
		rowParentCollectionId !== null &&
		rowParentCollectionId === Number( rowSourceHint )
			? rowParentCollectionId
			: null;
	const rowFieldsState = useCollectionFields( rowParentCollectionId );
	const rowFields = useMemo( () => {
		if ( ! rowParentCollectionId || ! rowFieldsState?.detailFields ) {
			return undefined;
		}
		return [
			{
				id: 'title',
				label: __( 'Title', 'cortext' ),
				cortextType: 'title',
				editable: true,
				getValue: ( { item } ) =>
					item?.title?.raw ?? item?.title?.rendered ?? '',
			},
			...rowFieldsState.detailFields,
		];
	}, [ rowParentCollectionId, rowFieldsState?.detailFields ] );
	const rowAllFields = useMemo( () => {
		if ( ! rowParentCollectionId || ! rowFieldsState?.allDetailFields ) {
			return undefined;
		}
		return [
			{
				id: 'title',
				label: __( 'Title', 'cortext' ),
				cortextType: 'title',
				editable: true,
				getValue: ( { item } ) =>
					item?.title?.raw ?? item?.title?.rendered ?? '',
			},
			...rowFieldsState.allDetailFields,
		];
	}, [ rowParentCollectionId, rowFieldsState?.allDetailFields ] );
	// The resolver reads the row on each visit, while the editor's record of
	// the same document is cached across visits but follows every save. The
	// row takes the record's formula and rollup values once a save has
	// replaced them since the row was read.
	const resolvedRowId = rowParentCollectionId
		? documentResolution.entity?.id ?? 0
		: 0;
	const recordHydratedMeta = useSelect(
		( select ) =>
			resolvedRowId
				? select( coreStore ).getEntityRecord(
						'postType',
						POST_TYPE,
						resolvedRowId
				  )?.cortext_hydrated_meta
				: undefined,
		[ resolvedRowId ]
	);
	// Going back to a row starts from the same resolver answer, so what the
	// record said when that answer came is kept with it.
	const hydratedMetaAtReadRef = useRef( new WeakMap() );
	const hydratedMetaAtRead = hydratedMetaAtReadRef.current;
	if (
		documentResolution.entity &&
		! hydratedMetaAtRead.has( documentResolution.entity )
	) {
		hydratedMetaAtRead.set( documentResolution.entity, recordHydratedMeta );
	}
	const savedHydratedMeta =
		recordHydratedMeta !==
		hydratedMetaAtRead.get( documentResolution.entity )
			? recordHydratedMeta
			: undefined;
	const resolvedRow = useMemo(
		() =>
			savedHydratedMeta
				? {
						...documentResolution.entity,
						cortext_hydrated_meta: savedHydratedMeta,
				  }
				: documentResolution.entity,
		[ documentResolution.entity, savedHydratedMeta ]
	);
	// The resolver hands back the previous document for one render after the
	// target changes. Describing it then would cache that row without the
	// collection it was opened from, since the hint belongs to the new target.
	const targetRowContext = useMemo(
		() =>
			makeRowDocumentContext( {
				documentId:
					documentResolution.entity?.id === target.id
						? target.id
						: null,
				collectionId: rowParentCollectionId,
				openedFromCollectionId: rowOpenedFromCollectionId,
				fields: rowFields,
				allFields: rowAllFields,
				detailLayoutEntries: rowFieldsState.detailLayoutEntries,
				row: resolvedRow,
				isResolving: rowFieldsState.isResolving,
			} ),
		[
			target.id,
			documentResolution.entity,
			resolvedRow,
			rowFieldsState.isResolving,
			rowAllFields,
			rowFields,
			rowFieldsState.detailLayoutEntries,
			rowParentCollectionId,
			rowOpenedFromCollectionId,
		]
	);
	const rowContextCacheRef = useRef( new Map() );

	useEffect( () => {
		rememberRowDocumentContext(
			rowContextCacheRef.current,
			targetRowContext
		);
	}, [ targetRowContext ] );

	// On the way home the current pane stays up. Showing the empty one first
	// would start a view transition that the document's own then cuts short.
	useLayoutEffect( () => {
		if ( ! isMovingHome ) {
			dispatch( { type: 'TARGET_CHANGED', target } );
		}
	}, [ target, isMovingHome, dispatch ] );

	useEffect( () => {
		if ( ! isMovingHome ) {
			return;
		}

		navigate( {
			to: '/$',
			params: { _splat: homePath },
			replace: true,
		} );
	}, [ isMovingHome, homePath, navigate ] );

	useEffect( () => {
		if ( target.kind !== 'redirect' ) {
			return;
		}

		navigate( {
			to: '/$',
			params: { _splat: target.to },
			replace: true,
		} );
	}, [ target, navigate ] );

	// The reducer drops a resolution for a document it isn't targeting yet. That
	// happens when TARGET_CHANGED waits inside a view transition while the fetch
	// finishes first, so hold off until the reducer has the same target.
	const committedDocumentId =
		state.target.kind === 'document' ? state.target.id : null;

	useEffect( () => {
		if (
			target.kind !== 'document' ||
			isTemplateTarget ||
			target.id === null ||
			committedDocumentId !== target.id
		) {
			return;
		}
		const {
			entity,
			isResolving,
			notFound,
			forbidden,
			id: resolvedFor,
		} = documentResolution;
		if ( resolvedFor !== target.id ) {
			return;
		}
		if ( entity?.id === target.id ) {
			dispatch( {
				type: 'DOCUMENT_RESOLVED',
				id: entity.id,
				postType: POST_TYPE,
			} );
			// Rows touch recents in the row-specific effect below, which also
			// passes the collection the row's properties come from. Everything
			// in the page tree (pages, collections) just records the open
			// document by id, whatever traits it carries. Browsing Trash or
			// Archived opens documents that don't belong in Recents. A document
			// shown from memory waits for its check, so it's recorded once.
			if (
				! isResolving &&
				! target.fromLifecycle &&
				documentResolution.inTree
			) {
				touchRecent( { id: entity.id } );
			}
			return;
		}
		if ( ! isResolving && notFound ) {
			dispatch( {
				type: 'DOCUMENT_NOT_FOUND',
				id: target.id,
				forbidden,
			} );
		}
	}, [
		target,
		isTemplateTarget,
		committedDocumentId,
		documentResolution,
		dispatch,
		touchRecent,
	] );

	useEffect( () => {
		if ( ! isTemplateTarget || committedDocumentId !== target.id ) {
			return;
		}
		if ( targetTemplate?.id === target.id ) {
			dispatch( {
				type: 'DOCUMENT_RESOLVED',
				id: target.id,
				postType: TEMPLATE_POST_TYPE,
			} );
		} else if ( hasTemplateResolved ) {
			dispatch( { type: 'DOCUMENT_NOT_FOUND', id: target.id } );
		}
	}, [
		isTemplateTarget,
		committedDocumentId,
		target.id,
		targetTemplate?.id,
		hasTemplateResolved,
		dispatch,
	] );

	useEffect( () => {
		if (
			target.kind !== 'document' ||
			target.id === null ||
			target.fromLifecycle ||
			mountedDocumentId !== target.id ||
			! rowParentCollectionId ||
			documentResolution.inTree
		) {
			return;
		}
		touchRecent( {
			id: target.id,
			collectionId: rowParentCollectionId,
		} );
	}, [
		target.kind,
		target.id,
		target.fromLifecycle,
		mountedDocumentId,
		rowParentCollectionId,
		documentResolution.inTree,
		touchRecent,
	] );

	const handleDocumentDisplayed = useCallback(
		( id, postType ) => {
			dispatch( { type: 'DOCUMENT_DISPLAYED', id, postType } );
		},
		[ dispatch ]
	);

	// Fill uses, so both sides of the top bar update together. Null when no
	// document is mounted (loading, empty, not found, published).
	const paintedDocumentId =
		active.kind === 'document' && displayedDocumentId !== null
			? displayedDocumentId
			: null;

	const isDocumentActive = active.kind === 'document';
	// Mount Canvas whenever a document is mounted, not only when it's the
	// active pane. The pane visibility is driven by `isDocumentActive` via
	// `WorkspacePane` and the `isActive` prop. Gating the mount on
	// `isDocumentActive` would deadlock the load: Canvas can't fire
	// `DOCUMENT_DISPLAYED` until it renders, and `active` can't flip to
	// `document` until that dispatch arrives.
	const editorPostId = mountedDocumentId;
	const isEditorSurfaceDisplayed = Boolean(
		isDocumentActive &&
			editorPostId !== null &&
			displayedDocumentId === editorPostId &&
			active.id === editorPostId
	);
	const editorSurfaceFocusRequest =
		isEditorSurfaceDisplayed &&
		surfaceFocusRequest &&
		Number( surfaceFocusRequest.documentId ) === Number( editorPostId )
			? surfaceFocusRequest
			: null;
	// Once the target document has resolved, its own context decides, even
	// when it no longer has a collection.
	const resolvedDocumentId = documentResolution.isResolving
		? null
		: documentResolution.entity?.id ?? null;
	const editorRowContext = rowDocumentContextForEditorPost(
		rowContextCacheRef.current,
		editorPostId,
		targetRowContext,
		resolvedDocumentId
	);
	const isRow = Boolean( editorRowContext );
	// The painted row's own context, so the breadcrumb keeps the collection it
	// was opened from while the URL already points at the next document.
	const paintedRowContext = rowDocumentContextForEditorPost(
		rowContextCacheRef.current,
		paintedDocumentId,
		targetRowContext,
		resolvedDocumentId
	);

	// The lifecycle actions synchronize entity records and invalidate every
	// affected list. The route adds reveal context for the restored document.
	const onRestoreDocument = useCallback( ( postId, _postType, response ) => {
		revealRestoredDocument( postId, response );
	}, [] );

	const editorRecentTarget =
		isRow && editorPostId !== null && editorRowContext?.collectionId
			? {
					id: editorPostId,
					collectionId: editorRowContext.collectionId,
			  }
			: null;
	const editorCanvas =
		editorPostId !== null ? (
			<Suspense fallback={ <CanvasSkeleton /> }>
				<Canvas
					postId={ editorPostId }
					postType={ mountedPostType ?? POST_TYPE }
					collectionId={ editorRowContext?.collectionId }
					fields={ editorRowContext?.fields }
					allFields={ editorRowContext?.allFields }
					detailLayoutEntries={
						editorRowContext?.detailLayoutEntries
					}
					row={ editorRowContext?.row }
					propertiesResolving={
						editorRowContext?.isResolving ?? false
					}
					onDisplayedPost={ handleDocumentDisplayed }
					isActive={ isDocumentActive }
					isEditorSurfaceDisplayed={ isEditorSurfaceDisplayed }
					surfaceFocusRequest={ editorSurfaceFocusRequest }
					completeSurfaceFocus={ completeSurfaceFocus }
					onApi={ registerActiveEditor }
					onRestored={ onRestoreDocument }
					recentTarget={ editorRecentTarget }
				/>
			</Suspense>
		) : null;

	return (
		<>
			<WorkspaceTopBar
				history={ history }
				onOpenSidebar={ onOpenSidebar }
				paintedDocumentId={ paintedDocumentId }
				paintedOpenedFromCollectionId={
					paintedRowContext?.openedFromCollectionId ?? null
				}
				paintedPostType={
					paintedDocumentId !== null ? displayedPostType : null
				}
				templatesList={
					active.kind === 'templates' &&
					state.target.kind === 'templates'
						? { collectionId: state.target.collectionId }
						: null
				}
			/>
			<div className="cortext-workspace" data-target-kind={ target.kind }>
				{ showWorkspaceProgress && (
					<div className="cortext-workspace__progress">
						<CanvasProgressBar />
					</div>
				) }
				{ editorCanvas !== null && (
					<WorkspacePane active={ isDocumentActive } preservePaint>
						<RowMutationContext.Provider
							value={ ROW_MUTATION_DEFAULT }
						>
							{ editorCanvas }
						</RowMutationContext.Provider>
					</WorkspacePane>
				) }
				{ publicWebAffordances ? (
					<WorkspacePane active={ active.kind === 'published' }>
						<PublishedDocumentsPane
							isActive={ active.kind === 'published' }
						/>
					</WorkspacePane>
				) : null }
				<WorkspacePane active={ active.kind === 'traits' }>
					<TraitsPane isActive={ active.kind === 'traits' } />
				</WorkspacePane>
				{ hasOpenedGraph ? (
					<WorkspacePane active={ active.kind === 'graph' }>
						<Suspense fallback={ null }>
							<GraphPane
								isActive={ active.kind === 'graph' }
								focusId={
									state.target.kind === 'graph'
										? state.target.focusId
										: null
								}
							/>
						</Suspense>
					</WorkspacePane>
				) : null }
				<WorkspacePane active={ active.kind === 'templates' }>
					<TemplatesPane
						isActive={ active.kind === 'templates' }
						collectionId={
							state.target.kind === 'templates'
								? state.target.collectionId
								: null
						}
					/>
				</WorkspacePane>
				<WorkspacePane active={ active.kind === 'ai-tools' }>
					<AiToolsPane isActive={ active.kind === 'ai-tools' } />
				</WorkspacePane>
				<WorkspacePane active={ active.kind === 'experiments' }>
					<ExperimentsPane />
				</WorkspacePane>
				<WorkspacePane active={ active.kind === 'maps' }>
					<MapsPane />
				</WorkspacePane>
				<WorkspacePane active={ active.kind === 'usage-stats' }>
					<UsageStatsPane />
				</WorkspacePane>
				<WorkspacePane active={ active.kind === 'import' }>
					<ImportPane />
				</WorkspacePane>
				{ [ TRASH, ARCHIVED ].map( ( lifecycle ) => (
					<WorkspacePane
						key={ lifecycle.name }
						active={ active.kind === lifecycle.name }
					>
						<LifecycleView
							state={ lifecycle }
							isActive={
								active.kind === lifecycle.name &&
								target.kind === lifecycle.name
							}
						/>
					</WorkspacePane>
				) ) }
				<WorkspacePane active={ active.kind === 'empty' }>
					<EmptyState
						isActive={ active.kind === 'empty' }
						isWorkspaceEmpty={ isWorkspaceEmpty }
						isFindingHome={ isFindingHome }
					/>
				</WorkspacePane>
				<WorkspacePane
					active={ active.kind === 'document-not-found' }
					paneRef={ notFoundPaneRef }
				>
					<NotFoundPane forbidden={ Boolean( active.forbidden ) } />
				</WorkspacePane>
				<WorkspacePane active={ active.kind === 'loading' }>
					<LoadingPane active={ active.kind === 'loading' } />
				</WorkspacePane>
				<PreviewStage />
			</div>
			<CortextSnackbars />
			<DocumentVisibilityHost />
		</>
	);
}
