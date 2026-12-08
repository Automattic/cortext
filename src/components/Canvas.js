import { __ } from '@wordpress/i18n';
import { useEntityRecord } from '@wordpress/core-data';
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
	closeSmall,
	cog,
	listView,
	pencil,
	plus,
	seen,
	unseen,
} from '@wordpress/icons';
import {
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
import useDelayedFlag from '../hooks/useDelayedFlag';
import useMediaQuery from '../hooks/useMediaQuery';
import usePostLock from '../hooks/usePostLock';
import { withViewTransition } from '../hooks/viewTransition';
import { notifyBacklinksChanged } from '../hooks/backlinksInvalidation';
import { definesTrait, isInTree } from '../documents/capabilities';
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
import { DocumentPropertiesProvider } from './DocumentPropertiesContext';
import DocumentPublishToggle from './DocumentPublishToggle';
import EditorBody from './EditorBody';
import OutlineRail from './OutlineRail';
import { PostLockFailureNotice, PostLockModal } from './PostLockControls';
import { CanvasProgressBar } from './Skeleton';
import { TopBarActionsFill } from './WorkspaceTopBar';
import DocumentEditedInfo from './DocumentEditedInfo';
import DocumentInspectorSidebar, {
	INSPECTOR_SCOPE,
	InspectorSidebarSlot,
	DOCUMENT_INSPECTOR,
	getActiveInspectorArea,
	isInspectorArea,
} from './DocumentInspectorSidebar';
import {
	makeRowDocumentContext,
	rememberRowDocumentContext,
	rowDocumentContextForEditorPost,
} from '../router/rowContextCache';

function InserterToggle( { disabled = false } ) {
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
		/>
	);
}

const LIST_VIEW_SHORTCUT = 'cortext/toggle-list-view';

// Opens and closes the document overview beside the canvas. It shares that
// spot with the inserter; the editor store closes one when the other opens.
// ⌃⌥O (Shift+Alt+O off a Mac) is the block editor's List View shortcut. The
// toggle only renders in the visible pane, so a kept-alive background editor
// doesn't answer it too.
function ListViewToggle() {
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
	useShortcut( LIST_VIEW_SHORTCUT, ( event ) => {
		event.preventDefault();
		// Closing it from inside the overview hands focus back to the button,
		// as closing it with Escape does.
		const focus = buttonRef.current?.ownerDocument.activeElement;
		if ( isOpen && focus?.closest( '.cortext-list-view-sidebar' ) ) {
			buttonRef.current.focus();
		}
		setIsListViewOpened( ! isOpen );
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
		/>
	);
}

function DocumentActions( {
	disabled = false,
	isRetired = false,
	isReadOnlyDocument = false,
	canInsertBlocks = true,
	isActive,
	postId,
	topBarActions,
	hasProperties,
	arePropertiesVisible,
	isPropertiesLayoutEditing,
	onEditPropertiesLayout,
	onTogglePropertiesVisible,
} ) {
	const { enableComplementaryArea, disableComplementaryArea } =
		useDispatch( interfaceStore );
	const isInspectorOpen = useSelect(
		( select ) => isInspectorArea( getActiveInspectorArea( select ) ),
		[]
	);
	// Pages and rows both open the document tab first: page metadata for pages,
	// row properties for rows. Block details stay in the second tab.
	const defaultInspector = DOCUMENT_INSPECTOR;

	// Canvas stays mounted across route changes (preservePaint keeps the
	// editor iframe warm). Suppress the Fill when this page isn't the active
	// pane so a backgrounded editor doesn't keep projecting Save/Publish into
	// the workspace top bar over a collection.
	if ( ! isActive ) {
		return null;
	}

	return (
		<TopBarActionsFill>
			<div className="cortext-document-actions">
				<DocumentEditedInfo postId={ postId } size="compact" />
				{ /* Adding blocks, publishing, and the properties layout don't
				apply to a trashed or archived document, so only the overview and
				Settings stay. A locked document keeps Publish to show whether it's
				public, but can't take new blocks or a new properties layout. */ }
				{ canInsertBlocks && ! isReadOnlyDocument ? (
					<InserterToggle disabled={ disabled } />
				) : null }
				{ canInsertBlocks ? <ListViewToggle /> : null }
				{ ! isRetired && topBarActions }
				{ ! isRetired && (
					<DocumentPublishToggle
						postId={ postId }
						disabled={ disabled }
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
						/>
						{ ! isReadOnlyDocument && (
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
							/>
						) }
					</>
				) : null }
				<Button
					className="cortext-document-actions__settings"
					icon={ cog }
					size="compact"
					label={ __( 'Settings', 'cortext' ) }
					isPressed={ isInspectorOpen }
					onClick={ () =>
						isInspectorOpen
							? disableComplementaryArea( INSPECTOR_SCOPE )
							: enableComplementaryArea(
									INSPECTOR_SCOPE,
									defaultInspector
							  )
					}
				/>
			</div>
		</TopBarActionsFill>
	);
}

function VisualCanvas( {
	featuredMedia,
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
							aria-label={ __( 'Settings', 'cortext' ) }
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
	const readOnlyState = getReadOnlyState( post );
	const isTrashed = readOnlyState === READ_ONLY_TRASHED;
	const isArchived = readOnlyState === READ_ONLY_ARCHIVED;
	const isLifecycleReadOnly = readOnlyState !== null;
	// A row's recent names the collection it was opened from; anything in the
	// page tree is recorded by id alone, whatever traits it carries.
	let autosaveRecentTarget = recentTarget ?? null;
	if ( isInTree( post ) ) {
		autosaveRecentTarget =
			post?.id && ! isCollection ? { id: post.id } : null;
	}
	const { status, lastSavedAt, flushNow, isDirty, isSaving } = useAutosave( {
		recentTarget: autosaveRecentTarget,
	} );
	const postLock = usePostLock( {
		postId: post.id,
		postType: post.type ?? postType,
		// The lock endpoint rejects trashed, archived and frozen posts. Disable
		// the lock as soon as one of those applies; the restore notices and
		// the Locked badge handle the read-only state from there.
		enabled: isActive && ! isLifecycleReadOnly,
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
	const { resetPost, setIsInserterOpened } = useDispatch( editorStore );
	const discard = useCallback( () => resetPost(), [ resetPost ] );
	const lastNotifiedBacklinkSaveRef = useRef( null );

	const editorPostType = post.type ?? postType;
	useEffect( () => {
		onApi?.( {
			flushNow,
			discard,
			postId: post.id,
			postType: editorPostType,
		} );
		return () => onApi?.( null );
	}, [ discard, editorPostType, flushNow, onApi, post.id ] );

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

		async function switchAfterSave() {
			const didFlush = await flushNow();
			if ( ! cancelled && didFlush ) {
				if ( ! isActive ) {
					onSwitchPost( pendingPost );
					return;
				}
				// EntityRoute's `active` value does not move for page-to-page
				// swaps. Start the transition here and keep the old snapshot up
				// while the next editor render settles.
				withViewTransition( () => onSwitchPost( pendingPost ), {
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

	// A collection's data view owns the whole body. Lifecycle-hidden documents
	// are read only, so close the inserter there too before it can dispatch a
	// block edit outside EditorBody's Disabled wrapper.
	useEffect( () => {
		if ( ( isCollection || isLifecycleReadOnly ) && isInserterOpened ) {
			setIsInserterOpened( false );
		}
	}, [
		isCollection,
		isInserterOpened,
		isLifecycleReadOnly,
		setIsInserterOpened,
	] );
	// The document overview stays on read-only documents (the tree is
	// disabled there, the outline still navigates), but a collection has no
	// blocks of its own to show.
	useEffect( () => {
		if ( isCollection && isListViewOpened ) {
			setIsListViewOpened( false );
		}
	}, [ isCollection, isListViewOpened, setIsListViewOpened ] );

	let secondarySidebar = null;
	let secondarySidebarLabel;
	if ( ! isCollection && ! isReadOnly && isInserterOpened ) {
		secondarySidebar = <CortextInserterSidebar />;
	} else if ( ! isCollection && isListViewOpened ) {
		secondarySidebar = <CortextListViewSidebar isLocked={ isReadOnly } />;
		secondarySidebarLabel = __( 'Document overview', 'cortext' );
	}

	const hasProperties = Array.isArray( fields ) && fields.length > 0;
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

	return (
		<DocumentPropertiesProvider
			collectionId={ collectionId }
			// A page without traits gets one too, so the properties block
			// takes its first trait as soon as the write answers.
			rowId={ isCollection ? null : row?.id ?? post.id }
			fields={ fields }
			allFields={ allFields }
			detailLayoutEntries={ detailLayoutEntries }
			fallbackRecord={ row }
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
			<DocumentActions
				disabled={ isReadOnly }
				isRetired={ isTrashed || isArchived }
				isReadOnlyDocument={ isLifecycleReadOnly }
				canInsertBlocks={ ! isCollection }
				isActive={ isActive }
				postId={ post.id }
				topBarActions={ topBarActions }
				hasProperties={ hasProperties }
				arePropertiesVisible={ arePropertiesVisible }
				isPropertiesLayoutEditing={ isPropertiesLayoutEditing }
				onEditPropertiesLayout={ requestPropertiesLayoutEdit }
				onTogglePropertiesVisible={ togglePropertiesVisible }
			/>
			<CanvasInterfaceSkeleton
				className={ [
					'cortext-canvas',
					isTrashed && 'is-trashed',
					isArchived && 'is-archived',
				]
					.filter( Boolean )
					.join( ' ' ) }
				content={
					<>
						{ notice }
						<PostLockFailureNotice
							error={
								isLifecycleReadOnly ? null : postLock.error
							}
							isRetrying={ postLock.isAcquiring }
							onRetry={ postLock.retry }
						/>
						<VisualCanvas
							featuredMedia={ post.featured_media }
							isActive={ isActive }
							isEditorSurfaceDisplayed={
								isEditorSurfaceDisplayed
							}
							isLocked={ isCanvasLocked }
							isSurfaceFocusPending={
								! isLifecycleReadOnly &&
								postLock.isReadOnly &&
								! postLock.isFailed &&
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
			/>
		</DocumentPropertiesProvider>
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
			onDisplayedPost?.( id );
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
				settings={ getEditorSettings() }
				useSubRegistry={ useSubRegistry }
			>
				<CortextLinkSuggestions allowCreate />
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
