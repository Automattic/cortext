import { Notice } from '@wordpress/components';
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { useDispatch } from '@wordpress/data';
import { __, sprintf } from '@wordpress/i18n';
import { store as noticesStore } from '@wordpress/notices';

import useActiveViewSlug, { viewUrl } from '../hooks/useActiveViewSlug';
import { isBoardGroupField } from './board/boardColumns';
import CollectionDataViews from './CollectionDataViews';
import CollectionViewTabs from './CollectionViewTabs';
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
	moveView,
	normalizeViewConfig,
	normalizeViewConfigForFields,
	prepareViewConfigForStorage,
	renameActiveView,
	replaceView,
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
	// What became of the changes made here when the views had been saved
	// somewhere else in the meantime.
	merge = null,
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

	const nextTabRef = useRef( null );
	const activeSlugRef = useRef( activeSlug );
	activeSlugRef.current = activeSlug;

	// `update` receives the latest config and returns the next one. Only a
	// change to the views themselves is saved; picking another view isn't.
	// Until someone picks a view the first one shows, so a change of order
	// keeps the one on screen picked rather than showing the new first.
	const changeViewConfig = useCallback(
		( update, options ) => {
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
				onChangeViewConfig?.(
					prepareViewConfigForStorage( next ),
					options
				);
			}
		},
		[ onChangeViewConfig, selectSlug ]
	);

	// Selecting a different view (tab, duplicate, delete, move) goes through
	// changeViewConfig and never touches runtimeViewState, so reset the
	// page to the stored view's default when the active view changes.
	useEffect( () => {
		setRuntimeViewState( getViewRuntimeState( storedActiveView ) );
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ activeViewEntry.slug ] );

	// Adding, duplicating, deleting or restoring a view opens another one, which
	// starts the tabs again. Its tab takes the focus, so the keyboard keeps its place.
	const openAnotherView = useCallback(
		( update ) => {
			changeViewConfig( update );
			nextTabRef.current = {
				slug: latestViewConfigRef.current.active_view,
			};
		},
		[ changeViewConfig ]
	);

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

		changeViewConfig(
			( current ) =>
				normalizeViewConfigForFields( current, fieldIds, {
					ensureTitle: false,
					fields: availableFields,
				} ),
			{ automatic: true }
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
		( nextView, options ) => {
			setRuntimeViewState( getViewRuntimeState( nextView ) );
			changeViewConfig(
				( current ) => updateActiveView( current, nextView ),
				options
			);
		},
		[ changeViewConfig ]
	);
	const {
		createErrorNotice,
		createSuccessNotice,
		createWarningNotice,
		removeNotice,
	} = useDispatch( noticesStore );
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
		openAnotherView( deleteActiveView );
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
							openAnotherView( ( latest ) =>
								restoreView( latest, deleted, index )
							),
					},
				],
			}
		);
	}, [ createSuccessNotice, openAnotherView ] );
	useEffect( () => {
		if ( ! merge ) {
			return;
		}
		// The view on screen was added here under a slug that is taken now.
		const slug = merge.renamed[ activeSlugRef.current ];
		if ( slug ) {
			selectSlug( slug );
		}
		merge.overwritten.forEach( ( other ) =>
			createWarningNotice(
				sprintf(
					/* translators: %s: view name */
					__(
						'“%s” was also changed somewhere else. Your version was kept.',
						'cortext'
					),
					other.title
				),
				{
					id: `cortext-collection-view-merged-${ other.slug }`,
					type: 'snackbar',
					explicitDismiss: true,
					actions: [
						{
							label: __( 'Use the other version', 'cortext' ),
							onClick: () =>
								changeViewConfig( ( latest ) =>
									replaceView( latest, other )
								),
						},
					],
				}
			)
		);
		merge.restored.forEach( ( { title } ) =>
			createWarningNotice(
				sprintf(
					/* translators: %s: view name */
					__(
						'“%s” was deleted somewhere else. Your change brought it back.',
						'cortext'
					),
					title
				),
				{ type: 'snackbar' }
			)
		);
		if ( merge.kept.length ) {
			removeNotice( 'cortext-collection-view-deleted' );
		}
		merge.kept.forEach( ( { title } ) =>
			createWarningNotice(
				sprintf(
					/* translators: %s: view name */
					__(
						'“%s” wasn’t deleted because it changed somewhere else.',
						'cortext'
					),
					title
				),
				{ type: 'snackbar' }
			)
		);
		// Only a new merge has something to tell.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ merge ] );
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
		<CollectionViewTabs
			viewList={ normalizedViewConfig.view_list }
			activeSlug={ activeViewEntry.slug }
			nextTabRef={ nextTabRef }
			isReadOnly={ isReadOnly }
			canCopyLink={ viewInUrl }
			canUseBoard={ availableFields.some( isBoardGroupField ) }
			onSelect={ ( slug ) =>
				changeViewConfig( ( current ) =>
					setActiveView( current, slug )
				)
			}
			onCreate={ ( options ) =>
				openAnotherView( ( current ) =>
					addNamedView( current, options )
				)
			}
			onDuplicate={ () => openAnotherView( duplicateActiveView ) }
			onRename={ ( title ) =>
				changeViewConfig( ( current ) =>
					renameActiveView( current, title )
				)
			}
			onMove={ ( slug, to ) =>
				changeViewConfig( ( current ) => moveView( current, slug, to ) )
			}
			onDelete={ deleteView }
			onCopyLink={ copyViewLink }
		/>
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
