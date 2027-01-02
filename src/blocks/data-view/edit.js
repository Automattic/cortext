import { __, _x } from '@wordpress/i18n';
import {
	BlockControls,
	InspectorControls,
	store as blockEditorStore,
	useBlockProps,
} from '@wordpress/block-editor';
import {
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControl as ToggleGroupControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControlOption as ToggleGroupControlOption,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControlOptionIcon as ToggleGroupControlOptionIcon,
	Button,
	CheckboxControl,
	Dropdown,
	Notice,
	PanelBody,
	Placeholder,
	SelectControl,
	Spinner,
	TextControl,
	ToolbarButton,
} from '@wordpress/components';
import {
	AsyncModeProvider,
	useDispatch,
	useRegistry,
	useSelect,
} from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { store as interfaceStore } from '@wordpress/interface';
import { cog, link, plus, replace, table } from '@wordpress/icons';

import CanvasOwnerInspector, {
	useIsCanvasOwnerBlock,
} from '../../components/CanvasOwnerInspector';
import { useCanvasReadySignals } from '../../components/CanvasReadyContext';
import CollectionViewSurface from '../../components/CollectionViewSurface';
import AddFieldPopover from '../../components/fields/AddFieldPopover';
import keepBlockStill from '../../components/keepBlockStill';
import CollectionPicker from './CollectionPicker';
import { useEditorSurface } from '../../components/EditorSurfaceContext';
import { useCreateCollectionDocument } from '../../documents';
import { documentFeatures } from '../../documents/capabilities';
import { toDataViewId } from '../../hooks/fieldIds';
import { selectCurrentPostReadOnlyState } from '../../documents/readOnlyStore';
import useCollectionViews from '../../hooks/useCollectionViews';
import useInspectorScope from '../../hooks/useInspectorScope';
import useToolbarOutsideContent from '../../hooks/useToolbarOutsideContent';
import {
	CollectionFieldsProvider,
	useCollectionFieldsContext,
} from '../../components/CollectionFieldsContext';
import {
	DEFAULT_ROW_DETAIL_MODE,
	ROW_DETAIL_MODES,
	ROW_DETAIL_MODE_ICONS,
	ROW_DETAIL_MODE_LABELS,
} from '../../components/rowDetailUtils';
import {
	BOARD_LAYOUT_TYPE,
	CALENDAR_LAYOUT_TYPE,
	isCortextLayout,
} from '../../components/dataViewLayouts';
import {
	createDefaultViewConfig,
	normalizeViewConfig,
} from '../../components/collectionViewConfig';

const DENSITY_OPTIONS = [
	{ value: 'compact', label: __( 'Compact', 'cortext' ) },
	{ value: 'balanced', label: __( 'Balanced', 'cortext' ) },
	{ value: 'comfortable', label: __( 'Comfortable', 'cortext' ) },
];

const PER_PAGE_OPTIONS = [
	{ value: '10', label: '10' },
	{ value: '25', label: '25' },
	{ value: '50', label: '50' },
	{ value: '100', label: '100' },
];

// The empty string is intentional. `undefined` would be dropped from the
// block comment, and the `wide` default would come back on the next parse.
const WIDTH_OPTIONS = [
	{ value: '', label: __( 'Default', 'cortext' ) },
	{ value: 'wide', label: __( 'Wide', 'cortext' ) },
	{ value: 'full', label: __( 'Full', 'cortext' ) },
];

const ROW_DETAIL_OPTIONS = ROW_DETAIL_MODES.map( ( mode ) => ( {
	value: mode,
	label: ROW_DETAIL_MODE_LABELS[ mode ],
} ) );

function CollectionCreator( { onCreate } ) {
	const [ title, setTitle ] = useState( '' );
	const [ isSaving, setIsSaving ] = useState( false );
	const [ error, setError ] = useState( '' );
	const create = useCreateCollectionDocument();
	const canCreate = title.trim() && ! isSaving;

	// Nest the new collection under the current page so it appears beneath it
	// in the sidebar tree, matching how the user got here. A collection can't
	// hold other documents, so from one it goes to the top level.
	const ownerPageId = useSelect( ( select ) => {
		const owner = select( editorStore ).getCurrentPost();
		return documentFeatures( owner ).canCreateChild ? owner?.id : null;
	}, [] );

	const createCollection = async () => {
		if ( ! canCreate ) {
			return;
		}

		setIsSaving( true );
		setError( '' );

		try {
			const collection = await create( {
				title: title.trim(),
				...( ownerPageId ? { parent: ownerPageId } : {} ),
			} );
			onCreate( collection );
		} catch ( apiError ) {
			setError(
				apiError?.message ||
					__( "Couldn't create the collection.", 'cortext' )
			);
		} finally {
			setIsSaving( false );
		}
	};

	return (
		<div className="cortext-data-view-create">
			{ error ? (
				<Notice status="error" isDismissible={ false }>
					{ error }
				</Notice>
			) : null }
			<TextControl
				label={ __( 'Name', 'cortext' ) }
				value={ title }
				onChange={ setTitle }
				__nextHasNoMarginBottom
			/>
			<Button
				variant="primary"
				onClick={ createCollection }
				isBusy={ isSaving }
				disabled={ ! canCreate }
			>
				{ __( 'Create collection', 'cortext' ) }
			</Button>
		</div>
	);
}

function CollectionToolbarControl( {
	collectionId,
	isOwner,
	onSelect,
	onFieldCreated,
} ) {
	const { collection, isResolving, isSchemaFrozen } =
		useCollectionFieldsContext();
	const { hasBlockInspector } = useEditorSurface();
	const inspectorScope = useInspectorScope();
	const { enableComplementaryArea } = useDispatch( interfaceStore );

	const isCollectionValid = ! isResolving && collectionId && collection;

	return (
		<BlockControls group="other">
			{ ! isOwner && (
				<Dropdown
					contentClassName="cortext-data-view-toolbar-popover"
					popoverProps={ { placement: 'bottom-start' } }
					renderToggle={ ( { isOpen, onToggle } ) => (
						<ToolbarButton
							icon={ replace }
							label={ __( 'Change collection', 'cortext' ) }
							onClick={ onToggle }
							isPressed={ isOpen }
						/>
					) }
					renderContent={ ( { onClose } ) => (
						<div className="cortext-data-view-toolbar-popover__content">
							<CollectionPicker
								selectedId={ collectionId }
								onSelect={ ( id ) => {
									onSelect( id );
									onClose();
								} }
							/>
						</div>
					) }
				/>
			) }
			{ isCollectionValid && ! isSchemaFrozen && (
				<Dropdown
					contentClassName="cortext-data-view-toolbar-popover"
					popoverProps={ { placement: 'bottom-start' } }
					renderToggle={ ( { isOpen, onToggle } ) => (
						<ToolbarButton
							icon={ plus }
							label={ __( 'Add property', 'cortext' ) }
							onClick={ onToggle }
							isPressed={ isOpen }
						/>
					) }
					renderContent={ ( { onClose } ) => (
						<div className="cortext-data-view-toolbar-popover__content">
							<AddFieldPopover
								collectionId={ collectionId }
								onCreate={ ( created ) => {
									onFieldCreated?.( created );
									onClose();
								} }
							/>
						</div>
					) }
				/>
			) }
			{ /* tech-debt.md#td-row-detail-toolbar-isolation: peek/modal hide the parent inspector
			     button until there is a row-scoped one. Owner blocks open
			     the document tab, where their panels are slotted. */ }
			{ ( hasBlockInspector || isOwner ) && (
				<ToolbarButton
					icon={ cog }
					label={ __( 'View settings', 'cortext' ) }
					onClick={ () =>
						enableComplementaryArea(
							inspectorScope,
							isOwner
								? 'cortext/document-inspector'
								: 'cortext/block-inspector'
						)
					}
				/>
			) }
		</BlockControls>
	);
}

function CollectionInspectorControls( {
	collectionId,
	view,
	align,
	isOwner,
	onSelect,
	onChangeView,
	onChangeAlign,
	onFieldCreated,
} ) {
	const {
		fields: availableFields,
		collection,
		isResolving,
		isSchemaFrozen,
	} = useCollectionFieldsContext();
	const isCollectionValid = ! isResolving && collectionId && collection;
	// An owner's panels land in the document tab once, whole: as they fill
	// in there, they push the panels under them down.
	const hasResolvedRef = useRef( false );
	if ( isCollectionValid ) {
		hasResolvedRef.current = true;
	}
	if ( isOwner && ! hasResolvedRef.current ) {
		return null;
	}
	const visibleFieldIds = view?.fields ?? [];
	const activeLayoutType = view?.type ?? 'table';
	const activeLayout = {
		...( view?.layoutByType?.[ activeLayoutType ] ?? {} ),
		...( view?.layout ?? {} ),
	};
	const defaultDensity =
		activeLayoutType === 'table' ? 'compact' : 'balanced';
	const showDensityControl = [
		'table',
		'grid',
		BOARD_LAYOUT_TYPE,
		CALENDAR_LAYOUT_TYPE,
	].includes( activeLayoutType );

	// Checked fields follow the table order. Unchecked fields keep schema order.
	const visibleFieldsInOrder = visibleFieldIds
		.map( ( id ) => availableFields.find( ( f ) => f.id === id ) )
		.filter( Boolean );
	const visibleIdSet = new Set( visibleFieldsInOrder.map( ( f ) => f.id ) );
	const hiddenFields = availableFields.filter(
		( f ) => ! visibleIdSet.has( f.id )
	);
	const orderedFields = [ ...visibleFieldsInOrder, ...hiddenFields ];

	const toggleFieldVisibility = ( fieldId, isVisible ) => {
		const stripped = visibleFieldIds.filter( ( id ) => id !== fieldId );
		let nextFields;
		if ( isVisible ) {
			// Put the field back near its schema neighbors. Prefer the previous
			// visible field; for the first field, use the next visible one.
			const schemaIdx = availableFields.findIndex(
				( f ) => f.id === fieldId
			);
			let insertAt = -1;
			for ( let i = schemaIdx - 1; i >= 0; i-- ) {
				const idx = stripped.indexOf( availableFields[ i ].id );
				if ( idx >= 0 ) {
					insertAt = idx + 1;
					break;
				}
			}
			if ( insertAt === -1 ) {
				for ( let i = schemaIdx + 1; i < availableFields.length; i++ ) {
					const idx = stripped.indexOf( availableFields[ i ].id );
					if ( idx >= 0 ) {
						insertAt = idx;
						break;
					}
				}
			}
			if ( insertAt === -1 ) {
				insertAt = stripped.length;
			}
			nextFields = [
				...stripped.slice( 0, insertAt ),
				fieldId,
				...stripped.slice( insertAt ),
			];
		} else {
			nextFields = stripped;
		}
		onChangeView( { ...view, fields: nextFields } );
	};

	// When the data-view owns a collection canvas, its panels move to the
	// document tab, it cannot switch collections, and Canvas owns the width.
	const Wrapper = isOwner ? CanvasOwnerInspector : InspectorControls;
	const fieldsPanelInitialOpen = isOwner;

	return (
		<Wrapper>
			{ ! isOwner && (
				<PanelBody title={ __( 'Collection', 'cortext' ) }>
					<Dropdown
						contentClassName="cortext-data-view-toolbar-popover"
						popoverProps={ { placement: 'left-start' } }
						renderToggle={ ( { isOpen, onToggle } ) => (
							<Button
								variant="secondary"
								icon={ replace }
								onClick={ onToggle }
								aria-expanded={ isOpen }
								__next40pxDefaultSize
							>
								{ __( 'Change collection', 'cortext' ) }
							</Button>
						) }
						renderContent={ ( { onClose } ) => (
							<div className="cortext-data-view-toolbar-popover__content">
								<CollectionPicker
									selectedId={ collectionId }
									onSelect={ ( id ) => {
										onSelect( id );
										onClose();
									} }
								/>
							</div>
						) }
					/>
				</PanelBody>
			) }
			<PanelBody
				title={ __( 'Properties', 'cortext' ) }
				initialOpen={ fieldsPanelInitialOpen }
			>
				{ isCollectionValid && (
					<>
						{ ! isSchemaFrozen && (
							<Dropdown
								contentClassName="cortext-data-view-toolbar-popover"
								popoverProps={ { placement: 'left-start' } }
								renderToggle={ ( { isOpen, onToggle } ) => (
									<Button
										variant="secondary"
										icon={ plus }
										onClick={ onToggle }
										aria-expanded={ isOpen }
										__next40pxDefaultSize
									>
										{ __( 'Add property', 'cortext' ) }
									</Button>
								) }
								renderContent={ ( { onClose } ) => (
									<div className="cortext-data-view-toolbar-popover__content">
										{ /* CanvasOwnerInspector's slot renders outside
										     the block, so the form gets its own fields. */ }
										<CollectionFieldsProvider
											collectionId={ collectionId }
										>
											<AddFieldPopover
												collectionId={ collectionId }
												onCreate={ ( created ) => {
													onFieldCreated?.( created );
													onClose();
												} }
											/>
										</CollectionFieldsProvider>
									</div>
								) }
							/>
						) }
						{ orderedFields.length > 0 && (
							<ul className="cortext-data-view-field-visibility">
								{ orderedFields.map( ( field ) => (
									<li key={ field.id }>
										<CheckboxControl
											label={ field.label }
											checked={ visibleFieldIds.includes(
												field.id
											) }
											onChange={ ( isVisible ) =>
												toggleFieldVisibility(
													field.id,
													isVisible
												)
											}
											__nextHasNoMarginBottom
										/>
									</li>
								) ) }
							</ul>
						) }
					</>
				) }
			</PanelBody>
			<PanelBody
				title={ _x( 'View', 'noun', 'cortext' ) }
				initialOpen={ false }
			>
				{ isCollectionValid && (
					<>
						{ ! isOwner && (
							<ToggleGroupControl
								label={ __( 'Width', 'cortext' ) }
								value={ align ?? '' }
								onChange={ onChangeAlign }
								isBlock
								__nextHasNoMarginBottom
							>
								{ WIDTH_OPTIONS.map( ( option ) => (
									<ToggleGroupControlOption
										key={ option.value || 'default' }
										value={ option.value }
										label={ option.label }
									/>
								) ) }
							</ToggleGroupControl>
						) }
						{ showDensityControl && (
							<SelectControl
								label={ __( 'Density', 'cortext' ) }
								value={ activeLayout.density ?? defaultDensity }
								options={ DENSITY_OPTIONS }
								onChange={ ( density ) =>
									onChangeView( {
										...view,
										layout: {
											...( view?.layout ?? {} ),
											density,
										},
										layoutByType: {
											...( view?.layoutByType ?? {} ),
											[ activeLayoutType ]: {
												...activeLayout,
												density,
											},
										},
									} )
								}
								__nextHasNoMarginBottom
							/>
						) }
						{ ! isCortextLayout( activeLayoutType ) && (
							<SelectControl
								label={ __( 'Per page', 'cortext' ) }
								value={ String( view?.perPage ?? 25 ) }
								options={ PER_PAGE_OPTIONS }
								onChange={ ( perPage ) =>
									onChangeView( {
										...view,
										perPage: Number( perPage ),
										page: 1,
									} )
								}
								__nextHasNoMarginBottom
							/>
						) }
						<ToggleGroupControl
							label={ __( 'Open documents in', 'cortext' ) }
							value={
								view?.rowDetailMode ?? DEFAULT_ROW_DETAIL_MODE
							}
							onChange={ ( rowDetailMode ) =>
								onChangeView( { ...view, rowDetailMode } )
							}
							isBlock
							__nextHasNoMarginBottom
						>
							{ ROW_DETAIL_OPTIONS.map( ( option ) => (
								<ToggleGroupControlOptionIcon
									key={ option.value }
									value={ option.value }
									label={ option.label }
									icon={
										ROW_DETAIL_MODE_ICONS[ option.value ]
									}
								/>
							) ) }
						</ToggleGroupControl>
					</>
				) }
			</PanelBody>
		</Wrapper>
	);
}

export default function Edit( {
	attributes,
	clientId,
	context,
	setAttributes,
} ) {
	const {
		collectionId,
		view,
		align,
		intent,
		default_view: defaultView,
		default_layouts: defaultLayouts,
		view_list: viewList,
	} = attributes;
	const isOwner = useIsCanvasOwnerBlock(
		clientId,
		context?.postType,
		context?.postId
	);
	const {
		signalCollectionReady,
		surfaceFocusRequest,
		isEditorSurfaceDisplayed,
		isSurfaceFocusPending,
		isSurfaceFocusReadOnly,
		completeSurfaceFocus,
	} = useCanvasReadySignals();
	const blockProps = useBlockProps( {
		className: isOwner ? 'is-document-owner' : undefined,
		ref: useToolbarOutsideContent( clientId, Boolean( collectionId ) ),
	} );
	const [ revealFieldId, setRevealFieldId ] = useState( null );
	// A locked, archived or trashed collection keeps its saved views. Changes
	// made on its own canvas apply for this session only and are never
	// written back.
	const isViewReadOnly = useSelect(
		( select ) =>
			isOwner && selectCurrentPostReadOnlyState( select ) !== null,
		[ isOwner ]
	);
	const [ sessionViewConfig, setSessionViewConfig ] = useState( null );
	useEffect( () => {
		if ( ! isViewReadOnly ) {
			setSessionViewConfig( null );
		}
	}, [ isViewReadOnly ] );
	const attributeViewConfig = useMemo(
		() => ( {
			default_view: defaultView,
			default_layouts: defaultLayouts,
			view_list: viewList,
		} ),
		[ defaultLayouts, defaultView, viewList ]
	);
	const {
		viewConfig: ownerViewConfig,
		isLoading: ownerViewsLoading,
		error: ownerViewsError,
		saveError: ownerSaveError,
		merge: ownerViewsMerge,
		saveViewConfig: saveOwnerViewConfig,
	} = useCollectionViews( isOwner ? collectionId : null );
	const ownerSessionViewConfig =
		( isViewReadOnly && sessionViewConfig ) || ownerViewConfig;
	const viewConfig = isOwner ? ownerSessionViewConfig : attributeViewConfig;
	const isOwnerViewsLoading = isOwner && ownerViewsLoading;
	const hasOwnerViewsError = isOwner && Boolean( ownerViewsError );

	const registry = useRegistry();
	const {
		__unstableMarkLastChangeAsPersistent,
		__unstableMarkNextChangeAsNotPersistent,
	} = useDispatch( blockEditorStore );
	const setViewConfig = useCallback(
		( next, options ) => {
			const normalized = normalizeViewConfig( next );
			if ( isOwner && isViewReadOnly ) {
				setSessionViewConfig( normalized );
				return normalized;
			}
			if ( isOwner ) {
				return saveOwnerViewConfig( normalized, options );
			}
			// Opening a document mustn't save it, so what the list changes by
			// itself waits for the person's first edit. That edit is marked
			// too: the editor takes two changes in a row to the same
			// attributes as one, and wouldn't save it.
			registry.batch( () => {
				if ( options?.automatic ) {
					__unstableMarkNextChangeAsNotPersistent();
				}
				setAttributes( {
					default_view: normalized.default_view,
					default_layouts: normalized.default_layouts,
					view_list: normalized.view_list,
					view: undefined,
				} );
				if ( ! options?.automatic ) {
					__unstableMarkLastChangeAsPersistent();
				}
			} );
			return normalized;
		},
		[
			__unstableMarkLastChangeAsPersistent,
			__unstableMarkNextChangeAsNotPersistent,
			isOwner,
			isViewReadOnly,
			registry,
			saveOwnerViewConfig,
			setAttributes,
		]
	);

	const setAlign = useCallback(
		( next ) => setAttributes( { align: next } ),
		[ setAttributes ]
	);

	// The inserter variations stamp a transient `intent` to open the placeholder
	// in create or link mode. Clear it once a collection is bound so resolved
	// blocks only persist `collectionId` and their views; until then it rides
	// in the attributes and survives remounts (the canvas reconciles blocks on
	// load), keeping the chosen mode.
	const selectCollection = useCallback(
		( id ) => {
			const nextViewConfig = createDefaultViewConfig();
			setAttributes( {
				collectionId: id,
				default_view: nextViewConfig.default_view,
				default_layouts: nextViewConfig.default_layouts,
				view_list: nextViewConfig.view_list,
				view: undefined,
				intent: undefined,
			} );
		},
		[ setAttributes ]
	);

	const onSelectCollection = ( id ) => {
		if ( id !== collectionId ) {
			setRevealFieldId( null );
			selectCollection( id );
		}
	};

	const onFieldCreated = useCallback( ( created ) => {
		const fieldId = toDataViewId( created?.id );
		if ( fieldId ) {
			setRevealFieldId( fieldId );
		}
	}, [] );

	const onFieldRevealed = useCallback( ( fieldId ) => {
		setRevealFieldId( ( current ) =>
			current === fieldId ? null : current
		);
	}, [] );

	const onCollectionReady = useCallback(
		( readyCollectionId ) => {
			if ( isOwner ) {
				signalCollectionReady?.( readyCollectionId );
			}
		},
		[ isOwner, signalCollectionReady ]
	);

	// Without views there is no data view to report ready, and the canvas
	// would keep waiting on it instead of showing the error.
	useEffect( () => {
		if ( hasOwnerViewsError ) {
			onCollectionReady( collectionId );
		}
	}, [ collectionId, hasOwnerViewsError, onCollectionReady ] );

	if ( ! collectionId ) {
		const isLinkMode = intent === 'link-existing';
		return (
			<div { ...blockProps }>
				<InspectorControls>
					<PanelBody title={ __( 'Collection', 'cortext' ) }>
						<CollectionPicker onSelect={ selectCollection } />
					</PanelBody>
				</InspectorControls>
				{ isLinkMode ? (
					<Placeholder
						icon={ link }
						label={ __( 'Link a collection', 'cortext' ) }
						instructions={ __(
							'Show an existing collection here.',
							'cortext'
						) }
					>
						<CollectionPicker onSelect={ selectCollection } />
					</Placeholder>
				) : (
					<Placeholder
						icon={ table }
						label={ __( 'New collection', 'cortext' ) }
						instructions={ __(
							'Name your collection to create it here.',
							'cortext'
						) }
					>
						<CollectionCreator
							onCreate={ ( collection ) =>
								selectCollection( collection.id )
							}
						/>
					</Placeholder>
				) }
			</div>
		);
	}

	let dataViewContent;
	if ( isOwnerViewsLoading ) {
		dataViewContent = (
			<div className="cortext-data-view-shell">
				<div className="cortext-data-view__state">
					<Spinner />
				</div>
			</div>
		);
	} else if ( hasOwnerViewsError ) {
		dataViewContent = (
			<Notice status="error" isDismissible={ false }>
				{ __( "Couldn't load the views.", 'cortext' ) }
			</Notice>
		);
	} else {
		dataViewContent = (
			<CollectionViewSurface
				collectionId={ collectionId }
				viewConfig={ viewConfig }
				legacyView={ isOwner ? undefined : view }
				onChangeViewConfig={ setViewConfig }
				saveError={ isOwner ? ownerSaveError : null }
				merge={ ownerViewsMerge }
				isReadOnly={ isViewReadOnly }
				isCollectionPage={ isOwner }
				onReady={ isOwner ? onCollectionReady : undefined }
				surfaceFocusRequest={ isOwner ? surfaceFocusRequest : null }
				isEditorSurfaceDisplayed={ isOwner && isEditorSurfaceDisplayed }
				isSurfaceFocusPending={ isOwner && isSurfaceFocusPending }
				isSurfaceFocusReadOnly={ isOwner && isSurfaceFocusReadOnly }
				completeSurfaceFocus={
					isOwner ? completeSurfaceFocus : undefined
				}
				revealFieldId={ revealFieldId }
				onFieldRevealed={ onFieldRevealed }
				renderViewControls={ ( {
					view: activeNamedView,
					onChangeView,
				} ) => (
					<CollectionInspectorControls
						collectionId={ collectionId }
						view={ activeNamedView }
						align={ align }
						isOwner={ isOwner }
						onSelect={ onSelectCollection }
						onChangeView={ onChangeView }
						onChangeAlign={ setAlign }
						onFieldCreated={ onFieldCreated }
					/>
				) }
				invalid={
					<Notice status="warning" isDismissible={ false }>
						{ __(
							'This collection is no longer available. Choose another collection.',
							'cortext'
						) }
					</Notice>
				}
				error={
					<Notice status="error" isDismissible={ false }>
						{ __( "Couldn't load documents.", 'cortext' ) }
					</Notice>
				}
			/>
		);
	}

	const content = (
		<CollectionFieldsProvider collectionId={ collectionId }>
			<div { ...blockProps } onPointerDownCapture={ keepBlockStill }>
				<CollectionToolbarControl
					collectionId={ collectionId }
					isOwner={ isOwner }
					onSelect={ onSelectCollection }
					onFieldCreated={ onFieldCreated }
				/>
				{ dataViewContent }
			</div>
		</CollectionFieldsProvider>
	);

	// The block list gives blocks it hasn't seen on screen yet their store
	// updates when the browser is idle. A collection opens under the previous
	// document's snapshot, whose animation leaves almost no idle time, so its
	// fields would arrive late and hold the rows request back with them.
	return isOwner ? (
		<AsyncModeProvider value={ false }>{ content }</AsyncModeProvider>
	) : (
		content
	);
}
