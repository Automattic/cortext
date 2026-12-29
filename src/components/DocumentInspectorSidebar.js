import {
	BlockInspector,
	MediaUploadCheck,
	store as blockEditorStore,
} from '@wordpress/block-editor';
import { createBlock } from '@wordpress/blocks';
import {
	Button,
	Disabled,
	Notice,
	PanelBody,
	TextControl,
	privateApis as componentsPrivateApis,
} from '@wordpress/components';
import {
	useEntityProp,
	useEntityRecord,
	store as coreStore,
} from '@wordpress/core-data';
import { useDispatch, useSelect } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import {
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useState,
} from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import {
	box as archiveIcon,
	home as homeIcon,
	lock as lockIcon,
	people as peopleIcon,
	starEmpty,
	starFilled,
	trash,
	unlock as unlockIcon,
} from '@wordpress/icons';
import {
	ComplementaryArea,
	store as interfaceStore,
} from '@wordpress/interface';

import CanvasOwnerInspector, {
	useHasCanvasOwnerInspector,
	useIsCanvasOwnerSelected,
} from './CanvasOwnerInspector';
import './DocumentInspectorSidebar.scss';

import DocumentPropertiesActions from './DocumentPropertiesActions';
import { openDocumentVisibility } from './DocumentVisibilityHost';
import BacklinksPanel from './BacklinksPanel';
import GraphPanel from './graph/GraphPanel';
import TraitsInspectorPanel from './TraitsInspectorPanel';
import MediaPicker from './MediaPicker';
import DocumentIcon from './DocumentIcon';
import {
	DocumentEditedDetails,
	useDocumentEditedInfo,
} from './DocumentEditedInfo';
import DocumentIdentityControls from './DocumentIdentityControls';
import KindOfPanel from './KindOfPanel';
import SubItemsPanel from './SubItemsSwitch';
import TemplateInspectorPanel from './TemplateInspectorPanel';
import useHoldUntil from '../hooks/useHoldUntil';
import useInspectorScope, {
	getInspectorScope,
} from '../hooks/useInspectorScope';
import usePhoneScreen, { isPhoneScreen } from '../hooks/usePhoneScreen';
import { TEMPLATE_POST_TYPE } from '../templates/actions';
import { SkeletonBlock } from './Skeleton';
import RevisionHistoryHandle from './RevisionHistoryHandle';
import { RevisionHistoryList } from './RevisionHistoryList';
import {
	BLOCK_INSPECTOR,
	DOCUMENT_INSPECTOR,
	REVISION_HISTORY_PANEL,
	isInspectorArea,
} from './editorPanelConstants';
import useDelayedFlag, {
	SKELETON_MIN_VISIBLE_MS,
} from '../hooks/useDelayedFlag';
import { definesTrait } from '../documents/capabilities';
import { READ_ONLY_FROZEN } from '../documents/readOnly';
import { titlePropertyLabel } from '../documents/titleProperty';
import {
	selectCurrentPostReadOnlyState,
	useIsDocumentFrozen,
} from '../documents/readOnlyStore';
import { unlock } from '../lock-unlock';
import { useFavorites } from '../hooks/useFavorites';
import { useWorkspaceHome } from '../hooks/useWorkspaceHome';
import { useRevisionControls } from '../hooks/useRevisions';
import {
	archiveDocument,
	freezeDocument,
	setHomeDocument,
	trashDocument,
	unfreezeDocument,
} from '../documents/actions';
import { useActiveEditor } from './ActiveEditorContext';
import { CollectionColorControl } from './CollectionColor';

const { Tabs } = unlock( componentsPrivateApis );

export {
	BLOCK_INSPECTOR,
	DOCUMENT_INSPECTOR,
	isInspectorArea,
} from './editorPanelConstants';

export function getActiveInspectorArea( select ) {
	try {
		return select( interfaceStore ).getActiveComplementaryArea(
			getInspectorScope( select )
		);
	} catch {
		return null;
	}
}

export function InspectorSidebarSlot( props ) {
	const scope = useInspectorScope();
	return <ComplementaryArea.Slot scope={ scope } { ...props } />;
}

function InspectorTabsHeader( { tabs } ) {
	if ( tabs.length === 0 ) {
		return null;
	}
	return (
		<Tabs.TabList>
			{ tabs.map( ( tab ) => (
				<Tabs.Tab
					key={ tab.id }
					tabId={ tab.id }
					data-tab-id={ tab.id }
				>
					{ tab.label }
				</Tabs.Tab>
			) ) }
		</Tabs.TabList>
	);
}

function InspectorComplementaryArea( {
	children,
	className,
	closeLabel = __( 'Close document details', 'cortext' ),
	identifier,
	isActiveByDefault,
	tabs,
	title,
} ) {
	const tabsContextValue = useContext( Tabs.Context );
	const scope = useInspectorScope();

	return (
		<ComplementaryArea
			// It remembers whether to reopen after a resize; each scope starts afresh.
			key={ scope }
			scope={ scope }
			identifier={ identifier }
			title={ title }
			closeLabel={ closeLabel }
			isPinnable={ false }
			isActiveByDefault={ isActiveByDefault }
			className={ [ 'editor-sidebar__panel', className ]
				.filter( Boolean )
				.join( ' ' ) }
			headerClassName="editor-sidebar__panel-tabs"
			header={
				<Tabs.Context.Provider value={ tabsContextValue }>
					<InspectorTabsHeader tabs={ tabs } />
				</Tabs.Context.Provider>
			}
		>
			<Tabs.Context.Provider value={ tabsContextValue }>
				<Tabs.TabPanel tabId={ identifier } focusable={ false }>
					{ children }
				</Tabs.TabPanel>
			</Tabs.Context.Provider>
		</ComplementaryArea>
	);
}

function InspectorToolGroup( { label, children } ) {
	return (
		<div className="cortext-document-inspector__tool">
			<div className="cortext-document-inspector__tool-label">
				{ label }
			</div>
			{ children }
		</div>
	);
}

function DocumentIconInspectorControls( { postId, postType } ) {
	const [ meta ] = useEntityProp( 'postType', postType, 'meta', postId );
	const iconMeta = meta?.cortext_document_icon ?? '';
	const { coverIndex, hasCoverBlock, iconBlockId } = useSelect(
		( select ) => {
			const blocks = select( blockEditorStore ).getBlocks();
			const coverBlock = blocks.find(
				( block ) => block?.name === 'cortext/document-cover'
			);
			const iconBlock = blocks.find(
				( block ) => block?.name === 'cortext/document-icon'
			);
			return {
				coverIndex: coverBlock ? blocks.indexOf( coverBlock ) : -1,
				hasCoverBlock: Boolean( coverBlock ),
				iconBlockId: iconBlock?.clientId ?? null,
			};
		},
		[]
	);
	const { insertBlocks, removeBlock, updateBlockAttributes } =
		useDispatch( blockEditorStore );
	const { editEntityRecord, saveEditedEntityRecord } =
		useDispatch( coreStore );
	const [ isRemoving, setIsRemoving ] = useState( false );

	const removeIconBlock = useCallback( () => {
		if ( ! iconBlockId ) {
			return;
		}
		updateBlockAttributes( iconBlockId, { lock: {} } );
		removeBlock( iconBlockId, false );
	}, [ iconBlockId, removeBlock, updateBlockAttributes ] );

	const syncIconBlock = useCallback(
		( nextMetaValue ) => {
			if ( ! nextMetaValue ) {
				removeIconBlock();
				return;
			}
			if ( iconBlockId ) {
				return;
			}
			const insertIndex = hasCoverBlock ? coverIndex + 1 : 0;
			insertBlocks(
				createBlock( 'cortext/document-icon', {
					lock: { move: true, remove: true },
				} ),
				insertIndex,
				undefined,
				false
			);
		},
		[
			coverIndex,
			hasCoverBlock,
			iconBlockId,
			insertBlocks,
			removeIconBlock,
		]
	);

	const removeIcon = useCallback( async () => {
		setIsRemoving( true );
		try {
			removeIconBlock();
			editEntityRecord( 'postType', postType, postId, {
				meta: { cortext_document_icon: '' },
			} );
			await saveEditedEntityRecord( 'postType', postType, postId );
		} finally {
			setIsRemoving( false );
		}
	}, [
		editEntityRecord,
		postId,
		postType,
		removeIconBlock,
		saveEditedEntityRecord,
	] );

	return (
		<InspectorToolGroup label={ __( 'Icon', 'cortext' ) }>
			<div className="cortext-document-inspector__control-row">
				{ iconMeta ? (
					<span
						className="cortext-document-inspector__icon-preview"
						aria-hidden="true"
					>
						<DocumentIcon icon={ iconMeta } size={ 24 } />
					</span>
				) : null }
				<DocumentIdentityControls
					postId={ postId }
					postType={ postType }
					currentIcon={ iconMeta }
					onAfterSave={ syncIconBlock }
					renderToggle={ ( { onToggle } ) => (
						<Button
							variant="secondary"
							onClick={ onToggle }
							__next40pxDefaultSize
						>
							{ iconMeta
								? __( 'Change', 'cortext' )
								: __( 'Add', 'cortext' ) }
						</Button>
					) }
				/>
				{ iconMeta ? (
					<Button
						variant="secondary"
						isDestructive
						onClick={ removeIcon }
						isBusy={ isRemoving }
						disabled={ isRemoving }
						__next40pxDefaultSize
					>
						{ __( 'Remove', 'cortext' ) }
					</Button>
				) : null }
			</div>
		</InspectorToolGroup>
	);
}

function PageFeaturedImageInspectorControls( { postId, postType } ) {
	const [ featuredId, setFeaturedId ] = useEntityProp(
		'postType',
		postType,
		'featured_media',
		postId
	);
	const { record: media, hasResolved: hasResolvedMedia } = useEntityRecord(
		'root',
		'media',
		featuredId || 0,
		{ enabled: Boolean( featuredId ) }
	);
	// The request starts a moment after picking an image, so that counts as
	// loading too.
	const isLoadingMedia = featuredId > 0 && ! hasResolvedMedia;
	const coverBlockId = useSelect(
		( select ) =>
			select( blockEditorStore )
				.getBlocks()
				.find( ( block ) => block?.name === 'cortext/document-cover' )
				?.clientId ?? null,
		[]
	);
	const { insertBlocks, removeBlock, updateBlockAttributes } =
		useDispatch( blockEditorStore );
	const { saveEditedEntityRecord } = useDispatch( coreStore );
	const [ isSaving, setIsSaving ] = useState( false );

	const ensureCoverBlock = useCallback( () => {
		if ( coverBlockId ) {
			return;
		}
		insertBlocks(
			createBlock( 'cortext/document-cover', {
				align: 'full',
				lock: { move: true, remove: true },
			} ),
			0,
			undefined,
			false
		);
	}, [ coverBlockId, insertBlocks ] );

	const removeCoverBlock = useCallback( () => {
		if ( ! coverBlockId ) {
			return;
		}
		updateBlockAttributes( coverBlockId, { lock: {} } );
		removeBlock( coverBlockId, false );
	}, [ coverBlockId, removeBlock, updateBlockAttributes ] );

	const setFeaturedImage = useCallback(
		async ( picked ) => {
			setIsSaving( true );
			try {
				ensureCoverBlock();
				setFeaturedId( picked.id );
				await saveEditedEntityRecord( 'postType', postType, postId );
			} finally {
				setIsSaving( false );
			}
		},
		[
			ensureCoverBlock,
			postId,
			postType,
			saveEditedEntityRecord,
			setFeaturedId,
		]
	);

	const removeFeaturedImage = useCallback( async () => {
		setIsSaving( true );
		try {
			removeCoverBlock();
			setFeaturedId( 0 );
			await saveEditedEntityRecord( 'postType', postType, postId );
		} finally {
			setIsSaving( false );
		}
	}, [
		postId,
		postType,
		removeCoverBlock,
		saveEditedEntityRecord,
		setFeaturedId,
	] );

	const src =
		media?.media_details?.sizes?.thumbnail?.source_url ??
		media?.media_details?.sizes?.medium?.source_url ??
		media?.source_url ??
		null;
	const showMediaSkeleton = useDelayedFlag(
		isLoadingMedia && ! src,
		120,
		SKELETON_MIN_VISIBLE_MS
	);
	let featuredImagePreview = (
		<span>{ __( 'Cover is unavailable.', 'cortext' ) }</span>
	);
	if ( isLoadingMedia && ! src ) {
		featuredImagePreview = showMediaSkeleton ? (
			<SkeletonBlock className="cortext-document-inspector__featured-image-skeleton" />
		) : null;
	} else if ( src ) {
		featuredImagePreview = (
			<img
				src={ src }
				alt={ media?.alt_text ?? '' }
				loading="lazy"
				decoding="async"
			/>
		);
	}

	return (
		<InspectorToolGroup label={ __( 'Cover', 'cortext' ) }>
			{ featuredId > 0 ? (
				<div className="cortext-document-inspector__featured-image-preview">
					{ featuredImagePreview }
				</div>
			) : null }
			<div className="cortext-document-inspector__control-row">
				<MediaUploadCheck>
					<MediaPicker
						allowedTypes={ [ 'image' ] }
						postId={ postId }
						value={ featuredId }
						onSelect={ setFeaturedImage }
						render={ ( { open } ) => (
							<Button
								variant="secondary"
								onClick={ open }
								isBusy={ isSaving }
								disabled={ isSaving }
								__next40pxDefaultSize
							>
								{ featuredId > 0
									? __( 'Change', 'cortext' )
									: __( 'Add', 'cortext' ) }
							</Button>
						) }
					/>
				</MediaUploadCheck>
				{ featuredId > 0 ? (
					<Button
						variant="secondary"
						isDestructive
						onClick={ removeFeaturedImage }
						isBusy={ isSaving }
						disabled={ isSaving }
						__next40pxDefaultSize
					>
						{ __( 'Remove', 'cortext' ) }
					</Button>
				) : null }
			</div>
		</InspectorToolGroup>
	);
}

// A name kept in the collection's meta. The edit lands on the collection's
// record and the editor's autosave writes it. The server trims what it saves,
// so while the field has focus it shows what was typed: an autosave during a
// pause after a space would otherwise drop the space before the next word.
function CollectionNameControl( {
	postId,
	postType,
	metaKey,
	label,
	placeholder,
	help,
} ) {
	const [ meta ] = useEntityProp( 'postType', postType, 'meta', postId );
	const { editEntityRecord } = useDispatch( coreStore );
	const [ typed, setTyped ] = useState( null );

	return (
		<InspectorToolGroup label={ label }>
			<TextControl
				label={ label }
				hideLabelFromVision
				value={ typed ?? meta?.[ metaKey ] ?? '' }
				placeholder={ placeholder }
				help={ help }
				onChange={ ( value ) => {
					setTyped( value );
					editEntityRecord( 'postType', postType, postId, {
						meta: { [ metaKey ]: value },
					} );
				} }
				onBlur={ () => setTyped( null ) }
				__next40pxDefaultSize
				__nextHasNoMarginBottom
			/>
		</InspectorToolGroup>
	);
}

// What one document of the collection is called, such as "Author" for
// "Authors". Trait headers and "Add trait" show it in place of the
// collection's title and keep the title while it is empty, so the title is the
// placeholder.
export function CollectionSingularNameControl( { postId, postType } ) {
	const [ title ] = useEntityProp( 'postType', postType, 'title', postId );
	return (
		<CollectionNameControl
			postId={ postId }
			postType={ postType }
			metaKey="cortext_singular_name"
			label={ __( 'Singular name', 'cortext' ) }
			placeholder={ title }
			help={ __(
				'The name of this collection’s trait, like “Author” for “Authors”.',
				'cortext'
			) }
		/>
	);
}

// What the collection calls its documents' title, such as "Recipe".
export function CollectionTitleNameControl( { postId, postType } ) {
	return (
		<CollectionNameControl
			postId={ postId }
			postType={ postType }
			metaKey="cortext_title_name"
			label={ __( 'Title name', 'cortext' ) }
			placeholder={ titlePropertyLabel() }
			help={ __(
				'What this collection calls the title of its documents, like “Recipe”.',
				'cortext'
			) }
		/>
	);
}

function PageIdentityInspectorPanel( { postId, postType, title, children } ) {
	return (
		<PanelBody title={ title } initialOpen>
			<div className="cortext-document-inspector__tools">
				<DocumentIconInspectorControls
					postId={ postId }
					postType={ postType }
				/>
				<PageFeaturedImageInspectorControls
					postId={ postId }
					postType={ postType }
				/>
				{ children }
			</div>
		</PanelBody>
	);
}

export function PageActionsPanel( { postId } ) {
	const { invalidateResolution, receiveEntityRecords } =
		useDispatch( coreStore );
	const { createErrorNotice, createSuccessNotice } =
		useDispatch( 'core/notices' );
	const { home, setHome, isUpdating: isHomeUpdating } = useWorkspaceHome();
	const { flushActiveEditor, lockEditors, waitForOpenDocuments } =
		useActiveEditor();
	const {
		favorites,
		setFavorites,
		toggleFavorite,
		isResolving: isResolvingFavorites,
		isUpdating: isFavoriteUpdating,
	} = useFavorites();
	const [ isTrashing, setIsTrashing ] = useState( false );
	const [ isArchiving, setIsArchiving ] = useState( false );
	const [ isFreezing, setIsFreezing ] = useState( false );
	const [ error, setError ] = useState( null );
	const isFrozen = useIsDocumentFrozen( postId );
	const isHome = home?.id === postId;
	const isFavorite = favorites.some( ( favorite ) => favorite.id === postId );

	const togglePageFavorite = useCallback( async () => {
		setError( null );
		try {
			await toggleFavorite( postId );
		} catch ( err ) {
			setError(
				err?.message ?? __( "Couldn't update favorites.", 'cortext' )
			);
		}
	}, [ postId, toggleFavorite ] );

	const setAsHome = useCallback( async () => {
		if ( isHome ) {
			return;
		}
		setError( null );
		try {
			await setHomeDocument(
				{ id: postId },
				{ setHome, createErrorNotice }
			);
		} catch {}
	}, [ createErrorNotice, isHome, postId, setHome ] );

	const lifecycleCtx = useMemo(
		() => ( {
			createErrorNotice,
			createSuccessNotice,
			flushActiveEditor,
			lockEditors,
			waitForOpenDocuments,
			invalidateResolution,
			receiveEntityRecords,
			setFavorites,
			onFavoritesError: setError,
		} ),
		[
			createErrorNotice,
			createSuccessNotice,
			flushActiveEditor,
			invalidateResolution,
			lockEditors,
			receiveEntityRecords,
			setFavorites,
			waitForOpenDocuments,
		]
	);

	// The lifecycle actions report their own failures in a snackbar.
	const trashPage = useCallback( async () => {
		setError( null );
		setIsTrashing( true );
		try {
			await trashDocument( { id: postId }, lifecycleCtx );
		} catch {
		} finally {
			setIsTrashing( false );
		}
	}, [ lifecycleCtx, postId ] );

	const archivePage = useCallback( async () => {
		setError( null );
		setIsArchiving( true );
		try {
			await archiveDocument( { id: postId }, lifecycleCtx );
		} catch {
		} finally {
			setIsArchiving( false );
		}
	}, [ lifecycleCtx, postId ] );

	const toggleFreeze = useCallback( async () => {
		setError( null );
		setIsFreezing( true );
		try {
			await ( isFrozen ? unfreezeDocument : freezeDocument )(
				{ id: postId },
				lifecycleCtx
			);
		} catch {
		} finally {
			setIsFreezing( false );
		}
	}, [ isFrozen, lifecycleCtx, postId ] );

	return (
		<PanelBody title={ __( 'Actions', 'cortext' ) }>
			{ error ? (
				<Notice status="error" onRemove={ () => setError( null ) }>
					{ error }
				</Notice>
			) : null }
			<div className="cortext-document-inspector__actions">
				<Button
					className="cortext-document-inspector__action-button"
					variant="secondary"
					icon={ isFavorite ? starFilled : starEmpty }
					label={
						isFavorite
							? __( 'Remove from favorites', 'cortext' )
							: __( 'Add to favorites', 'cortext' )
					}
					onClick={ togglePageFavorite }
					isPressed={ isFavorite }
					isBusy={ isFavoriteUpdating }
					disabled={
						isFavoriteUpdating || isResolvingFavorites || ! postId
					}
					size="compact"
				/>
				<Button
					className="cortext-document-inspector__action-button"
					variant="secondary"
					icon={ homeIcon }
					label={
						isHome
							? __( 'This is your home document', 'cortext' )
							: __( 'Set as home', 'cortext' )
					}
					onClick={ setAsHome }
					isPressed={ isHome }
					isBusy={ isHomeUpdating }
					disabled={ isHome || isHomeUpdating || ! postId }
					// Home can't be turned off, but it stays focusable so its
					// label can be read.
					accessibleWhenDisabled={ isHome }
					size="compact"
				/>
				<Button
					className="cortext-document-inspector__action-button"
					variant="secondary"
					icon={ isFrozen ? unlockIcon : lockIcon }
					label={
						isFrozen
							? __( 'Unlock', 'cortext' )
							: __( 'Lock', 'cortext' )
					}
					onClick={ toggleFreeze }
					isPressed={ isFrozen }
					isBusy={ isFreezing }
					disabled={ isFreezing || ! postId }
					size="compact"
				/>
				<Button
					className="cortext-document-inspector__action-button"
					variant="secondary"
					icon={ peopleIcon }
					label={ __( 'Who can see this document?', 'cortext' ) }
					onClick={ () => openDocumentVisibility( postId ) }
					disabled={ ! postId }
					size="compact"
				/>
				<Button
					className="cortext-document-inspector__action-button"
					variant="secondary"
					icon={ archiveIcon }
					label={ __( 'Archive', 'cortext' ) }
					onClick={ archivePage }
					isBusy={ isArchiving }
					disabled={ isArchiving || isTrashing || ! postId }
					size="compact"
				/>
				<Button
					className="cortext-document-inspector__action-button"
					variant="secondary"
					icon={ trash }
					label={ __( 'Move to Trash', 'cortext' ) }
					isDestructive
					onClick={ trashPage }
					isBusy={ isTrashing }
					disabled={ isTrashing || isArchiving || ! postId }
					size="compact"
				/>
			</div>
		</PanelBody>
	);
}

// The longest the panels under a collection's own wait for those to land.
const OWNER_PANELS_WAIT_MS = 2000;

// One inspector for every document. Each section shows when it applies:
// Identity for all (plus the singular name on a collection), Traits and the
// property controls for anything that isn't a collection, Kind of and the
// data view panels for collections. Actions stay usable on a locked document
// so it can be unlocked, archived or trashed; the rest is read-only with it.
// Identity only edits the document, so a read-only one leaves it out.
export function DocumentInspectorContent( {
	postId,
	postType,
	isCollection,
	isLocked,
	areActionsLocked,
	isReadOnlyDocument,
	isDimmed,
} ) {
	const editedInfo = useDocumentEditedInfo( postId );
	// The data view in the canvas brings a collection's own panels a moment
	// after this mounts; the panels under them wait, so they don't get
	// pushed down.
	const hasOwnerPanels = useHasCanvasOwnerInspector();
	const isAwaitingOwnerPanels = useHoldUntil(
		! isCollection || hasOwnerPanels,
		OWNER_PANELS_WAIT_MS
	);
	return (
		<div className="cortext-document-inspector">
			{ editedInfo ? (
				<div className="cortext-document-inspector__dates">
					<DocumentEditedDetails info={ editedInfo } />
				</div>
			) : null }
			{ ! isReadOnlyDocument && (
				<InspectorFrame isLocked={ isLocked } isDimmed={ isDimmed }>
					<PageIdentityInspectorPanel
						postId={ postId }
						postType={ postType }
						title={ __( 'Identity', 'cortext' ) }
					>
						{ isCollection && (
							<>
								<CollectionSingularNameControl
									postId={ postId }
									postType={ postType }
								/>
								<CollectionTitleNameControl
									postId={ postId }
									postType={ postType }
								/>
								<CollectionColorControl
									postId={ postId }
									postType={ postType }
								/>
							</>
						) }
					</PageIdentityInspectorPanel>
				</InspectorFrame>
			) }
			{ ! isCollection && (
				<InspectorFrame isLocked={ isLocked } isDimmed={ isDimmed }>
					<TraitsInspectorPanel
						postId={ postId }
						postType={ postType }
					/>
					<DocumentPropertiesActions />
				</InspectorFrame>
			) }
			{ isCollection && (
				<InspectorFrame isLocked={ isLocked } isDimmed={ isDimmed }>
					<KindOfPanel collectionId={ postId } />
					<SubItemsPanel collectionId={ postId } />
					<CanvasOwnerInspector.Slot />
				</InspectorFrame>
			) }
			<div
				className={
					'cortext-document-inspector__after-owner' +
					( isAwaitingOwnerPanels ? ' is-awaiting' : '' )
				}
			>
				<InspectorFrame
					isLocked={ areActionsLocked }
					isDimmed={ isDimmed }
				>
					<PageActionsPanel postId={ postId } />
				</InspectorFrame>
				<InspectorFrame isLocked={ isLocked } isDimmed={ isDimmed }>
					<BacklinksPanel documentId={ postId } />
				</InspectorFrame>
				<GraphPanel documentId={ postId } />
			</div>
		</div>
	);
}

// Always mounted, so locking for an archive or trash keeps the panels and
// their state, such as the message when the request is canceled.
// `display: contents` leaves the layout to the panels. Lasting read-only
// states (archived, trashed, locked, someone else editing) also dim the
// panels; the brief lock during an archive or trash request does not, so
// it doesn't flash.
const INSPECTOR_FRAME_STYLE = { display: 'contents' };

export function InspectorFrame( { children, isLocked, isDimmed = false } ) {
	return (
		<Disabled
			isDisabled={ isLocked }
			className={
				isLocked && isDimmed
					? 'cortext-inspector-frame is-locked'
					: 'cortext-inspector-frame'
			}
			style={ INSPECTOR_FRAME_STYLE }
		>
			{ children }
		</Disabled>
	);
}

export default function DocumentInspectorSidebar( {
	isLocked = false,
	areActionsLocked = isLocked,
	postId,
	postType,
	versionList,
} ) {
	const { record: currentRecord } = useEntityRecord(
		'postType',
		postType,
		postId || 0,
		{ enabled: Boolean( postId ) }
	);
	const isCollection = definesTrait( currentRecord );
	const { isRevisionsMode, currentRevisionId, selectRevision } =
		useRevisionControls( { postId, postType } );
	const isTemplate = postType === TEMPLATE_POST_TYPE;
	// Templates have no history.
	const hasHistory = ! isTemplate;
	const documentTabLabel = isTemplate
		? __( 'Template', 'cortext' )
		: __( 'Document', 'cortext' );
	const readOnlyState = useSelect( selectCurrentPostReadOnlyState, [] );
	const isStoreLocked = useSelect(
		( select ) => select( editorStore ).isPostLocked?.() ?? false,
		[]
	);
	const isReadOnly = readOnlyState !== null || isLocked || isStoreLocked;
	const isLastingReadOnly = readOnlyState !== null || isStoreLocked;
	const isActionsReadOnly =
		( readOnlyState !== null && readOnlyState !== READ_ONLY_FROZEN ) ||
		areActionsLocked ||
		isStoreLocked;
	const lockProps = {
		isLocked: isReadOnly,
		areActionsLocked: isActionsReadOnly,
		isReadOnlyDocument: readOnlyState !== null,
		isDimmed: isLastingReadOnly,
	};
	const activeArea = useSelect(
		( select ) => getActiveInspectorArea( select ),
		[]
	);
	// Hide Block tabs that would be empty or redundant: no selection,
	// document-properties, or the canvas owner whose panels already live in the
	// document tab.
	const isCanvasOwnerSelected = useIsCanvasOwnerSelected( postType, postId );
	const showBlockTab = useSelect(
		( select ) => {
			if ( isRevisionsMode ) {
				return false;
			}
			const store = select( blockEditorStore );
			const clientId = store.getSelectedBlockClientId();
			if ( ! clientId ) {
				return false;
			}
			if ( isCanvasOwnerSelected ) {
				return false;
			}
			return (
				store.getBlockName( clientId ) !== 'cortext/document-properties'
			);
		},
		[ isCanvasOwnerSelected, isRevisionsMode ]
	);
	let selectedTabId = DOCUMENT_INSPECTOR;
	if ( hasHistory && activeArea === REVISION_HISTORY_PANEL ) {
		selectedTabId = REVISION_HISTORY_PANEL;
	} else if (
		isInspectorArea( activeArea ) &&
		( showBlockTab || activeArea !== BLOCK_INSPECTOR )
	) {
		selectedTabId = activeArea;
	}
	const scope = useInspectorScope();
	const { enableComplementaryArea } = useDispatch( interfaceStore );
	useEffect( () => {
		if ( ! showBlockTab && activeArea === BLOCK_INSPECTOR ) {
			enableComplementaryArea( scope, DOCUMENT_INSPECTOR );
		}
	}, [ activeArea, enableComplementaryArea, scope, showBlockTab ] );
	// An open revision is read in History, where each version lists what it
	// changed, so the document panels make way for it.
	const isDocumentAreaHidden =
		isRevisionsMode && hasHistory && activeArea === DOCUMENT_INSPECTOR;
	useEffect( () => {
		if ( isDocumentAreaHidden ) {
			enableComplementaryArea( scope, REVISION_HISTORY_PANEL );
		}
	}, [ enableComplementaryArea, isDocumentAreaHidden, scope ] );
	const selectTab = useCallback(
		( nextTabId ) => {
			if (
				isInspectorArea( nextTabId ) ||
				nextTabId === REVISION_HISTORY_PANEL
			) {
				enableComplementaryArea( scope, nextTabId );
			}
		},
		[ enableComplementaryArea, scope ]
	);

	const isPhone = usePhoneScreen();

	// History is a sidebar of its own, with just its list.
	const historyTabs = [
		{ id: REVISION_HISTORY_PANEL, label: __( 'History', 'cortext' ) },
	];
	const tabs = showBlockTab
		? [
				{ id: DOCUMENT_INSPECTOR, label: documentTabLabel },
				{ id: BLOCK_INSPECTOR, label: __( 'Block', 'cortext' ) },
		  ]
		: [ { id: DOCUMENT_INSPECTOR, label: documentTabLabel } ];

	return (
		<Tabs
			selectedTabId={ selectedTabId }
			onSelect={ selectTab }
			selectOnMove={ false }
		>
			<InspectorComplementaryArea
				identifier={ DOCUMENT_INSPECTOR }
				title={ documentTabLabel }
				isActiveByDefault={ ! isPhoneScreen() }
				tabs={ tabs }
			>
				{ isTemplate ? (
					<div className="cortext-document-inspector">
						<TemplateInspectorPanel
							// One template's busy state or error never carries
							// over to the next one opened in this editor.
							key={ postId }
							templateId={ postId }
							isLocked={ isReadOnly }
						/>
					</div>
				) : (
					<DocumentInspectorContent
						postId={ postId }
						postType={ postType }
						isCollection={ isCollection }
						{ ...lockProps }
					/>
				) }
			</InspectorComplementaryArea>
			{ hasHistory && (
				<InspectorComplementaryArea
					identifier={ REVISION_HISTORY_PANEL }
					title={ __( 'History', 'cortext' ) }
					closeLabel={ __( 'Close history', 'cortext' ) }
					tabs={ historyTabs }
					className="cortext-revision-history"
				>
					{ isPhone && (
						<RevisionHistoryHandle onClose={ versionList.fold } />
					) }
					<RevisionHistoryList
						currentRevisionId={ currentRevisionId }
						postId={ postId }
						postType={ postType }
						selectRevision={ selectRevision }
						opensLatest={ isPhone }
						isFolded={ versionList.isFolded }
						onDoubleTap={ isPhone ? versionList.fold : undefined }
						onNoVersion={ versionList.leave }
					/>
				</InspectorComplementaryArea>
			) }
			{ showBlockTab && (
				<InspectorComplementaryArea
					identifier={ BLOCK_INSPECTOR }
					title={ __( 'Block', 'cortext' ) }
					tabs={ tabs }
				>
					<InspectorFrame
						isLocked={ isReadOnly }
						isDimmed={ isLastingReadOnly }
					>
						<BlockInspector />
					</InspectorFrame>
				</InspectorComplementaryArea>
			) }
		</Tabs>
	);
}
