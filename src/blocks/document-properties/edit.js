import { __, _n, sprintf } from '@wordpress/i18n';
import {
	BlockControls,
	InspectorControls,
	store as blockEditorStore,
	useBlockProps,
} from '@wordpress/block-editor';
import {
	Button,
	Notice,
	ToolbarButton,
	ToolbarGroup,
} from '@wordpress/components';
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { store as coreStore } from '@wordpress/core-data';
import { useDispatch, useSelect } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import { pencil, seen, unseen } from '@wordpress/icons';

import DocumentPropertiesActions from '../../components/DocumentPropertiesActions';
import AdditionalCollectionProperties, {
	TraitPropertyGroup,
} from '../../components/AdditionalCollectionProperties';
import AddTraitControl from '../../components/AddTraitControl';
import { unlock } from '../../lock-unlock';
import { useDocumentPropertiesContext } from '../../components/DocumentPropertiesContext';
import { RevisionPropertiesProvider } from '../../components/RevisionPropertiesContext';
import { useRevisionedProperties } from '../../hooks/useRevisions';
import { hasTrait, isInTree } from '../../documents/capabilities';
import {
	selectCurrentPostOrigin,
	selectCurrentPostReadOnlyState,
} from '../../documents/readOnlyStore';
import {
	addTraitHelp,
	visibleTraits,
	withInheritedFrom,
} from '../../documents/traits';
import useDocumentTraits from '../../hooks/useDocumentTraits';
import useCollapsedTraitGroups from '../../hooks/useCollapsedTraitGroups';
import useTraitMemberships from '../../hooks/useTraitMemberships';
import { useTraitRemovalHandler } from '../../hooks/traitRemovalRequests';
import useDetailLayoutEditing from '../../hooks/useDetailLayoutEditing';

// While its traits refresh, the block offers no trait to add a property to.
const NO_TRAITS = [];

// Row documents show collection properties between the title and body. Canvas
// and RowEditor provide the source collection's fields and the fallback row
// record; a row's other collections resolve their own fields. Pages
// and rows without fields return null.
export default function Edit( { clientId, isSelected } ) {
	const ctx = useDocumentPropertiesContext();
	const {
		collectionId = null,
		rowId = null,
		fields = [],
		allFields,
		detailLayoutEntries,
		fallbackRecord,
		isResolving = false,
		isVisible: contextIsVisible = true,
		layoutEditRequest = 0,
		onLayoutEditingChange,
		onToggleVisible,
	} = ctx ?? {};
	const isVisible = contextIsVisible !== false;

	// All the collections this row belongs to. `collectionId` from
	// context is the source collection (the one the row was opened from); the
	// rest render as additional groups below it. A surface that knows them up
	// front, like the template editor, passes them as `traits` and they stay
	// fixed: nothing is fetched and none can be added or removed.
	const fixedTraits = ctx?.traits ?? null;
	const loadedTraits = useDocumentTraits( fixedTraits ? null : rowId );
	const {
		collections: memberships,
		isResolving: membershipsResolving,
		isInitialLoad: membershipsFirstLoad = false,
		isUnknown: membershipsUnknown = false,
		error: membershipsError = null,
		refresh: refreshTraits,
	} = fixedTraits
		? { ...loadedTraits, collections: fixedTraits, isResolving: false }
		: loadedTraits;
	const membershipsAreActionable =
		! membershipsResolving && ! membershipsUnknown;
	// A previewed revision shows the property values it stored.
	const revisionProperties = useRevisionedProperties( {
		postId: rowId,
		postType: 'crtxt_document',
	} );
	// Archived, trashed and locked rows are read-only, their traits included,
	// and so is a previewed revision.
	const isRowReadOnly = useSelect(
		( select ) =>
			selectCurrentPostReadOnlyState( select ) !== null ||
			Boolean( unlock( select( editorStore ) ).isRevisionsMode?.() ),
		[]
	);
	const record = useSelect(
		( select ) =>
			rowId && ! fixedTraits
				? select( coreStore ).getEntityRecord(
						'postType',
						'crtxt_document',
						rowId
				  )
				: null,
		[ rowId, fixedTraits ]
	);
	// A template isn't a document, so it is never in the tree.
	const isDocumentInTree =
		Boolean( rowId ) && ! fixedTraits && isInTree( record );
	// A page without traits shows nothing while its traits load, and keeps
	// listening for the first one it gets.
	const expectsTraits = Boolean( collectionId ) || hasTrait( record );
	const traitsFirstLoad = membershipsFirstLoad && expectsTraits;
	// Only the visible memberships render property groups. `memberships` keeps
	// the rest so a PUT does not drop them.
	const visibleMemberships = useMemo(
		() =>
			visibleTraits( withInheritedFrom( memberships ), isDocumentInTree ),
		[ memberships, isDocumentInTree ]
	);
	const currentMembershipIds = useMemo(
		() =>
			visibleMemberships
				.map( ( collection ) => Number( collection.id ) )
				.filter( ( id ) => id > 0 ),
		[ visibleMemberships ]
	);
	const canEditAnyCurrentLayout = useSelect(
		( select ) =>
			! fixedTraits &&
			membershipsAreActionable &&
			currentMembershipIds.some(
				( id ) =>
					select( coreStore ).canUser( 'update', {
						kind: 'postType',
						name: 'crtxt_document',
						id,
					} ) === true
			),
		[ currentMembershipIds, fixedTraits, membershipsAreActionable ]
	);
	// The trait a synced document got from its source goes first, also when it
	// was opened from another one.
	const [ leadingCollections, additionalCollections ] = useMemo( () => {
		const others = visibleMemberships.filter(
			( collection ) => collection.id !== collectionId
		);
		return [
			others.filter( ( collection ) => collection.source ),
			others.filter( ( collection ) => ! collection.source ),
		];
	}, [ visibleMemberships, collectionId ] );
	const origin = useSelect( selectCurrentPostOrigin, [] );
	const sourceCollection = useMemo(
		() =>
			visibleMemberships.find(
				( collection ) => collection.id === collectionId
			) ?? null,
		[ visibleMemberships, collectionId ]
	);
	// Once memberships have loaded, if the source collection is no longer one of
	// the visible ones (the user just removed the collection they opened the row
	// from, or that collection was archived or trashed), drop the now-stale source
	// group. Also hide it while refreshing: those fields and layout handlers
	// target a membership whose continued existence is not yet known. The first
	// load has nothing stale to hide, because the row was just opened from the
	// source collection, so its group shows while the memberships arrive.
	const sourceInactive =
		membershipsAreActionable &&
		! visibleMemberships.some(
			( collection ) => collection.id === collectionId
		);
	const showSourceGroup =
		traitsFirstLoad || ( membershipsAreActionable && ! sourceInactive );

	const [ isEditingLayout, setIsEditingLayout ] = useState( false );
	const [ layoutEditorMinHeight, setLayoutEditorMinHeight ] =
		useState( null );
	const [ lockedCollectionIds, setLockedCollectionIds ] = useState(
		() => new Set()
	);
	const propertiesContentRef = useRef( null );
	const lastLayoutEditRequestRef = useRef( 0 );
	const pendingSaveFlushersRef = useRef( new Map() );
	const orphanedPendingSavesRef = useRef( new Map() );
	const pendingSaveRegistryRevisionRef = useRef( 0 );
	const collectionSaveLockTokensRef = useRef( new Map() );
	const rememberOrphanedPendingSave = useCallback(
		( targetCollectionId, pendingSave ) => {
			if ( ! pendingSave ) {
				return;
			}
			const normalizedId = Number( targetCollectionId );
			if ( normalizedId < 1 ) {
				return;
			}
			// Convert rejection into data immediately. The component that started
			// this save is gone, so nobody else can catch it before a later
			// membership barrier observes it.
			const tracked = Promise.resolve( pendingSave ).then(
				() => ( { status: 'fulfilled' } ),
				( reason ) => ( { status: 'rejected', reason } )
			);
			let saves = orphanedPendingSavesRef.current.get( normalizedId );
			if ( ! saves ) {
				saves = new Set();
				orphanedPendingSavesRef.current.set( normalizedId, saves );
			}
			saves.add( tracked );
			pendingSaveRegistryRevisionRef.current += 1;
			tracked.then( ( result ) => {
				// Successful saves need no later barrier once settled. Rejections
				// remain until beforeRemoveCollection reports them to the user.
				if ( result.status !== 'fulfilled' ) {
					return;
				}
				saves.delete( tracked );
				if (
					saves.size === 0 &&
					orphanedPendingSavesRef.current.get( normalizedId ) ===
						saves
				) {
					orphanedPendingSavesRef.current.delete( normalizedId );
				}
			} );
		},
		[]
	);
	const registerPendingSaveFlusher = useCallback(
		( targetCollectionId, flush ) => {
			const normalizedId = Number( targetCollectionId );
			if ( normalizedId < 1 || typeof flush !== 'function' ) {
				return () => {};
			}
			pendingSaveFlushersRef.current.set( normalizedId, flush );
			pendingSaveRegistryRevisionRef.current += 1;
			return ( orphanedPendingSave = null ) => {
				if (
					pendingSaveFlushersRef.current.get( normalizedId ) === flush
				) {
					pendingSaveFlushersRef.current.delete( normalizedId );
					pendingSaveRegistryRevisionRef.current += 1;
				}
				rememberOrphanedPendingSave(
					normalizedId,
					orphanedPendingSave
				);
			};
		},
		[ rememberOrphanedPendingSave ]
	);
	const flushPendingCollectionSaves = useCallback(
		async ( targetCollectionId ) => {
			const normalizedId = Number( targetCollectionId );

			// Orphaned groups are always drained first, then the current group is
			// recaptured and flushed. This ordering matters: the current group can
			// receive edits while an old collapsed group's request is in flight.
			while ( true ) {
				while ( true ) {
					const saves =
						orphanedPendingSavesRef.current.get( normalizedId );
					const orphaned = saves ? Array.from( saves ) : [];
					if ( orphaned.length === 0 ) {
						break;
					}
					orphaned.forEach( ( pendingSave ) =>
						saves.delete( pendingSave )
					);
					const orphanedResults = await Promise.all( orphaned );
					const failedOrphan = orphanedResults.find(
						( result ) => result.status === 'rejected'
					);
					if ( failedOrphan ) {
						throw failedOrphan.reason;
					}
				}

				const revisionBeforeFlush =
					pendingSaveRegistryRevisionRef.current;
				const currentFlusher =
					pendingSaveFlushersRef.current.get( normalizedId );
				if ( currentFlusher ) {
					await currentFlusher();
				}

				const currentAfterFlush =
					pendingSaveFlushersRef.current.get( normalizedId );
				const newOrphans =
					orphanedPendingSavesRef.current.get( normalizedId );
				if (
					( newOrphans?.size ?? 0 ) === 0 &&
					pendingSaveRegistryRevisionRef.current ===
						revisionBeforeFlush &&
					currentAfterFlush === currentFlusher
				) {
					if ( newOrphans ) {
						orphanedPendingSavesRef.current.delete( normalizedId );
					}
					return true;
				}
			}
		},
		[]
	);
	const isCollectionSaveLocked = useCallback(
		( targetCollectionId ) =>
			collectionSaveLockTokensRef.current.has(
				Number( targetCollectionId )
			),
		[]
	);
	const prepareCollectionRemoval = useCallback(
		( targetCollectionId ) => {
			const normalizedId = Number( targetCollectionId );
			if ( normalizedId < 1 ) {
				return Promise.resolve( () => {} );
			}
			const token = Symbol( `collection-save-lock:${ normalizedId }` );
			collectionSaveLockTokensRef.current.set( normalizedId, token );
			setLockedCollectionIds( ( current ) => {
				if ( current.has( normalizedId ) ) {
					return current;
				}
				const next = new Set( current );
				next.add( normalizedId );
				return next;
			} );

			let released = false;
			const release = () => {
				if (
					released ||
					collectionSaveLockTokensRef.current.get( normalizedId ) !==
						token
				) {
					return;
				}
				released = true;
				collectionSaveLockTokensRef.current.delete( normalizedId );
				setLockedCollectionIds( ( current ) => {
					if ( ! current.has( normalizedId ) ) {
						return current;
					}
					const next = new Set( current );
					next.delete( normalizedId );
					return next;
				} );
			};

			return flushPendingCollectionSaves( normalizedId ).then(
				() => release,
				( error ) => {
					release();
					throw error;
				}
			);
		},
		[ flushPendingCollectionSaves ]
	);

	// The row-detail tokens stay on while collapsed: the trait headers still
	// show, and they take their inset from those tokens.
	const blockProps = useBlockProps( {
		className: isVisible
			? 'cortext-document-properties cortext-row-detail'
			: 'cortext-document-properties cortext-row-detail cortext-document-properties--collapsed',
	} );

	// The source collection's detail-layout editing. Additional collections own
	// theirs inside `AdditionalCollectionProperties`; all share `isEditingLayout`.
	const source = useDetailLayoutEditing( {
		collectionId,
		fields,
		allFields,
		detailLayoutEntries,
		rowId,
		isLayoutEditing: isEditingLayout,
	} );
	const sourceBaseFields = Array.isArray( fields ) ? fields : [];
	const sourceSnapshotFields = Array.isArray( allFields )
		? allFields
		: sourceBaseFields;

	useEffect( () => {
		onLayoutEditingChange?.( isEditingLayout );
	}, [ isEditingLayout, onLayoutEditingChange ] );

	const rememberPropertiesHeight = useCallback( () => {
		const height =
			propertiesContentRef.current?.getBoundingClientRect?.().height;
		if ( ! height ) {
			return;
		}
		const nextHeight = Math.ceil( height );
		setLayoutEditorMinHeight( ( current ) =>
			current === nextHeight ? current : nextHeight
		);
	}, [] );
	const startEditingLayout = useCallback( () => {
		rememberPropertiesHeight();
		setIsEditingLayout( true );
	}, [ rememberPropertiesHeight ] );
	const stopEditingLayout = useCallback( () => {
		setIsEditingLayout( false );
	}, [] );
	const toggleEditingLayout = useCallback( () => {
		if ( isEditingLayout ) {
			stopEditingLayout();
			return;
		}
		startEditingLayout();
	}, [ isEditingLayout, startEditingLayout, stopEditingLayout ] );
	useEffect( () => {
		if (
			( ! membershipsAreActionable || ! canEditAnyCurrentLayout ) &&
			isEditingLayout
		) {
			stopEditingLayout();
		}
	}, [
		canEditAnyCurrentLayout,
		isEditingLayout,
		membershipsAreActionable,
		stopEditingLayout,
	] );
	useEffect( () => {
		if (
			! layoutEditRequest ||
			lastLayoutEditRequestRef.current === layoutEditRequest ||
			isResolving ||
			! membershipsAreActionable ||
			! canEditAnyCurrentLayout
		) {
			return;
		}
		lastLayoutEditRequestRef.current = layoutEditRequest;
		if ( ! isVisible && onToggleVisible ) {
			onToggleVisible();
		}
		if ( isEditingLayout ) {
			stopEditingLayout();
			return;
		}
		startEditingLayout();
	}, [
		canEditAnyCurrentLayout,
		isResolving,
		membershipsAreActionable,
		isEditingLayout,
		isVisible,
		layoutEditRequest,
		onToggleVisible,
		startEditingLayout,
		stopEditingLayout,
	] );
	useLayoutEffect( () => {
		if ( ! isEditingLayout ) {
			rememberPropertiesHeight();
		}
	}, [
		isEditingLayout,
		rememberPropertiesHeight,
		source.propertyFieldsForDisplay,
	] );

	// Every property group of a row carries its trait header. During the first
	// load the source header keeps its place without a title or controls, so
	// the properties below do not move when the traits arrive. A page whose
	// traits are all archived or trashed shows none, and its title offers
	// "Add trait" instead.
	const shownTraits = isDocumentInTree ? visibleMemberships : memberships;
	const showTraits =
		Boolean( rowId ) &&
		( traitsFirstLoad ||
			( membershipsAreActionable && shownTraits.length > 0 ) );
	const showTraitsError = Boolean( membershipsError ) && expectsTraits;
	const canRenderTraitShell = showTraits || ( rowId && showTraitsError );
	const traitWrites = useTraitMemberships( {
		documentId: rowId,
		collections: memberships,
		beforeRemoveCollection: prepareCollectionRemoval,
		isReadOnly:
			isRowReadOnly ||
			! membershipsAreActionable ||
			Boolean( fixedTraits ),
		isInTree: isDocumentInTree,
	} );
	// Removals asked for elsewhere, like the inspector or an Undo, go through
	// here too, so pending property edits for the trait are saved first.
	useTraitRemovalHandler(
		rowId,
		traitWrites.removeCollection,
		prepareCollectionRemoval
	);
	const { isCollapsed: isTraitGroupCollapsed, toggleCollapsed } =
		useCollapsedTraitGroups();
	const membershipIds = useMemo(
		() => new Set( memberships.map( ( collection ) => collection.id ) ),
		[ memberships ]
	);

	// tech-debt.md#td-gutenberg-header-boundary: every document carries this
	// block, and with nothing to show it has no element to focus. Gutenberg
	// still selects it as the block before the first body block, for example
	// after removing that block or on Backspace at its start, so hand the
	// selection to the block before it, the title.
	const rendersNothing =
		! ctx ||
		isResolving ||
		( ! source.hasLayoutProperties && ! canRenderTraitShell );
	const previousClientId = useSelect(
		( select ) =>
			select( blockEditorStore ).getPreviousBlockClientId( clientId ),
		[ clientId ]
	);
	const { selectBlock } = useDispatch( blockEditorStore );
	useLayoutEffect( () => {
		if ( isSelected && rendersNothing && previousClientId ) {
			selectBlock( previousClientId, -1 );
		}
	}, [ isSelected, previousClientId, rendersNothing, selectBlock ] );

	if ( rendersNothing ) {
		return null;
	}

	const blockControls = (
		<BlockControls>
			{ onToggleVisible ? (
				<ToolbarGroup>
					<ToolbarButton
						icon={ isVisible ? unseen : seen }
						label={
							isVisible
								? __( 'Collapse properties', 'cortext' )
								: __( 'Expand properties', 'cortext' )
						}
						onClick={ onToggleVisible }
					/>
				</ToolbarGroup>
			) : null }
			{ canEditAnyCurrentLayout &&
			isVisible &&
			membershipsAreActionable ? (
				<ToolbarGroup>
					<ToolbarButton
						icon={ pencil }
						label={
							isEditingLayout
								? __( 'Done customizing', 'cortext' )
								: __( 'Customize properties', 'cortext' )
						}
						isPressed={ isEditingLayout }
						onClick={ toggleEditingLayout }
					/>
				</ToolbarGroup>
			) : null }
		</BlockControls>
	);
	const inspectorControls = (
		<InspectorControls>
			<DocumentPropertiesActions
				traits={
					membershipsAreActionable ? visibleMemberships : NO_TRAITS
				}
			/>
		</InspectorControls>
	);

	// A folded block shows each trait header with its count. Opening a header
	// from there shows the properties again, with that group unfolded.
	const toggleTraitGroup = ( targetCollectionId ) => {
		if ( isVisible ) {
			toggleCollapsed( targetCollectionId );
			return;
		}
		if ( isTraitGroupCollapsed( targetCollectionId ) ) {
			toggleCollapsed( targetCollectionId );
		}
		onToggleVisible?.();
	};
	// The last trait keeps its menu, with "Remove trait" off and the reason.
	const removeTrait =
		traitWrites.canRemove || traitWrites.isLastTrait
			? traitWrites.removeCollection
			: undefined;

	// "Add trait" closes the trait groups.
	const addTrait =
		showTraits && traitWrites.canAdd && ! isEditingLayout ? (
			<AddTraitControl
				currentIds={ membershipIds }
				error={ traitWrites.error }
				help={ addTraitHelp( origin ) }
				isSaving={ traitWrites.isSaving }
				onAdd={ traitWrites.addCollection }
			/>
		) : null;
	const renderAdditionalGroup = ( collection ) => (
		<AdditionalCollectionProperties
			key={ collection.id }
			collection={ collection }
			rowId={ rowId }
			row={ fallbackRecord }
			isLayoutEditing={ isEditingLayout }
			isReadOnly={ isRowReadOnly }
			showGroup={ membershipsAreActionable }
			isBlockCollapsed={ ! isVisible }
			isCollapsed={ isTraitGroupCollapsed( collection.id ) }
			onToggleCollapsed={ toggleTraitGroup }
			onRemove={ removeTrait }
			isRemoveDisabled={ traitWrites.isSaving }
			isLastTrait={ traitWrites.isLastTrait }
			isCollectionSaveLocked={ isCollectionSaveLocked }
			isSaveLocked={ lockedCollectionIds.has( Number( collection.id ) ) }
			registerPendingSaveFlusher={ registerPendingSaveFlusher }
		/>
	);

	if ( ! isVisible && ! showTraits ) {
		// Keep the hidden block selectable and give users a quick way to show
		// properties again.
		const label = sprintf(
			/* translators: %d: number of collapsed properties. */
			_n(
				'%d property collapsed',
				'%d properties collapsed',
				source.visiblePropertyCount,
				'cortext'
			),
			source.visiblePropertyCount
		);
		return (
			<>
				{ blockControls }
				{ inspectorControls }
				<div { ...blockProps }>
					<Button
						className="cortext-document-properties__collapsed-toggle"
						variant="tertiary"
						icon={ seen }
						onClick={ onToggleVisible }
					>
						{ label }
					</Button>
				</div>
			</>
		);
	}

	// A row's source group carries its trait header like every other group,
	// including while editing the layout, so each group reads as the trait that
	// brings it. The fold reads the source id from the context, not the
	// collection summary, so a folded group stays folded while the traits load.
	const sourceGroup = showSourceGroup ? (
		<TraitPropertyGroup
			className="cortext-property-group--source"
			collection={ sourceCollection }
			collectionId={ collectionId }
			layout={ source }
			snapshotFields={ sourceSnapshotFields }
			rowId={ rowId }
			row={ fallbackRecord }
			isLayoutEditing={ isEditingLayout }
			isReadOnly={ isRowReadOnly }
			isBlockCollapsed={ ! isVisible }
			isCollapsed={ isTraitGroupCollapsed( collectionId ) }
			onToggleCollapsed={ toggleTraitGroup }
			onRemove={ removeTrait }
			isRemoveDisabled={ traitWrites.isSaving }
			isLastTrait={ traitWrites.isLastTrait }
			isCollectionSaveLocked={ isCollectionSaveLocked }
			isSaveLocked={ lockedCollectionIds.has( Number( collectionId ) ) }
			registerPendingSaveFlusher={ registerPendingSaveFlusher }
			showSaveError={ false }
		/>
	) : null;
	// The layout editor keeps the height the properties had when customizing
	// started, so the body below does not jump while fields move. A collapsed
	// block shows only headers and drops that height.
	const isEditingOpenLayout = isEditingLayout && isVisible;

	return (
		<RevisionPropertiesProvider value={ revisionProperties }>
			{ blockControls }
			{ inspectorControls }
			<div { ...blockProps }>
				{ showTraitsError ? (
					<Notice
						status="error"
						isDismissible={ false }
						actions={ [
							{
								label: __( 'Retry', 'cortext' ),
								onClick: refreshTraits,
							},
						] }
					>
						{ __(
							"Couldn't load this document's traits.",
							'cortext'
						) }
					</Notice>
				) : null }
				{ isVisible && showSourceGroup && source.saveError ? (
					<Notice status="error" isDismissible={ false }>
						{ source.saveError }
					</Notice>
				) : null }
				<div
					ref={ propertiesContentRef }
					className={
						isEditingOpenLayout
							? 'cortext-document-properties__layout-editor-wrap'
							: undefined
					}
					style={
						isEditingOpenLayout && layoutEditorMinHeight
							? { minHeight: layoutEditorMinHeight }
							: undefined
					}
				>
					{ leadingCollections.map( renderAdditionalGroup ) }
					{ sourceGroup }
					{ additionalCollections.map( renderAdditionalGroup ) }
					{ addTrait }
				</div>
			</div>
		</RevisionPropertiesProvider>
	);
}
