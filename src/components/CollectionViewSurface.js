import {
	Button,
	Dropdown,
	MenuGroup,
	MenuItem,
	Notice,
	TextControl,
} from '@wordpress/components';
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { useDispatch } from '@wordpress/data';
import { __, sprintf } from '@wordpress/i18n';
import { link, moreVertical, plus } from '@wordpress/icons';
import { store as noticesStore } from '@wordpress/notices';

import useActiveViewSlug, { viewUrl } from '../hooks/useActiveViewSlug';
import CollectionDataViews from './CollectionDataViews';
import { useCollectionFieldsContext } from './CollectionFieldsContext';
import { collectionViewFields } from './CollectionDataViewFields';
import {
	addNamedView,
	applyViewRuntimeState,
	deleteActiveView,
	duplicateActiveView,
	getActiveViewEntry,
	getViewRuntimeState,
	getActiveView,
	moveActiveView,
	normalizeViewConfig,
	normalizeViewConfigForFields,
	prepareViewConfigForStorage,
	renameActiveView,
	restoreView,
	setActiveView,
	updateActiveView,
	viewConfigsEqual,
} from './collectionViewConfig';

export default function CollectionViewSurface( {
	collectionId,
	viewConfig,
	legacyView,
	onChangeViewConfig,
	saveError = null,
	// A locked collection's views change for this session only, so the
	// controls that change the view list stay hidden.
	isReadOnly = false,
	// A collection's own page keeps the view on screen in its address and
	// remembers it for next time.
	isCollectionPage = false,
	renderViewControls = null,
	...dataViewProps
} ) {
	const [ activeSlug, selectSlug, viewInUrl ] = useActiveViewSlug(
		collectionId,
		isCollectionPage
	);
	const normalizedViewConfig = useMemo(
		() =>
			normalizeViewConfig(
				{ ...viewConfig, active_view: activeSlug },
				{ legacyView }
			),
		[ viewConfig, legacyView, activeSlug ]
	);
	// Several changes can land in one effect pass, such as the table seeding
	// columns and the property cleanup below. Each builds on the one before,
	// so none is lost while the new config is still on its way back as props.
	const latestViewConfigRef = useRef( normalizedViewConfig );
	latestViewConfigRef.current = normalizedViewConfig;
	const activeViewEntry = useMemo(
		() => getActiveViewEntry( normalizedViewConfig ),
		[ normalizedViewConfig ]
	);
	const storedActiveView = useMemo(
		() => getActiveView( normalizedViewConfig ),
		[ normalizedViewConfig ]
	);
	const [ runtimeViewState, setRuntimeViewState ] = useState( () =>
		getViewRuntimeState( storedActiveView )
	);
	const activeView = useMemo(
		() => applyViewRuntimeState( storedActiveView, runtimeViewState ),
		[ storedActiveView, runtimeViewState ]
	);
	const activeIndex = normalizedViewConfig.view_list.findIndex(
		( viewEntry ) => viewEntry.slug === normalizedViewConfig.active_view
	);
	const [ draftTitle, setDraftTitle ] = useState( activeViewEntry.title );
	const draftTitleRef = useRef( activeViewEntry.title );
	const lastCommittedTitleRef = useRef( activeViewEntry.title );

	const activeSlugRef = useRef( activeSlug );
	activeSlugRef.current = activeSlug;

	// `update` receives the latest config and returns the next one. Only a
	// change to the views themselves is saved; picking another view isn't.
	// Until someone picks a view the first one shows, so a change of order
	// keeps the one on screen picked rather than showing the new first.
	const changeViewConfig = useCallback(
		( update ) => {
			const current = latestViewConfigRef.current;
			const next = normalizeViewConfig( update( current ) );
			latestViewConfigRef.current = next;
			const slugs = ( config ) =>
				config.view_list.map( ( entry ) => entry.slug ).join();
			if (
				next.active_view !== current.active_view ||
				( ! activeSlugRef.current &&
					slugs( next ) !== slugs( current ) )
			) {
				selectSlug( next.active_view );
			}
			if ( ! viewConfigsEqual( next, current ) ) {
				onChangeViewConfig?.( prepareViewConfigForStorage( next ) );
			}
		},
		[ onChangeViewConfig, selectSlug ]
	);

	useEffect( () => {
		setDraftTitle( activeViewEntry.title );
		draftTitleRef.current = activeViewEntry.title;
		lastCommittedTitleRef.current = activeViewEntry.title;
	}, [ activeViewEntry.slug, activeViewEntry.title ] );

	// Selecting a different view (tab, duplicate, delete, move) goes through
	// changeViewConfig and never touches runtimeViewState, so reset the
	// page to the stored view's default when the active view changes.
	useEffect( () => {
		setRuntimeViewState( getViewRuntimeState( storedActiveView ) );
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ activeViewEntry.slug ] );

	const { fields, isResolving, fieldsResolved } =
		useCollectionFieldsContext();
	const availableFields = useMemo(
		() => collectionViewFields( fields ),
		[ fields ]
	);
	const fieldIds = useMemo(
		() => new Set( availableFields.map( ( field ) => field.id ) ),
		[ availableFields ]
	);
	useEffect( () => {
		if ( isResolving || ! fieldsResolved ) {
			return;
		}

		changeViewConfig( ( current ) =>
			normalizeViewConfigForFields( current, fieldIds, {
				ensureTitle: false,
				fields: availableFields,
			} )
		);
	}, [
		availableFields,
		changeViewConfig,
		fieldIds,
		fieldsResolved,
		isResolving,
		normalizedViewConfig,
	] );

	const changeActiveView = useCallback(
		( nextView ) => {
			setRuntimeViewState( getViewRuntimeState( nextView ) );
			changeViewConfig( ( current ) =>
				updateActiveView( current, nextView )
			);
		},
		[ changeViewConfig ]
	);
	const commitRename = useCallback(
		( title ) => {
			const nextTitle = getActiveViewEntry(
				renameActiveView( latestViewConfigRef.current, title )
			).title;
			if ( nextTitle === lastCommittedTitleRef.current ) {
				return;
			}
			lastCommittedTitleRef.current = nextTitle;
			changeViewConfig( ( current ) =>
				renameActiveView( current, title )
			);
		},
		[ changeViewConfig ]
	);
	const { createErrorNotice, createSuccessNotice, removeNotice } =
		useDispatch( noticesStore );
	// Undo only makes sense while the views it restores are on screen.
	useEffect(
		() => () => removeNotice( 'cortext-collection-view-deleted' ),
		[ removeNotice ]
	);
	// Deleting a view saves right away, so the snackbar offers the way back.
	const deleteView = useCallback( () => {
		const current = latestViewConfigRef.current;
		const deleted = getActiveViewEntry( current );
		const index = current.view_list.findIndex(
			( entry ) => entry.slug === deleted.slug
		);
		changeViewConfig( ( latest ) => deleteActiveView( latest ) );
		createSuccessNotice(
			sprintf(
				/* translators: %s: view name */
				__( '“%s” deleted.', 'cortext' ),
				deleted.title
			),
			{
				id: 'cortext-collection-view-deleted',
				type: 'snackbar',
				actions: [
					{
						label: __( 'Undo', 'cortext' ),
						onClick: () =>
							changeViewConfig( ( latest ) =>
								restoreView( latest, deleted, index )
							),
					},
				],
			}
		);
	}, [ changeViewConfig, createSuccessNotice ] );
	const renameView = useCallback(
		( onClose ) => {
			commitRename( draftTitleRef.current );
			onClose?.();
		},
		[ commitRename ]
	);
	const copyViewLink = useCallback( async () => {
		try {
			await window.navigator.clipboard.writeText(
				viewUrl( activeViewEntry.slug )
			);
			createSuccessNotice( __( 'Link copied.', 'cortext' ), {
				type: 'snackbar',
			} );
		} catch {
			// The clipboard needs a secure (https) site.
			createErrorNotice( __( "Couldn't copy the link.", 'cortext' ), {
				type: 'snackbar',
			} );
		}
	}, [ activeViewEntry.slug, createErrorNotice, createSuccessNotice ] );
	const viewControls = renderViewControls?.( {
		view: activeView,
		onChangeView: changeActiveView,
	} );

	const viewToolbar = (
		<div className="cortext-collection-view-bar cortext-collection-view-toolbar">
			<div
				className="cortext-collection-view-bar__tabs"
				role="group"
				aria-label={ __( 'Views', 'cortext' ) }
			>
				{ normalizedViewConfig.view_list.map( ( viewEntry ) => {
					const isActive =
						viewEntry.slug === normalizedViewConfig.active_view;
					return (
						<Button
							key={ viewEntry.slug }
							className="cortext-collection-view-bar__tab"
							variant="tertiary"
							isPressed={ isActive }
							onClick={ () =>
								changeViewConfig( ( current ) =>
									setActiveView( current, viewEntry.slug )
								)
							}
						>
							{ viewEntry.title }
						</Button>
					);
				} ) }
			</div>
			{ ! isReadOnly && (
				<>
					<Button
						className="cortext-collection-view-bar__icon"
						icon={ plus }
						label={ __( 'New view', 'cortext' ) }
						onClick={ () =>
							changeViewConfig( ( current ) =>
								addNamedView( current )
							)
						}
					/>
					<Dropdown
						contentClassName="cortext-collection-view-actions-popover"
						popoverProps={ { placement: 'bottom-end' } }
						renderToggle={ ( { isOpen, onToggle } ) => (
							<Button
								className="cortext-collection-view-bar__icon"
								icon={ moreVertical }
								label={ sprintf(
									/* translators: %s: view name */
									__( 'Actions for %s', 'cortext' ),
									activeViewEntry.title
								) }
								onClick={ onToggle }
								isPressed={ isOpen }
								aria-expanded={ isOpen }
							/>
						) }
						renderContent={ ( { onClose } ) => (
							<div className="cortext-collection-view-actions">
								<TextControl
									label={ __( 'View name', 'cortext' ) }
									value={ draftTitle }
									onChange={ ( nextTitle ) => {
										draftTitleRef.current = nextTitle;
										setDraftTitle( nextTitle );
									} }
									onBlur={ ( event ) =>
										commitRename(
											event.currentTarget.value
										)
									}
									onKeyDown={ ( event ) => {
										if ( event.key === 'Enter' ) {
											renameView( onClose );
										}
									} }
									__next40pxDefaultSize
									__nextHasNoMarginBottom
								/>
								<Button
									className="cortext-collection-view-actions__rename"
									variant="tertiary"
									onClick={ () => renameView( onClose ) }
								>
									{ __( 'Rename', 'cortext' ) }
								</Button>
								<MenuGroup>
									<MenuItem
										icon={ plus }
										onClick={ () => {
											changeViewConfig( ( current ) =>
												addNamedView( current )
											);
											onClose();
										} }
									>
										{ __( 'New view', 'cortext' ) }
									</MenuItem>
									<MenuItem
										icon="admin-page"
										onClick={ () => {
											changeViewConfig( ( current ) =>
												duplicateActiveView( current )
											);
											onClose();
										} }
									>
										{ __( 'Duplicate', 'cortext' ) }
									</MenuItem>
									{ viewInUrl && (
										<MenuItem
											icon={ link }
											onClick={ () => {
												copyViewLink();
												onClose();
											} }
										>
											{ __( 'Copy link', 'cortext' ) }
										</MenuItem>
									) }
									<MenuItem
										icon="arrow-left-alt2"
										disabled={ activeIndex <= 0 }
										onClick={ () => {
											changeViewConfig( ( current ) =>
												moveActiveView( current, -1 )
											);
											onClose();
										} }
									>
										{ __( 'Move left', 'cortext' ) }
									</MenuItem>
									<MenuItem
										icon="arrow-right-alt2"
										disabled={
											activeIndex >=
											normalizedViewConfig.view_list
												.length -
												1
										}
										onClick={ () => {
											changeViewConfig( ( current ) =>
												moveActiveView( current, 1 )
											);
											onClose();
										} }
									>
										{ __( 'Move right', 'cortext' ) }
									</MenuItem>
									<MenuItem
										icon="trash"
										isDestructive
										disabled={
											normalizedViewConfig.view_list
												.length <= 1
										}
										onClick={ () => {
											deleteView();
											onClose();
										} }
									>
										{ __( 'Delete', 'cortext' ) }
									</MenuItem>
								</MenuGroup>
							</div>
						) }
					/>
				</>
			) }
		</div>
	);

	return (
		<div className="cortext-collection-view-surface">
			{ saveError ? (
				<Notice
					className="cortext-collection-view-surface__notice"
					status="error"
					isDismissible={ false }
				>
					{ saveError?.message ??
						__( "Couldn't save the views.", 'cortext' ) }
				</Notice>
			) : null }
			{ viewControls }
			<CollectionDataViews
				collectionId={ collectionId }
				view={ activeView }
				viewKey={ activeViewEntry.slug }
				onChangeView={ changeActiveView }
				defaultLayouts={ normalizedViewConfig.default_layouts }
				header={ viewToolbar }
				{ ...dataViewProps }
			/>
		</div>
	);
}
