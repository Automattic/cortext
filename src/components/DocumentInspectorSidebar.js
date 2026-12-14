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
	useRef,
	useState,
} from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import {
	box as archiveIcon,
	home as homeIcon,
	lock as lockIcon,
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
	useIsCanvasOwnerSelected,
} from './CanvasOwnerInspector';
import './DocumentInspectorSidebar.scss';

import DocumentPropertiesActions from './DocumentPropertiesActions';
import BacklinksPanel from './BacklinksPanel';
import TraitsInspectorPanel from './TraitsInspectorPanel';
import MediaPicker from './MediaPicker';
import DocumentIcon from './DocumentIcon';
import DocumentIdentityControls from './DocumentIdentityControls';
import KindOfPanel from './KindOfPanel';
import TemplateInspectorPanel from './TemplateInspectorPanel';
import { TEMPLATE_POST_TYPE } from '../templates/actions';
import { SkeletonBlock } from './Skeleton';
import RevisionPropertiesDiff from './RevisionPropertiesDiff';
import RevisionRestoreChanges, {
	useRestoreChanges,
} from './RevisionRestoreChanges';
import { RevisionHistoryList } from './RevisionHistoryPanel';
import {
	BLOCK_INSPECTOR,
	DOCUMENT_INSPECTOR,
	INSPECTOR_SCOPE,
	REVISION_HISTORY_PANEL,
	isInspectorArea,
} from './editorPanelConstants';
import useDelayedFlag, {
	SKELETON_MIN_VISIBLE_MS,
} from '../hooks/useDelayedFlag';
import { definesTrait } from '../documents/capabilities';
import { READ_ONLY_FROZEN } from '../documents/readOnly';
import {
	selectCurrentPostReadOnlyState,
	useIsDocumentFrozen,
} from '../documents/readOnlyStore';
import { unlock } from '../lock-unlock';
import { useFavorites } from '../hooks/useFavorites';
import { useWorkspaceHome } from '../hooks/useWorkspaceHome';
import {
	revisionFeaturedMedia,
	revisionFeaturedMediaChanged,
	revisionIconChanged,
	revisionMetaValue,
	useRevisionControls,
	useRevisionedDocumentIdentity,
} from '../hooks/useRevisions';
import {
	archiveDocument,
	freezeDocument,
	setHomeDocument,
	trashDocument,
	unfreezeDocument,
} from '../documents/actions';
import { useActiveEditor } from './ActiveEditorContext';

const { Tabs } = unlock( componentsPrivateApis );

export {
	BLOCK_INSPECTOR,
	DOCUMENT_INSPECTOR,
	INSPECTOR_SCOPE,
	isInspectorArea,
} from './editorPanelConstants';

export function getActiveInspectorArea( select ) {
	try {
		return select( interfaceStore ).getActiveComplementaryArea(
			INSPECTOR_SCOPE
		);
	} catch {
		return null;
	}
}

export function InspectorSidebarSlot( props ) {
	return <ComplementaryArea.Slot scope={ INSPECTOR_SCOPE } { ...props } />;
}

function useRestoreDefaultInspectorAfterSmallMount( {
	activeArea,
	identifier,
	isActiveByDefault,
	isSmall,
} ) {
	const shouldOpenWhenNotSmall = useRef( false );
	const { enableComplementaryArea } = useDispatch( interfaceStore );

	useEffect( () => {
		if ( isSmall && activeArea === undefined && isActiveByDefault ) {
			shouldOpenWhenNotSmall.current = true;
			return;
		}

		if (
			shouldOpenWhenNotSmall.current &&
			! isSmall &&
			( activeArea === undefined || activeArea === null )
		) {
			shouldOpenWhenNotSmall.current = false;
			enableComplementaryArea( INSPECTOR_SCOPE, identifier );
		} else if ( shouldOpenWhenNotSmall.current && activeArea ) {
			shouldOpenWhenNotSmall.current = false;
		}
	}, [
		activeArea,
		enableComplementaryArea,
		identifier,
		isActiveByDefault,
		isSmall,
	] );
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

export function InspectorComplementaryArea( {
	children,
	className,
	identifier,
	isActiveByDefault,
	tabs,
	title,
} ) {
	const tabsContextValue = useContext( Tabs.Context );
	const { activeArea, isSmall } = useSelect(
		( select ) => ( {
			activeArea: getActiveInspectorArea( select ),
			isSmall: select( 'core/viewport' ).isViewportMatch( '< medium' ),
		} ),
		[]
	);
	useRestoreDefaultInspectorAfterSmallMount( {
		activeArea,
		identifier,
		isActiveByDefault,
		isSmall,
	} );

	return (
		<ComplementaryArea
			scope={ INSPECTOR_SCOPE }
			identifier={ identifier }
			title={ title }
			closeLabel={ __( 'Close document details', 'cortext' ) }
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

function NoneLabel() {
	return (
		<span className="cortext-document-inspector__none">
			{ __( 'None', 'cortext' ) }
		</span>
	);
}

function InspectorToolGroup( { label, isChanged = false, children } ) {
	return (
		<div
			className={
				'cortext-document-inspector__tool' +
				( isChanged ? ' is-revision-modified' : '' )
			}
		>
			<div className="cortext-document-inspector__tool-label">
				{ label }
			</div>
			{ children }
		</div>
	);
}

// A previewed revision's identity next to what it was in the revision before:
// the earlier one faded, then the one this revision set.
function RevisionIdentityChange( { before, after, isWide = false } ) {
	return (
		<div
			className={
				'cortext-document-inspector__revision-change' +
				( isWide ? ' is-wide' : '' )
			}
		>
			<del className="cortext-document-inspector__revision-previous">
				{ before }
			</del>
			<span
				className="cortext-document-inspector__revision-arrow"
				aria-hidden="true"
			>
				→
			</span>
			{ after }
		</div>
	);
}

function DocumentIconInspectorControls( { postId, postType, isPreview } ) {
	const [ meta ] = useEntityProp( 'postType', postType, 'meta', postId );
	const { iconMeta, currentRevision, previousRevision } =
		useRevisionedDocumentIdentity( {
			postId,
			postType,
			meta,
		} );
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

	const renderIcon = ( icon ) =>
		icon ? (
			<span
				className="cortext-document-inspector__icon-preview"
				aria-hidden="true"
			>
				<DocumentIcon icon={ icon } size={ 24 } />
			</span>
		) : null;
	const iconPreview = renderIcon( iconMeta );
	// A previewed revision shows the icon it had, with nothing to edit, and
	// the one before it when the icon changed.
	if ( isPreview ) {
		const isChanged = revisionIconChanged(
			currentRevision,
			previousRevision
		);
		return (
			<InspectorToolGroup
				label={ __( 'Icon', 'cortext' ) }
				isChanged={ isChanged }
			>
				{ isChanged ? (
					<RevisionIdentityChange
						before={
							renderIcon(
								revisionMetaValue(
									previousRevision,
									'cortext_document_icon',
									''
								)
							) ?? <NoneLabel />
						}
						after={ iconPreview ?? <NoneLabel /> }
					/>
				) : (
					iconPreview ?? <NoneLabel />
				) }
			</InspectorToolGroup>
		);
	}

	return (
		<InspectorToolGroup label={ __( 'Icon', 'cortext' ) }>
			<div className="cortext-document-inspector__control-row">
				{ iconPreview }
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
						variant="tertiary"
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

function CoverPreview( { mediaId } ) {
	const { record: media, isResolving: isResolvingMedia } = useEntityRecord(
		'root',
		'media',
		mediaId
	);
	const src =
		media?.media_details?.sizes?.thumbnail?.source_url ??
		media?.media_details?.sizes?.medium?.source_url ??
		media?.source_url ??
		null;
	const showMediaSkeleton = useDelayedFlag(
		isResolvingMedia && ! src,
		120,
		SKELETON_MIN_VISIBLE_MS
	);
	let featuredImagePreview = (
		<span>{ __( 'Cover is unavailable.', 'cortext' ) }</span>
	);
	if ( isResolvingMedia && ! src ) {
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
		<div className="cortext-document-inspector__featured-image-preview">
			{ featuredImagePreview }
		</div>
	);
}

function PageFeaturedImageInspectorControls( { postId, postType, isPreview } ) {
	const [ featuredId, setFeaturedId ] = useEntityProp(
		'postType',
		postType,
		'featured_media',
		postId
	);
	const {
		featuredId: displayFeaturedId,
		currentRevision,
		previousRevision,
	} = useRevisionedDocumentIdentity( {
		postId,
		postType,
		featuredId,
	} );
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

	const coverPreview =
		displayFeaturedId > 0 ? (
			<CoverPreview mediaId={ displayFeaturedId } />
		) : null;
	// A previewed revision shows the cover it had, with nothing to edit, and
	// the one before it when the cover changed.
	if ( isPreview ) {
		const isChanged = revisionFeaturedMediaChanged(
			currentRevision,
			previousRevision
		);
		const previousId = revisionFeaturedMedia( previousRevision, 0 );
		return (
			<InspectorToolGroup
				label={ __( 'Cover', 'cortext' ) }
				isChanged={ isChanged }
			>
				{ isChanged ? (
					<RevisionIdentityChange
						isWide
						before={
							previousId > 0 ? (
								<CoverPreview mediaId={ previousId } />
							) : (
								<NoneLabel />
							)
						}
						after={ coverPreview ?? <NoneLabel /> }
					/>
				) : (
					coverPreview ?? <NoneLabel />
				) }
			</InspectorToolGroup>
		);
	}

	return (
		<InspectorToolGroup label={ __( 'Cover', 'cortext' ) }>
			{ coverPreview }
			<div className="cortext-document-inspector__control-row">
				<MediaUploadCheck>
					<MediaPicker
						allowedTypes={ [ 'image' ] }
						postId={ postId }
						value={ displayFeaturedId }
						onSelect={ setFeaturedImage }
						render={ ( { open } ) => (
							<Button
								variant="secondary"
								onClick={ open }
								isBusy={ isSaving }
								disabled={ isSaving }
								__next40pxDefaultSize
							>
								{ displayFeaturedId > 0
									? __( 'Change', 'cortext' )
									: __( 'Add', 'cortext' ) }
							</Button>
						) }
					/>
				</MediaUploadCheck>
				{ displayFeaturedId > 0 ? (
					<Button
						variant="tertiary"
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

// What one document of the collection is called, such as "Author" for
// "Authors". Trait headers and "Add trait" show it in place of the
// collection's title and keep the title while it is empty, so the title is the
// placeholder. The edit lands on the collection's record and the editor's
// autosave writes it. The server trims what it saves, so while the field has
// focus it shows what was typed: an autosave during a pause after a space
// would otherwise drop the space before the next word.
export function CollectionSingularNameControl( { postId, postType } ) {
	const [ meta ] = useEntityProp( 'postType', postType, 'meta', postId );
	const [ title ] = useEntityProp( 'postType', postType, 'title', postId );
	const { editEntityRecord } = useDispatch( coreStore );
	const [ typed, setTyped ] = useState( null );
	const label = __( 'Singular name', 'cortext' );

	return (
		<InspectorToolGroup label={ label }>
			<TextControl
				label={ label }
				hideLabelFromVision
				value={ typed ?? meta?.cortext_singular_name ?? '' }
				placeholder={ title }
				help={ __(
					'The name of this collection’s trait, like “Author” for “Authors”.',
					'cortext'
				) }
				onChange={ ( value ) => {
					setTyped( value );
					editEntityRecord( 'postType', postType, postId, {
						meta: { cortext_singular_name: value },
					} );
				} }
				onBlur={ () => setTyped( null ) }
				__next40pxDefaultSize
				__nextHasNoMarginBottom
			/>
		</InspectorToolGroup>
	);
}

function PageIdentityInspectorPanel( {
	postId,
	postType,
	title,
	isPreview = false,
	children,
} ) {
	return (
		<PanelBody title={ title } initialOpen>
			<div className="cortext-document-inspector__tools">
				<DocumentIconInspectorControls
					postId={ postId }
					postType={ postType }
					isPreview={ isPreview }
				/>
				<PageFeaturedImageInspectorControls
					postId={ postId }
					postType={ postType }
					isPreview={ isPreview }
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
			await setFavorites( ( current ) => {
				const nextIsFavorite = current.some(
					( favorite ) => favorite.id === postId
				);
				return nextIsFavorite
					? current.filter( ( favorite ) => favorite.id !== postId )
					: [ ...current, { id: postId } ];
			} );
		} catch ( err ) {
			setError(
				err?.message ?? __( "Couldn't update favorites.", 'cortext' )
			);
		}
	}, [ postId, setFavorites ] );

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
							? __( 'Home', 'cortext' )
							: __( 'Set as home', 'cortext' )
					}
					onClick={ setAsHome }
					isPressed={ isHome }
					isBusy={ isHomeUpdating }
					disabled={ isHome || isHomeUpdating || ! postId }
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
	return (
		<div className="cortext-document-inspector">
			{ ! isReadOnlyDocument && (
				<InspectorFrame isLocked={ isLocked } isDimmed={ isDimmed }>
					<PageIdentityInspectorPanel
						postId={ postId }
						postType={ postType }
						title={ __( 'Identity', 'cortext' ) }
					>
						{ isCollection && (
							<CollectionSingularNameControl
								postId={ postId }
								postType={ postType }
							/>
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
					<CanvasOwnerInspector.Slot />
				</InspectorFrame>
			) }
			<InspectorFrame isLocked={ areActionsLocked } isDimmed={ isDimmed }>
				<PageActionsPanel postId={ postId } />
			</InspectorFrame>
			<InspectorFrame isLocked={ isLocked } isDimmed={ isDimmed }>
				<BacklinksPanel documentId={ postId } />
			</InspectorFrame>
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

// Revision inspector: the identity the revision carried, what a restore would
// overwrite on the row, then the properties that changed against the previous
// revision. Documents without property fields still get the identity panel,
// so the tab is never empty.
function RevisionInspectorContent( { postId, postType } ) {
	return (
		<div className="cortext-document-inspector">
			<PageIdentityInspectorPanel
				postId={ postId }
				postType={ postType }
				title={ __( 'Identity', 'cortext' ) }
				isPreview
			/>
			<RevisionRestoreChanges />
			<RevisionPropertiesDiff />
		</div>
	);
}

export default function DocumentInspectorSidebar( {
	isLocked = false,
	areActionsLocked = isLocked,
	postId,
	postType,
} ) {
	const { record: currentRecord } = useEntityRecord(
		'postType',
		postType,
		postId || 0
	);
	const isCollection = definesTrait( currentRecord );
	const {
		isAvailable: hasRevisionControls,
		isRevisionsMode,
		currentRevisionId,
		exitRevisions,
		selectRevision,
	} = useRevisionControls( { postId, postType } );
	const isTemplate = postType === TEMPLATE_POST_TYPE;
	// Templates have no history.
	const hasHistory = hasRevisionControls && ! isTemplate;
	const { changes: restoreChanges } = useRestoreChanges();
	let documentTabLabel = __( 'Document', 'cortext' );
	if ( isRevisionsMode ) {
		// The count says there is something to look at before restoring.
		documentTabLabel =
			restoreChanges.length > 0
				? sprintf(
						/* translators: %d: number of properties a restore would change. */
						__( 'Revision (%d)', 'cortext' ),
						restoreChanges.length
				  )
				: __( 'Revision', 'cortext' );
	} else if ( isTemplate ) {
		documentTabLabel = __( 'Template', 'cortext' );
	}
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
	let documentTabContent = (
		<DocumentInspectorContent
			postId={ postId }
			postType={ postType }
			isCollection={ isCollection }
			{ ...lockProps }
		/>
	);
	if ( isRevisionsMode ) {
		documentTabContent = (
			<InspectorFrame isLocked isDimmed={ isLastingReadOnly }>
				<RevisionInspectorContent
					postId={ postId }
					postType={ postType }
				/>
			</InspectorFrame>
		);
	} else if ( isTemplate ) {
		documentTabContent = (
			<TemplateInspectorPanel
				// One template's busy state or error never carries over to the
				// next one opened in this editor.
				key={ postId }
				templateId={ postId }
				isLocked={ isReadOnly }
			/>
		);
	}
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
	const { enableComplementaryArea } = useDispatch( interfaceStore );
	useEffect( () => {
		if ( ! showBlockTab && activeArea === BLOCK_INSPECTOR ) {
			enableComplementaryArea( INSPECTOR_SCOPE, DOCUMENT_INSPECTOR );
		}
	}, [ activeArea, enableComplementaryArea, showBlockTab ] );
	const selectTab = useCallback(
		( nextTabId ) => {
			if (
				isInspectorArea( nextTabId ) ||
				nextTabId === REVISION_HISTORY_PANEL
			) {
				enableComplementaryArea( INSPECTOR_SCOPE, nextTabId );
			}
		},
		[ enableComplementaryArea ]
	);

	// While a revision is open, the sidebar has two tabs: the versions, and
	// what the open one changes. Outside it, History is a sidebar of its own.
	const historyTab = {
		id: REVISION_HISTORY_PANEL,
		label: __( 'History', 'cortext' ),
	};
	const revisionTabs = [
		historyTab,
		{ id: DOCUMENT_INSPECTOR, label: documentTabLabel },
	];
	const historyTabs = isRevisionsMode ? revisionTabs : [ historyTab ];
	let tabs = showBlockTab
		? [
				{ id: DOCUMENT_INSPECTOR, label: documentTabLabel },
				{ id: BLOCK_INSPECTOR, label: __( 'Block', 'cortext' ) },
		  ]
		: [ { id: DOCUMENT_INSPECTOR, label: documentTabLabel } ];
	if ( isRevisionsMode && hasHistory ) {
		tabs = revisionTabs;
	}

	return (
		<Tabs
			selectedTabId={ selectedTabId }
			onSelect={ selectTab }
			selectOnMove={ false }
		>
			<InspectorComplementaryArea
				identifier={ DOCUMENT_INSPECTOR }
				title={ documentTabLabel }
				isActiveByDefault
				tabs={ tabs }
			>
				{ documentTabContent }
			</InspectorComplementaryArea>
			{ hasHistory && (
				<InspectorComplementaryArea
					identifier={ REVISION_HISTORY_PANEL }
					title={ __( 'History', 'cortext' ) }
					tabs={ historyTabs }
					className="cortext-revision-history"
				>
					<RevisionHistoryList
						currentRevisionId={ currentRevisionId }
						exitRevisions={ exitRevisions }
						postId={ postId }
						postType={ postType }
						selectRevision={ selectRevision }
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
