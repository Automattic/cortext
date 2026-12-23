import { useRouter } from '@tanstack/react-router';
import { __ } from '@wordpress/i18n';
import { useEntityRecord } from '@wordpress/core-data';
import { usePrevious, useViewportMatch } from '@wordpress/compose';
import { useSelect, useDispatch } from '@wordpress/data';
import { EditorProvider, store as editorStore } from '@wordpress/editor';
import { store as interfaceStore } from '@wordpress/interface';
import {
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__unstableAnimatePresence as AnimatePresence,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__unstableMotion as motion,
	Button,
} from '@wordpress/components';
import { displayShortcut } from '@wordpress/keycodes';
import {
	store as keyboardShortcutsStore,
	useShortcut,
} from '@wordpress/keyboard-shortcuts';
import {
	backup,
	closeSmall,
	cog,
	listView,
	pencil,
	plus,
	seen,
	unseen,
} from '@wordpress/icons';
import {
	flushSync,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';

// Editor-surface stylesheets. Imported via a sibling SCSS file (not
// src/index.scss) so mini-css-extract emits them into the editor chunk's
// CSS bundle, off the initial CSS path.
import './Canvas.scss';

import { getEditorSettings } from './initEditor';
import { useEditorsLocked } from './ActiveEditorContext';
import useAutosave from '../hooks/useAutosave';
import useCloseWatcher from '../hooks/useCloseWatcher';
import useDelayedFlag from '../hooks/useDelayedFlag';
import useInspectorExpected from '../hooks/useInspectorExpected';
import usePhoneScreen from '../hooks/usePhoneScreen';
import useInspectorScope from '../hooks/useInspectorScope';
import useMediaQuery from '../hooks/useMediaQuery';
import useVersionList from '../hooks/useVersionList';
import usePostLock from '../hooks/usePostLock';
import { withViewTransition } from '../hooks/viewTransition';
import { notifyBacklinksChanged } from '../hooks/backlinksInvalidation';
import {
	definesTrait,
	documentFeatures,
	isInTree,
} from '../documents/capabilities';
import {
	READ_ONLY_ARCHIVED,
	READ_ONLY_FROZEN,
	READ_ONLY_TRASHED,
	getReadOnlyState,
} from '../documents/readOnly';
import { POST_TYPE } from './page-queries';
import CortextInserterSidebar from './CortextInserterSidebar';
import CortextListViewSidebar from './CortextListViewSidebar';
import CortextLinkSuggestions from './CortextLinkSuggestions';
import { CortextMentions } from './mention';
import { PropertyBindingsFields } from '../blocks/property-bindings';
import { DocumentPropertiesProvider } from './DocumentPropertiesContext';
import { RowMutationContext } from './EditableCell';
import TemplateBar from './TemplateBar';
import VersionBar from './VersionBar';
import { TEMPLATE_POST_TYPE } from '../templates/actions';
import useTemplateEditing from '../templates/useTemplateEditing';
import { TEMPLATE_REFERENCES_CSS } from '../templates/editorStyles';
import DocumentPublishToggle from './DocumentPublishToggle';
import EditorBody from './EditorBody';
import OutlineRail from './OutlineRail';
import {
	PostLockConflictNotice,
	PostLockFailureNotice,
	PostLockModal,
} from './PostLockControls';
import PublishedStyleNotice from './PublishedStyleNotice';
import { CanvasProgressBar } from './Skeleton';
import { AiReadingNow } from './aiTools/AiDocument';
import { TopBarActionsFill } from './WorkspaceTopBar';
import DocumentInspectorSidebar, {
	InspectorSidebarSlot,
	DOCUMENT_INSPECTOR,
	getActiveInspectorArea,
	isInspectorArea,
} from './DocumentInspectorSidebar';
import { REVISION_HISTORY_PANEL } from './editorPanelConstants';
import RevisionBar from './RevisionBar';
import RevisionsHeader from './RevisionsHeader';
import { useRevisionControls } from '../hooks/useRevisions';
import { unlock } from '../lock-unlock';
import {
	makeRowDocumentContext,
	rememberRowDocumentContext,
	rowDocumentContextForEditorPost,
} from '../router/rowContextCache';
import { CollectionBand } from './CollectionColor';

function InserterToggle( { disabled = false, unavailable } ) {
	const isOpen = useSelect(
		( select ) => !! select( editorStore ).isInserterOpened(),
		[]
	);
	const { setIsInserterOpened } = useDispatch( editorStore );

	useEffect( () => {
		if ( disabled && isOpen ) {
			setIsInserterOpened( false );
		}
	}, [ disabled, isOpen, setIsInserterOpened ] );

	return (
		<Button
			className="cortext-document-actions__inserter"
			icon={ isOpen ? closeSmall : plus }
			size="compact"
			label={ __( 'Add block', 'cortext' ) }
			isPressed={ isOpen }
			disabled={ disabled }
			onClick={ () => {
				if ( ! disabled ) {
					setIsInserterOpened( ! isOpen );
				}
			} }
			{ ...unavailable }
		/>
	);
}

const LIST_VIEW_SHORTCUT = 'cortext/toggle-list-view';

// Opens and closes the document overview beside the canvas. It shares that
// spot with the inserter; the editor store closes one when the other opens.
// ⌃⌥O (Shift+Alt+O off a Mac) is the block editor's List View shortcut. The
// toggle only renders in the visible pane, so a kept-alive background editor
// doesn't answer it too.
function ListViewToggle( { unavailable } ) {
	const isOpen = useSelect(
		( select ) => select( editorStore ).isListViewOpened(),
		[]
	);
	const { setIsListViewOpened } = useDispatch( editorStore );
	const { registerShortcut } = useDispatch( keyboardShortcutsStore );

	useEffect( () => {
		registerShortcut( {
			name: LIST_VIEW_SHORTCUT,
			category: 'global',
			description: __( 'Open the document overview.', 'cortext' ),
			keyCombination: { modifier: 'access', character: 'o' },
		} );
	}, [ registerShortcut ] );

	const buttonRef = useRef();
	const toggleWithKeyboard = ( event ) => {
		event.preventDefault();
		// Closing it from inside the overview hands focus back to the button,
		// as closing it with Escape does.
		const focus = buttonRef.current?.ownerDocument.activeElement;
		if ( isOpen && focus?.closest( '.cortext-list-view-sidebar' ) ) {
			buttonRef.current.focus();
		}
		setIsListViewOpened( ! isOpen );
	};
	useShortcut( LIST_VIEW_SHORTCUT, toggleWithKeyboard, {
		isDisabled: Boolean( unavailable ),
	} );

	return (
		<Button
			ref={ buttonRef }
			className="cortext-document-actions__list-view"
			icon={ listView }
			size="compact"
			label={ __( 'Document overview', 'cortext' ) }
			shortcut={ displayShortcut.access( 'o' ) }
			isPressed={ isOpen }
			onClick={ () => setIsListViewOpened( ! isOpen ) }
			{ ...unavailable }
		/>
	);
}

function DocumentActions( {
	disabled = false,
	isRetired = false,
	isReadOnlyDocument = false,
	isTemplate = false,
	canInsertBlocks = true,
	isActive,
	postId,
	postType,
	topBarActions,
	hasProperties,
	arePropertiesVisible,
	isPropertiesLayoutEditing,
	onEditPropertiesLayout,
	onTogglePropertiesVisible,
	versionList,
} ) {
	const { enableComplementaryArea, disableComplementaryArea } =
		useDispatch( interfaceStore );
	const inspectorScope = useInspectorScope();
	const activeArea = useSelect(
		( select ) => getActiveInspectorArea( select ),
		[]
	);
	const isNarrow = useViewportMatch( 'medium', '<' );
	const isPhone = usePhoneScreen();
	const { isRevisionsMode } = useRevisionControls( { postId, postType } );
	const isHistoryOpen = activeArea === REVISION_HISTORY_PANEL;
	// On a narrow screen the details cover the document, and History half of it.
	// With a version open, RevisionBar takes care of Back.
	useCloseWatcher(
		isActive &&
			! isRevisionsMode &&
			( ( isNarrow && !! activeArea ) || ( isPhone && isHistoryOpen ) ),
		() => disableComplementaryArea( inspectorScope )
	);
	// Leaving a version takes its controls away, and on a phone History too. Its
	// button takes focus from what goes with them.
	const historyRef = useRef();
	const wasRevisionsMode = usePrevious( isRevisionsMode );
	const hasLeftRevisions = wasRevisionsMode && ! isRevisionsMode;
	useEffect( () => {
		const button = historyRef.current;
		const focused = button?.ownerDocument.activeElement;
		if (
			hasLeftRevisions &&
			focused?.matches(
				isPhone ? 'body, .cortext-revision-history *' : 'body'
			)
		) {
			button.focus();
		}
	}, [ hasLeftRevisions, isPhone ] );
	// Templates have no history.
	const isHistoryLeftOpen = isActive && isTemplate && isHistoryOpen;
	useEffect( () => {
		if ( isHistoryLeftOpen ) {
			enableComplementaryArea( inspectorScope, DOCUMENT_INSPECTOR );
		}
	}, [ enableComplementaryArea, inspectorScope, isHistoryLeftOpen ] );

	// Canvas stays mounted across route changes (preservePaint keeps the
	// editor iframe warm). Suppress the Fill when this page isn't the active
	// pane so a backgrounded editor doesn't keep projecting Save/Publish into
	// the workspace top bar over a collection.
	if ( ! isActive ) {
		return null;
	}

	if ( isRevisionsMode && isPhone ) {
		return (
			<TopBarActionsFill>
				<RevisionsHeader
					isReadOnly={ disabled }
					postId={ postId }
					postType={ postType }
					versionList={ versionList }
				/>
			</TopBarActionsFill>
		);
	}

	// Pages and rows both open the document tab first: page metadata for pages,
	// row properties for rows. Block details stay in the second tab.
	const defaultInspector = DOCUMENT_INSPECTOR;
	const isInspectorOpen = isInspectorArea( activeArea );
	// Every button stays in its place with a version open, but they're for the
	// document, so only History works.
	const unavailable = isRevisionsMode
		? {
				disabled: true,
				accessibleWhenDisabled: true,
				description: __( 'Exit the version to use this.', 'cortext' ),
		  }
		: undefined;

	return (
		<TopBarActionsFill>
			<div className="cortext-document-actions">
				<AiReadingNow postId={ postId } />
				{ /* Adding blocks, publishing, and the properties layout don't
				apply to a trashed or archived document, so only History, the
				overview and the details button stay. A locked document keeps
				Publish to show whether it's public, but can't take new blocks or
				a new properties layout. */ }
				{ canInsertBlocks && ! isReadOnlyDocument ? (
					<InserterToggle
						disabled={ disabled }
						unavailable={ unavailable }
					/>
				) : null }
				{ canInsertBlocks ? (
					<ListViewToggle unavailable={ unavailable } />
				) : null }
				{ ! isRetired && topBarActions }
				{ ! isRetired && ! isTemplate && (
					<DocumentPublishToggle
						postId={ postId }
						disabled={ disabled }
						unavailable={ unavailable }
					/>
				) }
				{ hasProperties && ! isRetired ? (
					<>
						<Button
							className="cortext-document-actions__fields"
							icon={ arePropertiesVisible ? unseen : seen }
							size="compact"
							label={
								arePropertiesVisible
									? __( 'Collapse properties', 'cortext' )
									: __( 'Expand properties', 'cortext' )
							}
							isPressed={ arePropertiesVisible }
							disabled={ disabled }
							onClick={ onTogglePropertiesVisible }
							{ ...unavailable }
						/>
						{ ! isReadOnlyDocument && ! isTemplate && (
							<Button
								className="cortext-document-actions__fields"
								icon={ pencil }
								size="compact"
								label={
									isPropertiesLayoutEditing
										? __( 'Done customizing', 'cortext' )
										: __(
												'Customize properties',
												'cortext'
										  )
								}
								isPressed={ isPropertiesLayoutEditing }
								disabled={ disabled }
								onClick={ onEditPropertiesLayout }
								{ ...unavailable }
							/>
						) }
					</>
				) : null }
				{ /* Templates have no history. */ }
				{ ! isTemplate && (
					<Button
						ref={ historyRef }
						className="cortext-document-actions__history"
						icon={ backup }
						size="compact"
						label={ __( 'History', 'cortext' ) }
						isPressed={ isHistoryOpen }
						onClick={ () =>
							isHistoryOpen
								? disableComplementaryArea( inspectorScope )
								: enableComplementaryArea(
										inspectorScope,
										REVISION_HISTORY_PANEL
								  )
						}
					/>
				) }
				<Button
					className="cortext-document-actions__settings"
					icon={ cog }
					size="compact"
					label={
						isTemplate
							? __( 'Template details', 'cortext' )
							: __( 'Document details', 'cortext' )
					}
					isPressed={ isInspectorOpen }
					onClick={ () =>
						isInspectorOpen
							? disableComplementaryArea( inspectorScope )
							: enableComplementaryArea(
									inspectorScope,
									defaultInspector
							  )
					}
					{ ...unavailable }
				/>
			</div>
		</TopBarActionsFill>
	);
}

// A template has no icon or cover, so the room their buttons take above a
// document's title stays empty instead.
const TEMPLATE_CANVAS_STYLES = [
	{ css: '.editor-styles-wrapper { padding-top: 48px; }' },
	{ css: TEMPLATE_REFERENCES_CSS },
];

function VisualCanvas( {
	featuredMedia,
	isTemplate = false,
	isActive,
	isEditorSurfaceDisplayed,
	isLocked = false,
	isSurfaceFocusPending = false,
	postId,
	postType,
	surfaceFocusRequest,
	completeSurfaceFocus,
	onReady,
	onRestored,
} ) {
	return (
		<EditorBody
			featuredMedia={ featuredMedia }
			isActive={ isActive }
			isEditorSurfaceDisplayed={ isEditorSurfaceDisplayed }
			isDocumentCanvas
			isLocked={ isLocked }
			isSurfaceFocusPending={ isSurfaceFocusPending }
			showIdentityActions={ ! isTemplate }
			extraStyles={ isTemplate ? TEMPLATE_CANVAS_STYLES : undefined }
			postId={ postId }
			postType={ postType }
			surfaceFocusRequest={ surfaceFocusRequest }
			completeSurfaceFocus={ completeSurfaceFocus }
			onReady={ onReady }
			onRestored={ onRestored }
		/>
	);
}

const SECONDARY_SIDEBAR_ANIMATION_DURATION_SECONDS = 0.25;
const SECONDARY_SIDEBAR_FALLBACK_WIDTH = 350;

// tech-debt.md#td-canvas-interface-skeleton-clone: The WordPress runtime did
// not expose InterfaceSkeleton, so Cortext carries the shell animation locally.
export function AnimatedSecondarySidebar( {
	children,
	label = __( 'Block Library', 'cortext' ),
} ) {
	const contentRef = useRef( null );
	const [ contentWidth, setContentWidth ] = useState(
		SECONDARY_SIDEBAR_FALLBACK_WIDTH
	);
	const isMobileViewport = useMediaQuery( '(max-width: 781px)' );
	const disableMotion = useMediaQuery( '(prefers-reduced-motion: reduce)' );

	useLayoutEffect( () => {
		const content = contentRef.current;
		if ( ! content ) {
			return undefined;
		}

		const measure = () => {
			const nextWidth = Math.ceil(
				content.getBoundingClientRect().width
			);
			if ( nextWidth > 0 ) {
				setContentWidth( nextWidth );
			}
		};
		measure();

		if (
			typeof window === 'undefined' ||
			typeof window.ResizeObserver === 'undefined'
		) {
			return undefined;
		}
		const observer = new window.ResizeObserver( measure );
		observer.observe( content );
		return () => observer.disconnect();
	}, [] );

	const transition = {
		type: 'tween',
		duration:
			disableMotion || isMobileViewport
				? 0
				: SECONDARY_SIDEBAR_ANIMATION_DURATION_SECONDS,
		ease: [ 0.6, 0, 0.4, 1 ],
	};
	const openWidth = isMobileViewport ? '100vw' : contentWidth;

	return (
		<motion.div
			className="interface-interface-skeleton__secondary-sidebar"
			role="region"
			aria-label={ label }
			initial="closed"
			animate="open"
			exit="closed"
			variants={ {
				open: { width: openWidth },
				closed: { width: 0 },
			} }
			transition={ transition }
		>
			<motion.div
				ref={ contentRef }
				style={ {
					position: 'absolute',
					width: isMobileViewport ? '100vw' : 'fit-content',
					height: '100%',
					left: 0,
				} }
				variants={ {
					open: { x: 0 },
					closed: { x: '-100%' },
				} }
				transition={ transition }
			>
				{ children }
			</motion.div>
		</motion.div>
	);
}

export function CanvasInterfaceSkeleton( {
	className,
	content,
	secondarySidebar,
	secondarySidebarLabel,
	sidebar,
} ) {
	const classes = [ className, 'interface-interface-skeleton' ]
		.filter( Boolean )
		.join( ' ' );

	return (
		<div className={ classes }>
			<div className="interface-interface-skeleton__editor">
				<div className="interface-interface-skeleton__body">
					<AnimatePresence initial={ false }>
						{ secondarySidebar ? (
							<AnimatedSecondarySidebar
								key="secondary-sidebar"
								label={ secondarySidebarLabel }
							>
								{ secondarySidebar }
							</AnimatedSecondarySidebar>
						) : null }
					</AnimatePresence>
					<div
						className="interface-interface-skeleton__content"
						role="region"
						aria-label={ __( 'Content', 'cortext' ) }
					>
						{ content }
					</div>
					{ sidebar ? (
						<div
							className="interface-interface-skeleton__sidebar"
							role="region"
							aria-label={ __( 'Document details', 'cortext' ) }
						>
							{ sidebar }
						</div>
					) : null }
				</div>
			</div>
		</div>
	);
}

const CANVAS_SWITCH_READY_TIMEOUT = 8000;

function documentKey( postType, postId ) {
	if ( ! postType || postId === null || postId === undefined ) {
		return null;
	}
	return `${ postType }:${ postId }`;
}

export function CanvasEditor( {
	post,
	postType,
	collectionId,
	fields,
	allFields,
	detailLayoutEntries,
	row,
	propertiesResolving = false,
	pendingPost,
	onSwitchPost,
	onDisplayedPost,
	isActive,
	isEditorSurfaceDisplayed,
	surfaceFocusRequest,
	completeSurfaceFocus,
	topBarActions,
	notice,
	onApi,
	onSaved,
	onRestored,
	recentTarget,
} ) {
	const isCollection = definesTrait( post );
	const template = useTemplateEditing(
		post.type === TEMPLATE_POST_TYPE ? post : null
	);
	const { isTemplate } = template;
	const readOnlyState = getReadOnlyState( post );
	const isTrashed = readOnlyState === READ_ONLY_TRASHED;
	const isInspectorExpected = useInspectorExpected();
	const isArchived = readOnlyState === READ_ONLY_ARCHIVED;
	const isLifecycleReadOnly = readOnlyState !== null;
	// A row's recent names the collection it was opened from; anything in the
	// page tree is recorded by id alone, whatever traits it carries.
	// Templates stay out of Recents.
	let autosaveRecentTarget = recentTarget ?? null;
	if ( isTemplate ) {
		autosaveRecentTarget = null;
	} else if ( isInTree( post ) ) {
		autosaveRecentTarget =
			post?.id && ! isCollection ? { id: post.id } : null;
	}
	const postLock = usePostLock( {
		postId: post.id,
		postType: post.type ?? postType,
		// The lock endpoint rejects trashed, archived and frozen posts. Disable
		// the lock as soon as one of those applies; the restore notices and
		// the Locked badge handle the read-only state from there. Templates
		// aren't documents, so the endpoint doesn't take them either.
		enabled: isActive && ! isLifecycleReadOnly && ! isTemplate,
	} );
	const { status, lastSavedAt, flushNow, isDirty, isSaving } = useAutosave( {
		isPaused: postLock.isReadOnly,
		recentTarget: autosaveRecentTarget,
	} );
	const isEditorsLocked = useEditorsLocked();
	const isReadOnly =
		isLifecycleReadOnly || postLock.isReadOnly || isEditorsLocked;
	// A frozen document can still be unlocked, archived or trashed, and a
	// frozen collection's rows stay editable: EditorBody freezes only its
	// header, schema and views.
	const isFrozen = readOnlyState === READ_ONLY_FROZEN;
	const isFrozenEditorBusy = postLock.isReadOnly || isEditorsLocked;
	const isCanvasLocked =
		isFrozen && isCollection ? isFrozenEditorBusy : isReadOnly;
	const areActionsLocked = isFrozen ? isFrozenEditorBusy : isReadOnly;
	const editorDispatch = useDispatch( editorStore );
	const { resetPost, setIsInserterOpened } = editorDispatch;
	const { setCurrentRevisionId } = unlock( editorDispatch );
	const setCurrentRevisionIdRef = useRef( setCurrentRevisionId );
	const discard = useCallback( () => resetPost(), [ resetPost ] );
	const lastNotifiedBacklinkSaveRef = useRef( null );

	const editorPostType = post.type ?? postType;
	useEffect( () => {
		onApi?.( {
			flush: flushNow,
			discard,
			postId: post.id,
			postType: editorPostType,
		} );
		return () => onApi?.( null );
	}, [ discard, editorPostType, flushNow, onApi, post.id ] );

	useEffect( () => {
		setCurrentRevisionIdRef.current = setCurrentRevisionId;
	}, [ setCurrentRevisionId ] );

	// A version doesn't outlast its document, or its time on screen.
	useEffect( () => {
		setCurrentRevisionIdRef.current?.( null );
	}, [ isActive, post.id ] );

	// Nor going to its own address again, from Home or the sidebar.
	const router = useRouter();
	useEffect( () => {
		if ( ! isActive ) {
			return undefined;
		}
		return router.subscribe( 'onBeforeLoad', ( { hrefChanged } ) => {
			if ( ! hrefChanged ) {
				setCurrentRevisionIdRef.current?.( null );
			}
		} );
	}, [ isActive, router ] );

	useEffect( () => {
		if (
			status !== 'saved' ||
			! lastSavedAt ||
			lastNotifiedBacklinkSaveRef.current === lastSavedAt
		) {
			return;
		}
		lastNotifiedBacklinkSaveRef.current = lastSavedAt;
		notifyBacklinksChanged();
		onSaved?.();
	}, [ lastSavedAt, onSaved, status ] );

	useEffect( () => {
		if (
			! pendingPost ||
			( pendingPost.id === post.id && pendingPost.type === post.type )
		) {
			return undefined;
		}

		let cancelled = false;

		// In one update, so the next document never renders with a version of
		// this one.
		const switchPost = () => {
			let ready;
			flushSync( () => {
				setCurrentRevisionIdRef.current?.( null );
				ready = onSwitchPost( pendingPost );
			} );
			return ready;
		};

		async function switchAfterSave() {
			const didFlush = await flushNow();
			if ( ! cancelled && didFlush ) {
				if ( ! isActive ) {
					switchPost();
					return;
				}
				// EntityRoute's `active` value does not move for page-to-page
				// swaps. Start the transition here and keep the old snapshot up
				// while the next editor render settles.
				withViewTransition( switchPost, {
					mode: 'hold-old-canvas',
				} );
			}
		}

		switchAfterSave();

		return () => {
			cancelled = true;
		};
	}, [
		pendingPost,
		post.id,
		post.type,
		flushNow,
		isActive,
		isDirty,
		isSaving,
		onSwitchPost,
	] );

	// Browse All writes to the editor store through EditorProvider. When that
	// flag is on, show Gutenberg's full inserter beside the canvas.
	const isInserterOpened = useSelect(
		( select ) => !! select( editorStore ).isInserterOpened(),
		[]
	);
	const isListViewOpened = useSelect(
		( select ) => select( editorStore ).isListViewOpened(),
		[]
	);
	const { setIsListViewOpened } = useDispatch( editorStore );
	const { isRevisionsMode } = useRevisionControls( {
		postId: post.id,
		postType: post.type ?? postType,
	} );
	const versionList = useVersionList( post.id, isRevisionsMode, isActive );

	// A collection's data view owns the whole body. Lifecycle-hidden documents
	// are read only, so close the inserter there too before it can dispatch a
	// block edit outside EditorBody's Disabled wrapper. Viewing a revision
	// closes it as well: there is nothing to insert there.
	useEffect( () => {
		if (
			( isCollection || isLifecycleReadOnly || isRevisionsMode ) &&
			isInserterOpened
		) {
			setIsInserterOpened( false );
		}
	}, [
		isCollection,
		isInserterOpened,
		isLifecycleReadOnly,
		isRevisionsMode,
		setIsInserterOpened,
	] );
	// The document overview stays on read-only documents (the tree is
	// disabled there, the outline still navigates), but a collection has no
	// blocks of its own to show. Viewing a revision closes it too: its
	// button is only for the document.
	const canShowOverview = ! isCollection && ! isRevisionsMode;
	useEffect( () => {
		if ( ! canShowOverview && isListViewOpened ) {
			setIsListViewOpened( false );
		}
	}, [ canShowOverview, isListViewOpened, setIsListViewOpened ] );

	let secondarySidebar = null;
	let secondarySidebarLabel;
	if (
		! isCollection &&
		! isReadOnly &&
		! isRevisionsMode &&
		isInserterOpened
	) {
		secondarySidebar = <CortextInserterSidebar />;
	} else if ( canShowOverview && isListViewOpened ) {
		secondarySidebar = <CortextListViewSidebar isLocked={ isReadOnly } />;
		secondarySidebarLabel = __( 'Document overview', 'cortext' );
	}

	const propertiesFields = isTemplate ? template.fields : fields;
	const hasProperties =
		Array.isArray( propertiesFields ) && propertiesFields.length > 0;
	const [ arePropertiesVisible, setArePropertiesVisible ] = useState( true );
	const [ isPropertiesLayoutEditing, setIsPropertiesLayoutEditing ] =
		useState( false );
	const [ layoutEditRequest, setLayoutEditRequest ] = useState( 0 );
	const togglePropertiesVisible = useCallback(
		() => setArePropertiesVisible( ( current ) => ! current ),
		[]
	);
	const requestPropertiesLayoutEdit = useCallback( () => {
		if ( ! isPropertiesLayoutEditing ) {
			setArePropertiesVisible( true );
		}
		setLayoutEditRequest( ( current ) => current + 1 );
	}, [ isPropertiesLayoutEditing ] );

	// A template shows its collection's properties with its own defaults.
	const templateProperties = isTemplate
		? {
				collectionId: template.collectionId,
				rowId: post.id,
				fields: template.fields,
				allFields: template.fields,
				detailLayoutEntries: [],
				fallbackRecord: template.fallbackRecord,
				traits: template.traits,
		  }
		: null;

	const editor = (
		<DocumentPropertiesProvider
			collectionId={ collectionId }
			// A page without traits gets one too, so the properties block
			// takes its first trait as soon as the write answers.
			rowId={ isCollection ? null : row?.id ?? post.id }
			fields={ fields }
			allFields={ allFields }
			detailLayoutEntries={ detailLayoutEntries }
			fallbackRecord={ row }
			{ ...templateProperties }
			isResolving={ propertiesResolving }
			// During a document switch, only the header repair pass should
			// wait. The visible row properties can stay on screen until the
			// next editor is ready.
			isSchemaResolving={ propertiesResolving || !! pendingPost }
			isVisible={ arePropertiesVisible }
			isLayoutEditing={ isPropertiesLayoutEditing }
			layoutEditRequest={ layoutEditRequest }
			onLayoutEditingChange={ setIsPropertiesLayoutEditing }
			onRequestLayoutEdit={ requestPropertiesLayoutEdit }
			onToggleVisible={ togglePropertiesVisible }
		>
			<CortextMentions />
			<PropertyBindingsFields />
			<DocumentActions
				disabled={ isReadOnly }
				isRetired={ isTrashed || isArchived }
				isReadOnlyDocument={ isLifecycleReadOnly }
				isTemplate={ isTemplate }
				canInsertBlocks={ ! isCollection }
				isActive={ isActive }
				postId={ post.id }
				postType={ post.type ?? postType }
				topBarActions={ topBarActions }
				hasProperties={ hasProperties }
				arePropertiesVisible={ arePropertiesVisible }
				isPropertiesLayoutEditing={ isPropertiesLayoutEditing }
				onEditPropertiesLayout={ requestPropertiesLayoutEdit }
				onTogglePropertiesVisible={ togglePropertiesVisible }
				versionList={ versionList }
			/>
			<CanvasInterfaceSkeleton
				className={ [
					'cortext-canvas',
					isTrashed && 'is-trashed',
					isArchived && 'is-archived',
					isInspectorExpected && 'is-inspector-expected',
					versionList.isFolded && 'is-version-list-folded',
				]
					.filter( Boolean )
					.join( ' ' ) }
				content={
					<>
						{ isActive && (
							<VersionBar
								isReadOnly={ isReadOnly }
								postId={ post.id }
								postType={ post.type ?? postType }
							/>
						) }
						{ isCollection ? (
							<CollectionBand
								postId={ post.id }
								postType={ post.type ?? postType }
							/>
						) : null }
						{ isTemplate ? (
							<TemplateBar collection={ template.collection } />
						) : (
							notice
						) }
						<PostLockFailureNotice
							error={
								isLifecycleReadOnly ? null : postLock.error
							}
							isRetrying={ postLock.isAcquiring }
							onRetry={ postLock.retry }
						/>
						<PostLockConflictNotice postLock={ postLock } />
						<PublishedStyleNotice postId={ post.id } />
						<VisualCanvas
							featuredMedia={ post.featured_media }
							isTemplate={ isTemplate }
							isActive={ isActive }
							isEditorSurfaceDisplayed={
								isEditorSurfaceDisplayed
							}
							isLocked={ isCanvasLocked }
							isSurfaceFocusPending={
								! isLifecycleReadOnly &&
								postLock.isReadOnly &&
								! postLock.isFailed &&
								! postLock.hasConflict &&
								! postLock.isLocked
							}
							postId={ post.id }
							postType={ post.type ?? postType }
							surfaceFocusRequest={ surfaceFocusRequest }
							completeSurfaceFocus={ completeSurfaceFocus }
							onReady={ onDisplayedPost }
							onRestored={ onRestored }
						/>
						{ isActive && isEditorSurfaceDisplayed && (
							<OutlineRail />
						) }
						{ isActive && (
							<RevisionBar
								postId={ post.id }
								postType={ post.type ?? postType }
								versionList={ versionList }
							/>
						) }
					</>
				}
				secondarySidebar={ secondarySidebar }
				secondarySidebarLabel={ secondarySidebarLabel }
				sidebar={ <InspectorSidebarSlot /> }
			/>
			<PostLockModal
				isOpen={ ! isLifecycleReadOnly && postLock.isLocked }
				isTakeover={ postLock.isTakeover }
				isTakingOver={ postLock.isTakingOver }
				onTakeOver={ postLock.takeOver }
				user={ postLock.user }
			/>
			<DocumentInspectorSidebar
				isLocked={ isReadOnly }
				areActionsLocked={ areActionsLocked }
				postId={ post.id }
				postType={ postType }
				versionList={ versionList }
			/>
		</DocumentPropertiesProvider>
	);

	// A template's properties save into the template as defaults.
	return isTemplate ? (
		<RowMutationContext.Provider value={ template.mutationContext }>
			{ editor }
		</RowMutationContext.Provider>
	) : (
		editor
	);
}

export default function Canvas( {
	postId,
	postType = POST_TYPE,
	collectionId,
	fields,
	allFields,
	detailLayoutEntries,
	row,
	propertiesResolving = false,
	onDisplayedPost,
	isActive,
	isEditorSurfaceDisplayed = false,
	surfaceFocusRequest = null,
	completeSurfaceFocus = null,
	topBarActions = null,
	notice = null,
	onApi,
	onSaved,
	onRestored,
	recentTarget,
	useSubRegistry = false,
} ) {
	const { record: requestedPost } = useEntityRecord(
		'postType',
		postType,
		postId
	);
	const [ displayedPost, setDisplayedPost ] = useState( null );
	const pendingDisplayResolversRef = useRef( new Map() );
	const rowContextCacheRef = useRef( new Map() );
	const incomingRowContext = useMemo(
		() =>
			makeRowDocumentContext( {
				documentId: row?.id ?? postId,
				collectionId,
				fields,
				allFields,
				detailLayoutEntries,
				row,
				isResolving: propertiesResolving,
			} ),
		[
			allFields,
			collectionId,
			detailLayoutEntries,
			fields,
			postId,
			propertiesResolving,
			row,
		]
	);
	// Keep the editor on the last painted post until CanvasEditor has saved
	// and opted into the next one. Jumping straight to `requestedPost` would
	// remount the editor in the middle of navigation.
	const renderedPost = displayedPost ?? requestedPost;
	const renderedRowContext = rowDocumentContextForEditorPost(
		rowContextCacheRef.current,
		renderedPost?.id,
		incomingRowContext,
		postId
	);

	useEffect( () => {
		rememberRowDocumentContext(
			rowContextCacheRef.current,
			incomingRowContext
		);
	}, [ incomingRowContext ] );

	useEffect( () => {
		if ( ! requestedPost ) {
			return;
		}
		setDisplayedPost( ( current ) => {
			if ( ! current ) {
				return requestedPost;
			}
			// Same document: refresh with the freshest payload.
			if (
				current.id === requestedPost.id &&
				current.type === requestedPost.type
			) {
				return requestedPost;
			}
			// Different document or type: keep the current editor up. CanvasEditor
			// will flush edits and switch posts explicitly.
			return current;
		} );
	}, [ requestedPost ] );

	useEffect( () => {
		const pendingDisplayResolvers = pendingDisplayResolversRef.current;
		return () => {
			pendingDisplayResolvers.forEach( ( pending ) => {
				window.clearTimeout( pending.timeoutId );
				pending.resolve();
			} );
			pendingDisplayResolvers.clear();
		};
	}, [] );

	const handleDisplayedPost = useCallback(
		( id, type ) => {
			const key = documentKey( type, id );
			const pending = key
				? pendingDisplayResolversRef.current.get( key )
				: null;
			if ( pending ) {
				window.clearTimeout( pending.timeoutId );
				pendingDisplayResolversRef.current.delete( key );
				pending.resolve();
			}
			onDisplayedPost?.( id, type );
		},
		[ onDisplayedPost ]
	);

	const switchDisplayedPost = useCallback(
		( nextPost ) => {
			const key = documentKey( nextPost?.type ?? postType, nextPost?.id );
			const readyPromise = new Promise( ( resolve ) => {
				if ( ! key || typeof window === 'undefined' ) {
					resolve();
					return;
				}

				const existing = pendingDisplayResolversRef.current.get( key );
				if ( existing ) {
					window.clearTimeout( existing.timeoutId );
					existing.resolve();
				}

				const pending = { resolve, timeoutId: null };
				pending.timeoutId = window.setTimeout( () => {
					if (
						pendingDisplayResolversRef.current.get( key ) !==
						pending
					) {
						return;
					}
					pendingDisplayResolversRef.current.delete( key );
					resolve();
				}, CANVAS_SWITCH_READY_TIMEOUT );
				pendingDisplayResolversRef.current.set( key, pending );
			} );

			setDisplayedPost( nextPost );
			return readyPromise;
		},
		[ postType ]
	);

	const pendingPost =
		renderedPost &&
		requestedPost &&
		( requestedPost.type !== renderedPost.type ||
			requestedPost.id !== renderedPost.id )
			? requestedPost
			: null;
	// `pendingPost` only exists once the next record has resolved. On a slow
	// request, compare the URL target with the post still on screen so the
	// progress bar covers the whole click-to-paint gap.
	const isCrossDocNav = Boolean(
		renderedPost &&
			postId &&
			( String( postId ) !== String( renderedPost.id ) ||
				( postType && postType !== renderedPost.type ) )
	);
	const showProgress = useDelayedFlag( ! renderedPost || isCrossDocNav );
	if ( ! renderedPost ) {
		return (
			<div className="cortext-canvas__loading cortext-canvas__loading--document">
				{ showProgress ? <CanvasProgressBar /> : null }
			</div>
		);
	}

	return (
		<>
			{ showProgress && (
				<div className="cortext-canvas__pending-progress">
					<CanvasProgressBar />
				</div>
			) }
			<EditorProvider
				post={ renderedPost }
				settings={ getEditorSettings( {
					canCreateChild:
						renderedPost.type !== TEMPLATE_POST_TYPE &&
						documentFeatures( renderedPost ).canCreateChild,
				} ) }
				useSubRegistry={ useSubRegistry }
			>
				{ /* A page created from a template's link picker would land
				under the template, outside the tree. */ }
				<CortextLinkSuggestions
					allowCreate={ renderedPost.type !== TEMPLATE_POST_TYPE }
				/>
				<CanvasEditor
					post={ renderedPost }
					postType={ renderedPost.type ?? postType }
					collectionId={ renderedRowContext?.collectionId }
					fields={ renderedRowContext?.fields }
					allFields={ renderedRowContext?.allFields }
					detailLayoutEntries={
						renderedRowContext?.detailLayoutEntries
					}
					row={ renderedRowContext?.row }
					propertiesResolving={
						renderedRowContext?.isResolving ?? false
					}
					pendingPost={ pendingPost }
					onSwitchPost={ switchDisplayedPost }
					onDisplayedPost={ handleDisplayedPost }
					isActive={ isActive }
					isEditorSurfaceDisplayed={ isEditorSurfaceDisplayed }
					surfaceFocusRequest={ surfaceFocusRequest }
					completeSurfaceFocus={ completeSurfaceFocus }
					topBarActions={ topBarActions }
					notice={ notice }
					onApi={ onApi }
					onSaved={ onSaved }
					onRestored={ onRestored }
					recentTarget={ recentTarget }
				/>
			</EditorProvider>
		</>
	);
}
