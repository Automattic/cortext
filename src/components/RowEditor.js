// Editor-coupled subtree of the row detail surface. Loaded as part of the
// `editor` lazy chunk (shared with Canvas) so the Cortext wrappers around
// EditorProvider/EditorBody, the autosave bridge, and the row property
// panel stay off the initial admin bundle. The row peek's chrome
// (toolbar, modal frame, navigation buttons) lives in RowDetailView and
// renders synchronously; only this inner stack suspends on first row open.
import { EditorProvider } from '@wordpress/editor';
import {
	Fragment,
	memo,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { SlotFillProvider } from '@wordpress/components';
import { useViewportMatch } from '@wordpress/compose';

import usePostLock from '../hooks/usePostLock';
import { getReadOnlyState } from '../documents/readOnly';
import { getEditorSettings } from './initEditor';
import { documentFeatures } from '../documents/capabilities';
import { useSurfaceFocusIntent } from './SurfaceFocusContext';
import { useEditorsLocked } from './ActiveEditorContext';
import { DocumentPropertiesProvider } from './DocumentPropertiesContext';
import { EditorSurfaceProvider } from './EditorSurfaceContext';
import EditorBody from './EditorBody';
import {
	PostLockConflictNotice,
	PostLockFailureNotice,
	PostLockModal,
} from './PostLockControls';
import CortextLinkSuggestions from './CortextLinkSuggestions';
import { CortextMentions } from './mention';
import { RowMutationContext } from './EditableCell';
import { getPeekEditorKind } from './peek/editorKinds';
import { TEMPLATE_POST_TYPE } from '../templates/constants';

const ROW_DETAIL_EDITOR_CSS = `
	body {
		background: var(--cortext-canvas-surface);
	}

	.editor-styles-wrapper {
		box-sizing: border-box;
		min-height: 100%;
		padding: 24px 32px 48px;
	}

	.editor-styles-wrapper .wp-block-post-content {
		margin-block-start: 0;
	}

	.editor-styles-wrapper > .block-editor-block-list__layout,
	.editor-styles-wrapper .block-editor-block-list__layout.is-root-container {
		min-height: 180px;
	}

	.editor-styles-wrapper .block-list-appender {
		margin-top: 12px;
	}
`;

// On a narrow screen the text keeps the margins it has on a full page. A side
// peek on a wide screen can be as narrow as a phone, so a media query in the
// canvas can't tell them apart.
const NARROW_SCREEN_STYLES = [
	{ css: '.editor-styles-wrapper { padding-inline: 0; }' },
];

const ROW_DETAIL_EXTRA_STYLES = [ { css: ROW_DETAIL_EDITOR_CSS } ];

// The row canvas styles, plus any the kind adds, built once per kind.
const extraStylesByKind = new WeakMap();
function extraStylesFor( kind ) {
	if ( ! kind.extraStyles ) {
		return ROW_DETAIL_EXTRA_STYLES;
	}
	if ( ! extraStylesByKind.has( kind ) ) {
		extraStylesByKind.set( kind, [
			...ROW_DETAIL_EXTRA_STYLES,
			...kind.extraStyles,
		] );
	}
	return extraStylesByKind.get( kind );
}

function DetailPaneContent( {
	collectionId,
	detailKey,
	fields,
	allFields,
	detailLayoutEntries,
	isActive,
	isHidden,
	isPropertiesLayoutEditing,
	kind,
	layoutEditRequest,
	mutationContext,
	onApi,
	onLayoutEditingChange,
	onPaneReady,
	onRequestLayoutEdit,
	onRestored,
	onSaved,
	onTogglePropertiesVisible,
	postType,
	propertiesRecord,
	propertiesVisible,
	row,
	rowId,
	shouldAcquirePostLock,
	traits,
} ) {
	const isNarrow = useViewportMatch( 'medium', '<' );
	const extraStyles = useMemo(
		() => [
			...extraStylesFor( kind ),
			...( isNarrow ? NARROW_SCREEN_STYLES : [] ),
		],
		[ isNarrow, kind ]
	);
	const isLifecycleReadOnly = getReadOnlyState( row ) !== null;
	const postLock = usePostLock( {
		postId: row?.id ?? rowId,
		postType,
		enabled: shouldAcquirePostLock && ! isLifecycleReadOnly,
	} );
	const isTemplate = postType === TEMPLATE_POST_TYPE;
	const isEditorsLocked = useEditorsLocked();
	const isReadOnly =
		isLifecycleReadOnly || postLock.isReadOnly || isEditorsLocked;
	const [ isEditorReady, setIsEditorReady ] = useState( false );
	const notifiedReadyKeyRef = useRef( null );
	const handleReady = useCallback( () => setIsEditorReady( true ), [] );
	// A page made with /page in the peek opens here with its title ready.
	const { request: surfaceFocusRequest, consume: completeSurfaceFocus } =
		useSurfaceFocusIntent();
	const isPostLockSettled =
		isLifecycleReadOnly ||
		! postLock.isReadOnly ||
		postLock.isFailed ||
		postLock.hasConflict ||
		postLock.isLocked;

	useEffect( () => {
		setIsEditorReady( false );
		notifiedReadyKeyRef.current = null;
	}, [ detailKey ] );

	useEffect( () => {
		if (
			! isEditorReady ||
			! isPostLockSettled ||
			notifiedReadyKeyRef.current === detailKey
		) {
			return;
		}
		notifiedReadyKeyRef.current = detailKey;
		onPaneReady( detailKey );
	}, [ detailKey, isEditorReady, isPostLockSettled, onPaneReady ] );

	const content = (
		<DocumentPropertiesProvider
			collectionId={ collectionId }
			rowId={ rowId ?? row?.id }
			fields={ fields }
			allFields={ allFields }
			detailLayoutEntries={ detailLayoutEntries }
			fallbackRecord={ propertiesRecord ?? row }
			traits={ traits }
			isVisible={ propertiesVisible }
			isLayoutEditing={ isPropertiesLayoutEditing }
			layoutEditRequest={ layoutEditRequest }
			onLayoutEditingChange={ onLayoutEditingChange }
			onRequestLayoutEdit={ onRequestLayoutEdit }
			onToggleVisible={ onTogglePropertiesVisible }
		>
			<PostLockFailureNotice
				error={ isLifecycleReadOnly ? null : postLock.error }
				isRetrying={ postLock.isAcquiring }
				onRetry={ postLock.retry }
			/>
			<PostLockConflictNotice
				postLock={ postLock }
				isTemplate={ isTemplate }
			/>
			<EditorBody
				isActive={ isActive && ! isHidden }
				isLocked={ isReadOnly }
				postId={ row?.id }
				postType={ postType }
				extraStyles={ extraStyles }
				onReady={ handleReady }
				onRestored={ onRestored }
				showIdentityActions={ kind.showIdentityActions }
				surfaceFocusRequest={ surfaceFocusRequest }
				completeSurfaceFocus={ completeSurfaceFocus }
				isEditorSurfaceDisplayed={ isEditorReady }
			/>
			<PostLockModal
				isOpen={ ! isLifecycleReadOnly && postLock.isLocked }
				isTakeover={ postLock.isTakeover }
				isTemplate={ isTemplate }
				isTakingOver={ postLock.isTakingOver }
				onTakeOver={ postLock.takeOver }
				user={ postLock.user }
			/>
		</DocumentPropertiesProvider>
	);

	// A kind can scope what the pane registers, such as its property saves.
	const { SaveBridge, PaneScope = Fragment } = kind;

	return (
		<PaneScope>
			<SaveBridge
				collectionId={ collectionId }
				isActive={ isActive }
				isSavePaused={ postLock.isReadOnly }
				onApi={ onApi }
				onSaved={ onSaved }
				postId={ row?.id ?? rowId }
				postType={ postType }
				rowId={ rowId }
			/>
			{ mutationContext ? (
				<RowMutationContext.Provider value={ mutationContext }>
					{ content }
				</RowMutationContext.Provider>
			) : (
				content
			) }
			<div
				aria-hidden={ isHidden ? true : undefined }
				{ ...( isHidden ? { inert: '' } : {} ) }
			/>
		</PaneScope>
	);
}

function RowEditor( {
	collectionId,
	detailKey,
	fields,
	allFields,
	detailLayoutEntries,
	isActive,
	isHidden,
	isPropertiesLayoutEditing,
	layoutEditRequest,
	mutationContext,
	onApi,
	onLayoutEditingChange,
	onPaneReady,
	onRequestLayoutEdit,
	onRestored,
	onSaved,
	onTogglePropertiesVisible,
	post,
	postType,
	propertiesRecord,
	propertiesVisible,
	row,
	rowId,
	shouldAcquirePostLock = false,
	traits,
} ) {
	const kind = getPeekEditorKind( postType );
	return (
		<EditorProvider
			post={ post }
			settings={ getEditorSettings( {
				canCreateChild:
					kind.editorSettings.canCreateChild ??
					documentFeatures( post ).canCreateChild,
			} ) }
			useSubRegistry
		>
			<CortextLinkSuggestions />
			{ kind.hasMentions ? <CortextMentions /> : null }
			{ /* tech-debt.md#td-row-detail-toolbar-isolation: row detail owns these SlotFills while
			     peek/modal are open. */ }
			<SlotFillProvider>
				<EditorSurfaceProvider hasBlockInspector={ false }>
					<DetailPaneContent
						collectionId={ collectionId }
						detailKey={ detailKey }
						fields={ fields }
						allFields={ allFields }
						detailLayoutEntries={ detailLayoutEntries }
						isActive={ isActive }
						isHidden={ isHidden }
						isPropertiesLayoutEditing={ isPropertiesLayoutEditing }
						kind={ kind }
						layoutEditRequest={ layoutEditRequest }
						mutationContext={ mutationContext }
						onApi={ onApi }
						onLayoutEditingChange={ onLayoutEditingChange }
						onPaneReady={ onPaneReady }
						onRequestLayoutEdit={ onRequestLayoutEdit }
						onRestored={ onRestored }
						onSaved={ onSaved }
						onTogglePropertiesVisible={ onTogglePropertiesVisible }
						postType={ postType }
						propertiesRecord={ propertiesRecord }
						propertiesVisible={ propertiesVisible }
						row={ row }
						rowId={ rowId }
						shouldAcquirePostLock={ shouldAcquirePostLock }
						traits={ traits }
					/>
				</EditorSurfaceProvider>
			</SlotFillProvider>
		</EditorProvider>
	);
}

// The peek re-renders when it switches modes. Skip the editor unless its own
// props changed, so only the panel's chrome updates.
export default memo( RowEditor );
