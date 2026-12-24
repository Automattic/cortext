import { __, _n, sprintf } from '@wordpress/i18n';
import { useEntityRecords } from '@wordpress/core-data';
import { useDispatch } from '@wordpress/data';
import {
	useState,
	useMemo,
	useCallback,
	useEffect,
	useRef,
} from '@wordpress/element';
import { useParams } from '@tanstack/react-router';
import {
	Button,
	Dropdown,
	Icon,
	MenuGroup,
	MenuItem,
	Notice,
} from '@wordpress/components';
import { displayShortcut } from '@wordpress/keycodes';
import {
	chevronDown,
	cog,
	globe,
	home as homeIcon,
	layout,
	moreHorizontal,
	page,
	plus,
	search,
	share,
	tag,
	wordpress,
} from '@wordpress/icons';

import './Sidebar.scss';

// The longest the sections wait for each other before showing.
const SECTIONS_WAIT_MS = 1000;

import { DndContext, DragOverlay } from '@dnd-kit/core';

import { openCommandPalette } from './CommandPalette';
import { collectionIcon, sidebarToggleIcon } from './cortextIcons';
import SidebarFavorites from './SidebarFavorites';
import SidebarResizeHandle from './SidebarResizeHandle';
import SidebarRecents from './SidebarRecents';
import SidebarSection from './SidebarSection';
import SidebarSettingsNav from './SidebarSettingsNav';
import AppearanceSidebar, {
	closeAppearance,
} from './appearance/AppearanceSidebar';
import {
	updateAppearanceState,
	useAppearanceState,
} from '../theming/appearanceStore';
import { SidebarListSkeleton } from './Skeleton';
import LifecycleSidebar from './lifecycle/LifecycleSidebar';
import { ARCHIVED, TRASH } from './lifecycle/lifecycleStates';
import ThemeToggle from './ThemeToggle';
import {
	computeDocumentUri,
	isSettingsUri,
	parseIdFromUri,
	parseSplatUri,
	PUBLISHED_DOCUMENTS_URI,
	SETTINGS_URI,
	GRAPH_URI,
	TRAITS_URI,
} from '../router/useResolveEntity';
import { DOCUMENT_POST_TYPE, FULL_PAGE_COLLECTION_QUERY } from '../collections';
import useDelayedFlag, {
	SKELETON_MIN_VISIBLE_MS,
} from '../hooks/useDelayedFlag';
import { useFavorites } from '../hooks/useFavorites';
import { useRecents } from '../hooks/useRecents';
import useHoldUntil from '../hooks/useHoldUntil';
import useSidebarSections from '../hooks/useSidebarSections';
import useLifecycleCounts from '../hooks/useLifecycleCounts';
import { useWorkspaceHome } from '../hooks/useWorkspaceHome';
import {
	DocumentsProvider,
	favoriteIdentForRecord,
	favoriteKey,
	favoriteKeyForRecord,
	useCreateCollectionDocument,
	useCreateDocument,
	useDocumentSelection,
	useFavoriteToggle,
} from '../documents';
import {
	afterDocumentIdentityChange,
	applyInvalidationPack,
} from '../documents/invalidation';
import { setHomeDocument } from '../documents/actions';
import {
	MENU_TEMPLATES_LIMIT,
	menuTemplates,
	refreshTemplateLists,
	TEMPLATE_KIND_PAGE,
	useCreateTemplate,
	useInstantiateTemplate,
	useTemplates,
} from '../templates';
import useSidebarDnd from './sidebar/useSidebarDnd';
import useSidebarNavigation from './sidebar/useSidebarNavigation';
import useSidebarTree, { ROOT_PARENT_ID } from './sidebar/useSidebarTree';
import RowDropPlaceholder from './RowDropPlaceholder';
import DocumentRow, { DocumentRowDragCopy } from './sidebar/DocumentRow';
import { useDocumentRecordInvalidation } from '../hooks/documentRecordInvalidation';
import MoveDocumentModal from './sidebar/MoveDocumentModal';
import {
	isPublicWebAffordancesEnabled,
	isWordPressAffordancesEnabled,
} from '../settings';
import BrandMark from './BrandMark';
import { useSurfaceFocusIntent } from './SurfaceFocusContext';
import useLifecycleTabFocusIntent from './useLifecycleTabFocusIntent';

import TemplatesManagerModal from './TemplatesManagerModal';

export default function Sidebar( {
	collapsed = false,
	// See useSidebarDrawer.
	drawer,
	width,
	onToggleCollapsed,
	onWidthChange,
} ) {
	// Favorites still needs collection labels. The Documents tree below loads
	// lazily through useSidebarTree.
	const { records: collections, isResolving: isResolvingCollections } =
		useEntityRecords(
			'postType',
			DOCUMENT_POST_TYPE,
			FULL_PAGE_COLLECTION_QUERY
		);
	const {
		trash: trashCount,
		archived: archivedCount,
		published: hasPublished,
	} = useLifecycleCounts();
	const params = useParams( { strict: false } );
	const routeUri = params._splat ?? '';
	const { prefix: routePrefix, tail: routeTail } = useMemo(
		() => parseSplatUri( routeUri ),
		[ routeUri ]
	);
	const routeSelectedId = useMemo(
		() =>
			routePrefix === 'page' || routePrefix === null
				? parseIdFromUri( routeTail )
				: null,
		[ routePrefix, routeTail ]
	);
	const routeSelectedCollectionId = useMemo(
		() =>
			routePrefix === 'collection' ? parseIdFromUri( routeTail ) : null,
		[ routePrefix, routeTail ]
	);
	const {
		home,
		setHome,
		isResolving: isResolvingHome,
		isUpdating: isHomeUpdating,
	} = useWorkspaceHome();
	const {
		favorites,
		setFavorites,
		isResolving: isResolvingFavorites,
	} = useFavorites();
	const { saveEntityRecord, invalidateResolution } = useDispatch( 'core' );
	const { createErrorNotice } = useDispatch( 'core/notices' );
	const {
		tree,
		pages,
		rootBranch,
		isResolvingPages,
		expandedIds,
		toggleExpand,
		expand,
		loadBranch,
		loadWholeBranch,
		loadMore,
		moveRecords,
		refreshBranch,
		refreshLoadedBranches,
		getBranch,
	} = useSidebarTree( {
		selectedId: routeSelectedId,
		selectedCollectionId: routeSelectedCollectionId,
	} );
	const refreshDocumentLists = useCallback( () => {
		applyInvalidationPack(
			invalidateResolution,
			afterDocumentIdentityChange
		);
		// A restored version can change the title and icon a document shows in
		// the tree. Refresh every loaded lazy-tree branch so they stay accurate.
		refreshLoadedBranches();
	}, [ invalidateResolution, refreshLoadedBranches ] );
	useDocumentRecordInvalidation( refreshDocumentLists );
	const fallbackHomePage = tree[ 0 ]?.page ?? null;
	const homePath =
		home?.path ??
		( fallbackHomePage ? computeDocumentUri( fallbackHomePage ) : null );
	const isResolvingHomePath =
		isResolvingHome || ( ! home?.path && isResolvingPages );
	const { isResolving: isResolvingRecents } = useRecents();
	// Recents, Favorites and Documents fill in from separate requests, and
	// each one that lands pushes the sections under it down. Hold them
	// until all three are in, then show them together, once; past the cap,
	// each shows its own loading state instead.
	const areSectionsLoading = useHoldUntil(
		! isResolvingRecents && ! isResolvingFavorites && ! isResolvingPages,
		SECTIONS_WAIT_MS
	);
	const showPagesSkeleton = useDelayedFlag(
		isResolvingPages && pages.length === 0,
		120,
		SKELETON_MIN_VISIBLE_MS
	);
	const { navigate, selectedId, selectedCollectionId, onSelect, goHome } =
		useSidebarNavigation( { pages, homePath } );
	const { isDrawer, isOpen: isDrawerOpen, close } = drawer;
	const { requestFromActivation, releaseOrigin } = useSurfaceFocusIntent();
	// A document opened from the keyboard takes focus once it shows.
	const closeDrawer = useCallback( () => {
		if ( isDrawerOpen ) {
			close( { returnFocus: ! releaseOrigin() } );
		}
	}, [ close, isDrawerOpen, releaseOrigin ] );
	const homeDocumentId = home?.id ?? fallbackHomePage?.id ?? null;
	const openHome = useCallback(
		( event ) => {
			requestFromActivation( event, homeDocumentId );
			goHome();
			closeDrawer();
		},
		[ closeDrawer, goHome, homeDocumentId, requestFromActivation ]
	);
	const isTraitsActive = routeUri === TRAITS_URI;
	const openTraits = useCallback( () => {
		navigate( { to: '/$', params: { _splat: TRAITS_URI } } );
		closeDrawer();
	}, [ closeDrawer, navigate ] );
	const isPublishedActive = routeUri === PUBLISHED_DOCUMENTS_URI;
	const openPublished = useCallback( () => {
		navigate( { to: '/$', params: { _splat: PUBLISHED_DOCUMENTS_URI } } );
		closeDrawer();
	}, [ closeDrawer, navigate ] );
	const isGraphActive =
		routeUri === GRAPH_URI || routeUri?.startsWith( `${ GRAPH_URI }/` );
	const openGraph = useCallback( () => {
		navigate( { to: '/$', params: { _splat: GRAPH_URI } } );
		closeDrawer();
	}, [ closeDrawer, navigate ] );
	const { isSelected: isRowSelected, selectRecord: onRowSelect } =
		useDocumentSelection( { selectedId, selectedCollectionId } );
	const adminUrl = window.cortextSettings?.adminUrl ?? '/wp-admin/';
	const wordpressAffordances = isWordPressAffordancesEnabled();
	const commandPaletteShortcut = displayShortcut.primary( 'k' );
	const brandLabel = __( 'Cortext', 'cortext' );
	const isSettingsMode = isSettingsUri( routeUri );
	const { templates: pageTemplates } = useTemplates( {
		kind: TEMPLATE_KIND_PAGE,
	} );
	const instantiateTemplate = useInstantiateTemplate();

	// Trash and Archived take over the sidebar like Settings does.
	const lifecycleState =
		[ TRASH, ARCHIVED ].find( ( state ) => state.isUri( routeUri ) ) ??
		null;
	// Appearance takes over the sidebar without changing the route, so the
	// main area keeps showing the page you were on as its preview.
	const { isOpen: isAppearanceOpen } = useAppearanceState();
	let sidebarMode = 'main';
	if ( isAppearanceOpen ) {
		sidebarMode = 'appearance';
	} else if ( isSettingsMode ) {
		sidebarMode = 'settings';
	} else if ( lifecycleState ) {
		sidebarMode = lifecycleState.name;
	}
	const lifecycleSelectedId = lifecycleState
		? Number( parseSplatUri( routeUri ).tail ) || null
		: null;

	const isSidebarHidden = collapsed || ( isDrawer && ! isDrawerOpen );
	// Opening something from the drawer uncovers it. Settings, Trash and
	// Archived list their pages in the sidebar, so it stays for those lists,
	// even as Trash and Archived select an item on their own, and for
	// Appearance, which moves back to the page it previews. Going back from
	// any of them shows the main sidebar again.
	const isSidebarList =
		isAppearanceOpen ||
		routeUri === SETTINGS_URI ||
		Boolean( lifecycleState );
	const isSidebarListRef = useRef( isSidebarList );
	isSidebarListRef.current = isSidebarList;
	const isGoingBackRef = useRef( false );
	const closeDrawerRef = useRef( closeDrawer );
	closeDrawerRef.current = closeDrawer;
	const previousUriRef = useRef( routeUri );
	useEffect( () => {
		// Settings itself redirects to its first page.
		const isRedirect = previousUriRef.current === SETTINGS_URI;
		const isGoingBack = isGoingBackRef.current;
		previousUriRef.current = routeUri;
		// Going back can pass through the empty route on its way to the home.
		if ( routeUri ) {
			isGoingBackRef.current = false;
		}
		if ( ! isSidebarListRef.current && ! isRedirect && ! isGoingBack ) {
			closeDrawerRef.current();
		}
	}, [ routeUri ] );
	// Picking the document already on screen doesn't change the route.
	const selectRow = useCallback(
		( record ) => {
			onRowSelect( record );
			closeDrawer();
		},
		[ closeDrawer, onRowSelect ]
	);

	const [ favoritesError, setFavoritesError ] = useState( null );
	const [ duplicateNotice, setDuplicateNotice ] = useState( null );
	const [ createError, setCreateError ] = useState( null );
	const [ isCreatingTemplate, setIsCreatingTemplate ] = useState( false );
	// `{ use: false }` lists the templates to edit them. `{ use: true, input }`
	// lists them to create a document from one, with `input` such as a parent.
	const [ templatesModal, setTemplatesModal ] = useState( null );
	const [ movingRecord, setMovingRecord ] = useState( null );
	const [ isAppearanceFromSettings, setIsAppearanceFromSettings ] =
		useState( false );
	// Back from Settings, Trash or Archived returns to the last view outside
	// them, however they were opened.
	const returnUriRef = useRef( null );
	useEffect( () => {
		if ( ! isSettingsMode && ! lifecycleState ) {
			returnUriRef.current = routeUri;
		}
	}, [ isSettingsMode, lifecycleState, routeUri ] );
	const {
		isFavorite,
		toggle: toggleFavorite,
		disabled: areFavoriteActionsDisabled,
	} = useFavoriteToggle( { onError: setFavoritesError } );
	const { isSectionCollapsed, toggleSection } = useSidebarSections();
	const openSettings = useCallback( () => {
		if ( isSettingsMode ) {
			return;
		}
		navigate( {
			to: '/$',
			params: { _splat: SETTINGS_URI },
		} );
	}, [ isSettingsMode, navigate ] );
	const closeOverlayView = useCallback( () => {
		const returnUri = returnUriRef.current;
		isGoingBackRef.current = true;
		if ( returnUri ) {
			navigate( { to: '/$', params: { _splat: returnUri } } );
			return;
		}
		navigate( { to: '/' } );
	}, [ navigate ] );
	// From Settings, the main area goes back to where you were, so it can
	// show that page as the preview.
	const openAppearance = useCallback( () => {
		if ( collapsed ) {
			onToggleCollapsed?.();
		}
		let previewUri = routeUri;
		setIsAppearanceFromSettings( isSettingsMode );
		if ( isSettingsMode ) {
			previewUri = returnUriRef.current ?? '';
			navigate(
				previewUri
					? { to: '/$', params: { _splat: previewUri } }
					: { to: '/' }
			);
		}
		updateAppearanceState( {
			isOpen: true,
			asPublished: false,
			previewTarget: previewUri ? 'page' : 'sample',
		} );
	}, [ collapsed, isSettingsMode, navigate, onToggleCollapsed, routeUri ] );
	// Back from Appearance goes where it was opened from. Settings opens
	// again over the page that was previewed, its own way back.
	const leaveAppearance = useCallback( () => {
		closeAppearance();
		if ( isAppearanceFromSettings ) {
			openSettings();
		}
	}, [ isAppearanceFromSettings, openSettings ] );
	const openLifecycle = useCallback(
		( state ) => {
			if ( lifecycleState === state ) {
				return;
			}
			if ( collapsed ) {
				onToggleCollapsed?.();
			}
			navigate( { to: '/$', params: { _splat: state.uri() } } );
		},
		[ collapsed, lifecycleState, navigate, onToggleCollapsed ]
	);

	const reorderFavorites = useCallback(
		async ( next ) => {
			if ( areFavoriteActionsDisabled ) {
				return;
			}
			setFavoritesError( null );
			try {
				await setFavorites( next );
			} catch ( err ) {
				setFavoritesError(
					err?.message ??
						__( "Couldn't reorder favorites.", 'cortext' )
				);
			}
		},
		[ areFavoriteActionsDisabled, setFavorites ]
	);
	const selectFavorite = useCallback(
		( favorite ) => {
			// Use `isRowSelected` as the shared selected-state check. Post IDs
			// are globally unique, so the same id cannot point at two documents.
			if ( isRowSelected( favorite ) ) {
				closeDrawer();
				return false;
			}
			navigate( {
				to: '/$',
				params: { _splat: favorite.path },
			} );
			return true;
		},
		[ closeDrawer, isRowSelected, navigate ]
	);

	const {
		sensors,
		accessibility: treeDragAccessibility,
		collisionDetection: treeCollisionDetection,
		dropAnimation: treeDropAnimation,
		copyRef: treeDragCopyRef,
		draggedPage,
		draggedDepth,
		displacement: treeDisplacement,
		dropPlaces: treeDropPlaces,
		isMoving: isMovingDocument,
		listRef: treeListRef,
		moveDocumentInto,
		handlers,
	} = useSidebarDnd( {
		nodes: tree,
		pages,
		expandedIds,
		expand,
		loadBranch,
		loadWholeBranch,
		moveRecords,
		refreshBranch,
		getBranch,
		saveEntityRecord,
		createErrorNotice,
	} );

	const [ autoRenameId, setAutoRenameId ] = useState( null );
	const archivedFooterRef = useRef( null );
	const trashFooterRef = useRef( null );
	const {
		capture: captureLifecycleFocusIntent,
		consume: consumeLifecycleFocusIntent,
		cancel: cancelLifecycleFocusIntent,
	} = useLifecycleTabFocusIntent();
	// A document trashed or archived from the keyboard leaves the tree, so
	// focus lands on the footer button of the view it went to instead of
	// falling back to the page.
	const focusFooterAfter = useCallback(
		( footerRef, focusIntent ) => {
			if ( consumeLifecycleFocusIntent( focusIntent ) ) {
				footerRef.current?.focus();
			}
		},
		[ consumeLifecycleFocusIntent ]
	);
	const archivedButtonLabel =
		archivedCount > 0
			? sprintf(
					/* translators: %d: number of archived documents */
					_n(
						'Archived, %d document',
						'Archived, %d documents',
						archivedCount,
						'cortext'
					),
					archivedCount
			  )
			: __( 'Archived', 'cortext' );
	const trashButtonLabel =
		trashCount > 0
			? sprintf(
					/* translators: %d: number of documents in Trash */
					_n(
						'Trash, %d document',
						'Trash, %d documents',
						trashCount,
						'cortext'
					),
					trashCount
			  )
			: __( 'Trash', 'cortext' );

	// Appearance has no rail: folding or closing the sidebar leaves it. Every
	// pick is already saved, so only the preview goes.
	useEffect( () => {
		if ( isSidebarHidden && isAppearanceOpen ) {
			closeAppearance();
		}
	}, [ isSidebarHidden, isAppearanceOpen ] );

	// Escape goes back from Appearance, Settings, Trash or Archived, the
	// views that take over the sidebar.
	let closeOverlayMode = null;
	if ( isAppearanceOpen ) {
		closeOverlayMode = leaveAppearance;
	} else if ( isSettingsMode || lifecycleState ) {
		closeOverlayMode = closeOverlayView;
	}
	if ( isDrawer ) {
		closeOverlayMode = isDrawerOpen ? closeDrawer : null;
	}
	useEffect( () => {
		if ( ! closeOverlayMode ) {
			return;
		}

		const handleKeyDown = ( event ) => {
			if ( event.key !== 'Escape' || event.defaultPrevented ) {
				return;
			}

			const target = event.target;
			const targetElement =
				target instanceof window.HTMLElement ? target : null;
			if (
				targetElement?.isContentEditable ||
				// Fields you type in keep Escape; choices like radios don't.
				targetElement?.closest(
					'input:not([type="radio"]):not([type="checkbox"]), textarea, select'
				) ||
				// A popover or dialog open over the view closes on its own.
				targetElement?.closest( '.components-popover, [role="dialog"]' )
			) {
				return;
			}

			closeOverlayMode();
		};

		window.addEventListener( 'keydown', handleKeyDown );
		return () => {
			window.removeEventListener( 'keydown', handleKeyDown );
		};
	}, [ closeOverlayMode ] );

	// --- Per-row selection helpers --------------------------------------

	const onSetRowHome = useCallback(
		async ( record ) => {
			const ident = favoriteIdentForRecord( record );
			if ( ! ident ) {
				return;
			}
			try {
				await setHomeDocument( ident, { setHome, createErrorNotice } );
			} catch {}
		},
		[ createErrorNotice, setHome ]
	);

	const isRowHome = useCallback(
		( record ) => {
			if ( ! home ) {
				return false;
			}
			return favoriteKey( home ) === favoriteKeyForRecord( record );
		},
		[ home ]
	);

	// Wire callbacks that `useDocumentActions` needs from document rows and
	// lifecycle views. Create goes through `useCreateDocument`
	// at the top of Sidebar and bypasses the provider.
	const documentsHandlers = useMemo(
		() => ( {
			selectedCollectionId,
			expand,
			onSelect,
			onAutoRename: ( target ) => setAutoRenameId( target?.id ?? null ),
			captureLifecycleFocusIntent,
			cancelLifecycleFocusIntent,
			onAfterTrash: ( { lifecycleFocusIntent } = {} ) =>
				focusFooterAfter( trashFooterRef, lifecycleFocusIntent ),
			onAfterArchive: ( { lifecycleFocusIntent } = {} ) =>
				focusFooterAfter( archivedFooterRef, lifecycleFocusIntent ),
			onDuplicateNotice: setDuplicateNotice,
			onFavoritesError: setFavoritesError,
		} ),
		[
			selectedCollectionId,
			expand,
			onSelect,
			captureLifecycleFocusIntent,
			cancelLifecycleFocusIntent,
			focusFooterAfter,
		]
	);

	const create = useCreateDocument();
	const createCollection = useCreateCollectionDocument();
	// After creating a page or collection, open it and put its sidebar row into
	// rename mode.
	const openAfterCreate = useCallback(
		( created ) => {
			if ( created?.id ) {
				// The drawer closes over the new row, so there it isn't
				// renamed in place.
				if ( ! isDrawer ) {
					setAutoRenameId( created.id );
				}
				navigate( {
					to: '/$',
					params: { _splat: computeDocumentUri( created ) },
				} );
			}
			return created;
		},
		[ isDrawer, navigate ]
	);
	const createAndOpenWith = useCallback(
		async ( createFn, input, fallbackMessage ) => {
			setCreateError( null );
			try {
				const created = await createFn( input );
				refreshBranch(
					created?.parent ?? input?.parent ?? ROOT_PARENT_ID
				);
				return openAfterCreate( created );
			} catch ( error ) {
				setCreateError( error?.message ?? fallbackMessage );
				return null;
			}
		},
		[ openAfterCreate, refreshBranch ]
	);
	const createAndOpen = useCallback(
		( input ) =>
			createAndOpenWith(
				create,
				input,
				__( "Couldn't create a document.", 'cortext' )
			),
		[ create, createAndOpenWith ]
	);
	const createFromTemplateAndOpen = useCallback(
		( template, input = {} ) => {
			if ( ! template?.id ) {
				return createAndOpen( input );
			}
			return createAndOpenWith(
				( nextInput ) => instantiateTemplate( template.id, nextInput ),
				input,
				__( "Couldn't create a document.", 'cortext' )
			);
		},
		[ createAndOpen, createAndOpenWith, instantiateTemplate ]
	);
	const createCollectionAndOpen = useCallback(
		( input ) =>
			createAndOpenWith(
				createCollection,
				input,
				__( "Couldn't create the collection.", 'cortext' )
			),
		[ createCollection, createAndOpenWith ]
	);
	const createRootPage = useCallback(
		() => createAndOpen( {} ),
		[ createAndOpen ]
	);
	const createRootCollection = useCallback(
		() => createCollectionAndOpen( {} ),
		[ createCollectionAndOpen ]
	);
	const createChildPage = useCallback(
		( parentId ) => createAndOpen( { parent: parentId } ),
		[ createAndOpen ]
	);
	// The quick New buttons start from the default page template, if any.
	// The menus keep a blank option next to the templates.
	const { shown: shownPageTemplates, hasMore: hasMorePageTemplates } =
		useMemo(
			() =>
				menuTemplates( pageTemplates, { limit: MENU_TEMPLATES_LIMIT } ),
			[ pageTemplates ]
		);
	const defaultPageTemplate = useMemo(
		() => pageTemplates.find( ( template ) => template.is_default ) ?? null,
		[ pageTemplates ]
	);
	const createFromDefaultAndOpen = useCallback(
		( input = {} ) => {
			if ( ! defaultPageTemplate?.id ) {
				return createAndOpen( input );
			}
			return createAndOpenWith(
				async ( nextInput ) => {
					try {
						return await instantiateTemplate(
							defaultPageTemplate.id,
							nextInput
						);
					} catch ( error ) {
						if ( error?.code !== 'cortext_template_not_found' ) {
							throw error;
						}
						// The default was deleted elsewhere. Refresh the menus
						// and start this one blank.
						refreshTemplateLists();
						return create( nextInput );
					}
				},
				input,
				__( "Couldn't create a document.", 'cortext' )
			);
		},
		[
			create,
			createAndOpen,
			createAndOpenWith,
			defaultPageTemplate,
			instantiateTemplate,
		]
	);
	const createDefaultRootPage = useCallback(
		() => createFromDefaultAndOpen(),
		[ createFromDefaultAndOpen ]
	);
	const createDefaultChildPage = useCallback(
		( parentId ) => createFromDefaultAndOpen( { parent: parentId } ),
		[ createFromDefaultAndOpen ]
	);
	const createChildCollection = useCallback(
		( parentId ) => createCollectionAndOpen( { parent: parentId } ),
		[ createCollectionAndOpen ]
	);
	const createTemplate = useCreateTemplate();
	const createPageTemplate = useCallback( async () => {
		setIsCreatingTemplate( true );
		setCreateError( null );
		try {
			await createTemplate( { kind: TEMPLATE_KIND_PAGE } );
		} catch ( error ) {
			setCreateError(
				error?.message ??
					__( "Couldn't create the template.", 'cortext' )
			);
		} finally {
			setIsCreatingTemplate( false );
		}
	}, [ createTemplate ] );

	// Props shared by every DocumentRow in the Pages tree.
	const rowChrome = {
		expandedIds,
		isSelected: isRowSelected,
		onSelect: selectRow,
		onToggleExpand: toggleExpand,
		onLoadMore: loadMore,
		isFavorite,
		isFavoriteDisabled: areFavoriteActionsDisabled,
		onToggleFavorite: toggleFavorite,
		isHome: isRowHome,
		onSetHome: onSetRowHome,
		isHomeUpdating,
		onMoveTo: setMovingRecord,
		autoRenameId,
		onAutoRenameConsumed: () => setAutoRenameId( null ),
		onCreateChild: createDefaultChildPage,
		onCreateBlankChild: createChildPage,
		pageTemplates: shownPageTemplates,
		onChooseChildTemplate: hasMorePageTemplates
			? ( parentId ) =>
					setTemplatesModal( {
						use: true,
						input: { parent: parentId },
					} )
			: null,
		onCreateChildFromTemplate: ( parentId, template ) =>
			createFromTemplateAndOpen( template, {
				parent: parentId,
			} ),
		onCreateChildCollection: createChildCollection,
	};

	let toggleLabel = __( 'Collapse sidebar', 'cortext' );
	let drawerState;
	if ( isDrawer ) {
		toggleLabel = __( 'Close sidebar', 'cortext' );
		drawerState = isDrawerOpen ? 'open' : 'closed';
	} else if ( collapsed ) {
		toggleLabel = __( 'Expand sidebar', 'cortext' );
	}

	// --- Render ------------------------------------------------------------

	return (
		<aside
			id="cortext-sidebar"
			className="cortext-sidebar"
			data-collapsed={ collapsed ? 'true' : 'false' }
			data-drawer={ drawerState }
			{ ...( isDrawer && ! isDrawerOpen ? { inert: '' } : {} ) }
		>
			<div className="cortext-sidebar__header">
				{ ! collapsed && (
					<span className="cortext-sidebar__brand">
						<span
							className="cortext-sidebar__brand-mark"
							aria-hidden="true"
						>
							<BrandMark className="cortext-sidebar__brand-image" />
						</span>
						<span className="cortext-sidebar__brand-text">
							{ brandLabel }
						</span>
					</span>
				) }
				<Button
					ref={ drawer.focusRef }
					className="cortext-sidebar__collapse-toggle"
					icon={ sidebarToggleIcon }
					label={ toggleLabel }
					onClick={ onToggleCollapsed }
				/>
			</div>
			<div className="cortext-sidebar__views" data-mode={ sidebarMode }>
				<div
					className="cortext-sidebar__view cortext-sidebar__view--main"
					aria-hidden={ sidebarMode !== 'main' }
					{ ...( sidebarMode !== 'main' ? { inert: '' } : {} ) }
				>
					<div
						className="cortext-sidebar__quick-actions"
						role="toolbar"
						aria-label={ __( 'Quick actions', 'cortext' ) }
					>
						<Button
							className="cortext-sidebar__quick-action cortext-sidebar__quick-action--search"
							label={ __( 'Search or run a command', 'cortext' ) }
							onClick={ () => openCommandPalette() }
						>
							<Icon icon={ search } size={ 16 } />
							{ ! collapsed && (
								<>
									<span className="cortext-sidebar__quick-action-label">
										{ __(
											'Search or run a command',
											'cortext'
										) }
									</span>
									<kbd className="cortext-sidebar__quick-action-kbd">
										{ commandPaletteShortcut }
									</kbd>
								</>
							) }
						</Button>
						<Button
							className="cortext-sidebar__quick-action cortext-sidebar__quick-action--home"
							label={ __( 'Home', 'cortext' ) }
							disabled={ ! homePath || isResolvingHomePath }
							onClick={ openHome }
						>
							<Icon icon={ homeIcon } size={ 16 } />
							{ ! collapsed && (
								<span>{ __( 'Home', 'cortext' ) }</span>
							) }
						</Button>
						<Button
							className={
								'cortext-sidebar__quick-action cortext-sidebar__quick-action--traits' +
								( isTraitsActive ? ' is-current' : '' )
							}
							label={ __( 'Traits', 'cortext' ) }
							aria-current={ isTraitsActive ? 'page' : undefined }
							onClick={ openTraits }
						>
							<Icon icon={ tag } size={ 16 } />
							{ ! collapsed && (
								<span>{ __( 'Traits', 'cortext' ) }</span>
							) }
						</Button>
						{ hasPublished && isPublicWebAffordancesEnabled() ? (
							<Button
								className={
									'cortext-sidebar__quick-action' +
									( isPublishedActive ? ' is-current' : '' )
								}
								label={ __( 'Published', 'cortext' ) }
								aria-current={
									isPublishedActive ? 'page' : undefined
								}
								onClick={ openPublished }
							>
								<Icon icon={ globe } size={ 16 } />
								{ ! collapsed && (
									<span>
										{ __( 'Published', 'cortext' ) }
									</span>
								) }
							</Button>
						) : null }
						<Button
							className="cortext-sidebar__quick-action cortext-sidebar__quick-action--graph"
							label={ __( 'Graph', 'cortext' ) }
							isPressed={ isGraphActive }
							onClick={ openGraph }
						>
							<Icon icon={ share } size={ 16 } />
							{ ! collapsed && (
								<span>{ __( 'Graph', 'cortext' ) }</span>
							) }
						</Button>
					</div>
					{ ! collapsed && (
						<DocumentsProvider { ...documentsHandlers }>
							<div
								className={
									'cortext-sidebar__content' +
									( areSectionsLoading ? ' is-loading' : '' )
								}
								aria-busy={ areSectionsLoading || undefined }
							>
								{ favoritesError ? (
									<Notice
										status="error"
										onRemove={ () =>
											setFavoritesError( null )
										}
									>
										{ favoritesError }
									</Notice>
								) : null }
								{ createError ? (
									<Notice
										status="error"
										onRemove={ () =>
											setCreateError( null )
										}
									>
										{ createError }
									</Notice>
								) : null }
								{ duplicateNotice ? (
									<Notice
										status="warning"
										onRemove={ () =>
											setDuplicateNotice( null )
										}
									>
										{ duplicateNotice }
									</Notice>
								) : null }
								<SidebarSection
									id="recents"
									title={ __( 'Recents', 'cortext' ) }
									isCollapsed={ isSectionCollapsed(
										'recents'
									) }
									onToggle={ () =>
										toggleSection( 'recents' )
									}
								>
									<SidebarRecents onPick={ closeDrawer } />
								</SidebarSection>

								<SidebarSection
									id="favorites"
									title={ __( 'Favorites', 'cortext' ) }
									isCollapsed={ isSectionCollapsed(
										'favorites'
									) }
									onToggle={ () =>
										toggleSection( 'favorites' )
									}
								>
									<SidebarFavorites
										favorites={ favorites }
										pages={ pages }
										collections={ collections ?? [] }
										isResolving={ isResolvingFavorites }
										isResolvingItems={
											isResolvingPages ||
											isResolvingCollections
										}
										isDisabled={
											areFavoriteActionsDisabled
										}
										onSelect={ selectFavorite }
										onRemove={ toggleFavorite }
										onReorder={ reorderFavorites }
									/>
								</SidebarSection>

								<DndContext
									sensors={ sensors }
									accessibility={ treeDragAccessibility }
									collisionDetection={
										treeCollisionDetection
									}
									onDragStart={ handlers.handleDragStart }
									onDragOver={ handlers.handleDragOver }
									onDragEnd={ handlers.handleDragEnd }
									onDragCancel={ handlers.handleDragCancel }
									autoScroll={ false }
								>
									<SidebarSection
										id="pages"
										title={ __( 'Documents', 'cortext' ) }
										isCollapsed={ isSectionCollapsed(
											'pages'
										) }
										onToggle={ () =>
											toggleSection( 'pages' )
										}
										actions={
											<div className="cortext-sidebar__split-action">
												<Button
													className="cortext-sidebar__section-action cortext-sidebar__split-action-primary"
													icon={ plus }
													size="small"
													label={ __(
														'New document',
														'cortext'
													) }
													onClick={
														createDefaultRootPage
													}
												/>
												<Dropdown
													contentClassName="cortext-sidebar__create-menu"
													popoverProps={ {
														placement: 'bottom-end',
													} }
													renderToggle={ ( {
														isOpen,
														onToggle,
													} ) => (
														<Button
															className="cortext-sidebar__section-action cortext-sidebar__split-action-toggle"
															icon={ chevronDown }
															size="small"
															label={ __(
																'New document or collection',
																'cortext'
															) }
															onClick={ onToggle }
															isPressed={ isOpen }
															aria-expanded={
																isOpen
															}
														/>
													) }
													renderContent={ ( {
														onClose,
													} ) => (
														<>
															<MenuGroup>
																{ shownPageTemplates.map(
																	(
																		template
																	) => (
																		<MenuItem
																			key={
																				template.id
																			}
																			icon={
																				page
																			}
																			onClick={ () => {
																				createFromTemplateAndOpen(
																					template
																				);
																				onClose();
																			} }
																		>
																			{ sprintf(
																				/* translators: %s: template title */
																				__(
																					'Create from “%s”',
																					'cortext'
																				),
																				template.title ||
																					__(
																						'Untitled template',
																						'cortext'
																					)
																			) }
																		</MenuItem>
																	)
																) }
																{ hasMorePageTemplates ? (
																	<MenuItem
																		icon={
																			moreHorizontal
																		}
																		onClick={ () => {
																			setTemplatesModal(
																				{
																					use: true,
																					input: {},
																				}
																			);
																			onClose();
																		} }
																	>
																		{ __(
																			'More templates…',
																			'cortext'
																		) }
																	</MenuItem>
																) : null }
																<MenuItem
																	icon={
																		page
																	}
																	onClick={ () => {
																		createRootPage();
																		onClose();
																	} }
																>
																	{ __(
																		'Blank document',
																		'cortext'
																	) }
																</MenuItem>
																<MenuItem
																	icon={
																		layout
																	}
																	disabled={
																		isCreatingTemplate
																	}
																	onClick={ () => {
																		createPageTemplate();
																		onClose();
																	} }
																>
																	{ __(
																		'New template',
																		'cortext'
																	) }
																</MenuItem>
																<MenuItem
																	icon={ cog }
																	onClick={ () => {
																		setTemplatesModal(
																			{
																				use: false,
																			}
																		);
																		onClose();
																	} }
																>
																	{ __(
																		'Manage templates…',
																		'cortext'
																	) }
																</MenuItem>
															</MenuGroup>
															<MenuGroup>
																<MenuItem
																	icon={
																		collectionIcon
																	}
																	onClick={ () => {
																		createRootCollection();
																		onClose();
																	} }
																>
																	{ __(
																		'New collection',
																		'cortext'
																	) }
																</MenuItem>
															</MenuGroup>
														</>
													) }
												/>
											</div>
										}
									>
										{ isResolvingPages &&
											pages.length === 0 &&
											showPagesSkeleton && (
												<SidebarListSkeleton
													itemCount={ 1 }
												/>
											) }
										{ ! isResolvingPages &&
											pages.length === 0 && (
												<p className="cortext-sidebar__empty">
													{ __(
														'Nothing here yet.',
														'cortext'
													) }
												</p>
											) }
										{ rootBranch.error && (
											<p
												className="cortext-sidebar__row-error"
												role="alert"
											>
												{ __(
													"Couldn't load these documents.",
													'cortext'
												) }
											</p>
										) }

										<div
											ref={ treeListRef }
											className={
												'cortext-sidebar__tree' +
												( isMovingDocument
													? ' is-moving'
													: '' )
											}
										>
											<ul className="cortext-sidebar__list">
												{ tree.map( ( node ) => (
													<DocumentRow
														key={ node.page.id }
														record={ node.page }
														childNodes={
															node.children
														}
														childBranch={
															node.branch
														}
														depth={ 0 }
														{ ...rowChrome }
													/>
												) ) }
												{ rootBranch.hasResolved &&
													rootBranch.page <
														rootBranch.totalPages && (
														<li
															className="cortext-sidebar__node cortext-sidebar__load-more-node cortext-row-reorder-target"
															data-tree-row={ `more:${ ROOT_PARENT_ID }` }
															style={ {
																'--cortext-depth': 0,
															} }
														>
															<Button
																className="cortext-sidebar__load-more"
																size="compact"
																isBusy={
																	rootBranch.isLoading
																}
																disabled={
																	rootBranch.isLoading
																}
																onClick={ () =>
																	loadMore(
																		ROOT_PARENT_ID
																	)
																}
															>
																{ __(
																	'Show more',
																	'cortext'
																) }
															</Button>
														</li>
													) }
											</ul>
											{ treeDisplacement && (
												<>
													<RowDropPlaceholder
														rect={
															treeDisplacement.placeholder
														}
														position="absolute"
													/>
													{ treeDisplacement.parent && (
														<RowDropPlaceholder
															rect={
																treeDisplacement.parent
															}
															position="absolute"
															isParent
														/>
													) }
												</>
											) }
											{ treeDropPlaces }
										</div>
									</SidebarSection>

									<DragOverlay
										dropAnimation={ treeDropAnimation }
									>
										{ draggedPage ? (
											<DocumentRowDragCopy
												record={ draggedPage }
												depth={ draggedDepth }
												copyRef={ treeDragCopyRef }
											/>
										) : null }
									</DragOverlay>
								</DndContext>
							</div>
						</DocumentsProvider>
					) }
					<div className="cortext-sidebar__footer">
						<div className="cortext-sidebar__footer-group cortext-sidebar__footer-group--navigation">
							{ [
								{
									state: ARCHIVED,
									ref: archivedFooterRef,
									className:
										'cortext-sidebar__archive-footer',
									label: archivedButtonLabel,
								},
								{
									state: TRASH,
									ref: trashFooterRef,
									className: 'cortext-sidebar__trash-footer',
									label: trashButtonLabel,
								},
							].map( ( footer ) => (
								<Button
									key={ footer.state.name }
									ref={ footer.ref }
									className={ `cortext-sidebar__footer-button ${ footer.className }` }
									label={ footer.label }
									isPressed={
										lifecycleState === footer.state
									}
									onClick={ () =>
										openLifecycle( footer.state )
									}
								>
									<Icon
										icon={ footer.state.icon }
										size={ 20 }
									/>
								</Button>
							) ) }
						</div>
						<div className="cortext-sidebar__footer-spacer" />
						<div
							className="cortext-sidebar__footer-separator"
							aria-hidden="true"
						/>
						<div className="cortext-sidebar__footer-group cortext-sidebar__footer-group--preferences">
							<Button
								className="cortext-sidebar__footer-button cortext-sidebar__settings-toggle"
								label={ __( 'Settings', 'cortext' ) }
								isPressed={ isSettingsMode }
								onClick={ openSettings }
							>
								<Icon icon={ cog } size={ 20 } />
							</Button>
							<ThemeToggle onOpenAppearance={ openAppearance } />
							{ wordpressAffordances ? (
								<Button
									className="cortext-sidebar__back"
									label={ __( 'Go to WordPress', 'cortext' ) }
									href={ adminUrl }
									icon={
										<Icon icon={ wordpress } size={ 24 } />
									}
								/>
							) : null }
						</div>
					</div>
				</div>
				<div
					className="cortext-sidebar__view cortext-sidebar__view--settings"
					aria-hidden={ ! isSettingsMode }
					{ ...( isSettingsMode ? {} : { inert: '' } ) }
				>
					<SidebarSettingsNav
						collapsed={ collapsed }
						onBack={ closeOverlayView }
						onOpenAppearance={ openAppearance }
						onPick={ closeDrawer }
					/>
				</div>
				<div
					className="cortext-sidebar__view cortext-sidebar__view--appearance"
					aria-hidden={ ! isAppearanceOpen }
					{ ...( isAppearanceOpen ? {} : { inert: '' } ) }
				>
					{ isAppearanceOpen && (
						<AppearanceSidebar onBack={ leaveAppearance } />
					) }
				</div>
				<div
					className="cortext-sidebar__view cortext-sidebar__view--lifecycle"
					aria-hidden={ ! lifecycleState }
					{ ...( lifecycleState ? {} : { inert: '' } ) }
				>
					{ lifecycleState && (
						<LifecycleSidebar
							state={ lifecycleState }
							collapsed={ collapsed }
							onBack={ closeOverlayView }
							onPick={ closeDrawer }
							selectedId={ lifecycleSelectedId }
						/>
					) }
				</div>
			</div>
			{ ! collapsed && ! isDrawer && (
				<SidebarResizeHandle
					width={ width }
					onChange={ onWidthChange }
					onToggleCollapsed={ onToggleCollapsed }
				/>
			) }
			{ movingRecord ? (
				<MoveDocumentModal
					record={ movingRecord }
					records={ pages }
					onMove={ ( parentId ) =>
						moveDocumentInto( movingRecord.id, parentId )
					}
					onClose={ () => setMovingRecord( null ) }
				/>
			) : null }
			{ templatesModal ? (
				<TemplatesManagerModal
					kind={ TEMPLATE_KIND_PAGE }
					onClose={ () => setTemplatesModal( null ) }
					onUse={ ( template ) =>
						createFromTemplateAndOpen(
							template,
							templatesModal.input
						)
					}
					isPicking={ templatesModal.use }
				/>
			) : null }
		</aside>
	);
}
