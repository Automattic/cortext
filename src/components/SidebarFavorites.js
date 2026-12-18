import { __, sprintf } from '@wordpress/i18n';
import { Button } from '@wordpress/components';
import { useEntityRecord } from '@wordpress/core-data';
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { starFilled } from '@wordpress/icons';
import {
	DndContext,
	DragOverlay,
	KeyboardSensor,
	PointerSensor,
	closestCenter,
	useSensor,
	useSensors,
} from '@dnd-kit/core';
import {
	SortableContext,
	arrayMove,
	sortableKeyboardCoordinates,
	useSortable,
	verticalListSortingStrategy,
} from '@dnd-kit/sortable';

import { SidebarListSkeleton } from './Skeleton';
import {
	documentTitle,
	documentUri,
	favoriteKey,
	filterFavoritesByDeletedIds,
	useDocumentRecord,
} from '../documents';
import useDelayedFlag, {
	SKELETON_MIN_VISIBLE_MS,
} from '../hooks/useDelayedFlag';
import { useSurfaceFocusIntent } from './SurfaceFocusContext';
import { DOCUMENT_POST_TYPE } from '../collections';
import { whenViewTransitionsSettled } from '../hooks/viewTransition';
import useDropLanding from '../hooks/useDropLanding';
import dragAnnouncements from './dragAnnouncements';
import { DROP_MOVE_DURATION, DROP_RETURN_DURATION } from './dropLanding';

const FAVORITE_ADD_ANIMATION_MS = 220;
const FAVORITE_REMOVE_ANIMATION_MS = 150;

function transformToString( transform ) {
	if ( ! transform ) {
		return undefined;
	}
	const { x = 0, y = 0, scaleX = 1, scaleY = 1 } = transform;
	return `translate3d(${ x }px, ${ y }px, 0) scaleX(${ scaleX }) scaleY(${ scaleY })`;
}

export function moveFavorite( favorites, activeId, overId ) {
	if ( ! overId || activeId === overId ) {
		return favorites;
	}

	const from = favorites.findIndex( ( favorite ) => {
		return favoriteKey( favorite ) === activeId;
	} );
	const to = favorites.findIndex( ( favorite ) => {
		return favoriteKey( favorite ) === overId;
	} );

	if ( from < 0 || to < 0 ) {
		return favorites;
	}

	return arrayMove( favorites, from, to );
}

export function resolveFavoriteItems( favorites, pages, collections ) {
	// Lookup by id since favorites no longer carry a kind tag. Pages and
	// collections both live in `crtxt_document`, so ids do not collide.
	const recordsById = new Map();
	( pages ?? [] ).forEach( ( page ) => recordsById.set( page.id, page ) );
	( collections ?? [] ).forEach( ( collection ) =>
		recordsById.set( collection.id, collection )
	);

	return favorites
		.map( ( favorite ) => {
			const id = Number( favorite.id );
			const record = recordsById.get( id );

			if ( ! record && ! favorite.path ) {
				return null;
			}

			const key = favoriteKey( favorite );
			return {
				...favorite,
				id,
				key,
				sortableId: key,
				record,
				title: documentTitle( record ?? favorite ),
				path: ( record && documentUri( record ) ) || favorite.path,
				icon:
					record?.meta?.cortext_document_icon ?? favorite.icon ?? '',
			};
		} )
		.filter( Boolean );
}

function mergeDisplayFavorites( currentDisplay, nextFavorites, removingKeys ) {
	const nextByKey = new Map(
		nextFavorites.map( ( favorite ) => [
			favoriteKey( favorite ),
			favorite,
		] )
	);
	const seen = new Set();
	const merged = [];

	currentDisplay.forEach( ( favorite ) => {
		const key = favoriteKey( favorite );
		if ( nextByKey.has( key ) ) {
			merged.push( nextByKey.get( key ) );
			seen.add( key );
		} else if ( removingKeys.has( key ) ) {
			merged.push( favorite );
			seen.add( key );
		}
	} );

	nextFavorites.forEach( ( favorite ) => {
		const key = favoriteKey( favorite );
		if ( ! seen.has( key ) ) {
			merged.push( favorite );
		}
	} );

	return merged;
}

// Favorites wire shape only carries id/title/path/icon. Capability checks
// need `meta.cortext_fields` / `crtxt_trait`, so the document record loads at
// render time when the sidebar lists did not already supply one. Pages and
// collections come pre-loaded from the sidebar tree; rows fall through to a
// per-item fetch (cached after the first load).
function useFavoriteIcon( item ) {
	const { record: fetched } = useEntityRecord(
		'postType',
		DOCUMENT_POST_TYPE,
		item.record ? 0 : item.id || 0
	);
	const record = item.record ?? fetched;
	const merged = record ? { ...item, ...record } : item;
	return useDocumentRecord( merged ).listIcon;
}

// The copy of a favorite that follows the pointer or the keyboard.
function FavoriteDragCopy( { item } ) {
	const listIcon = useFavoriteIcon( item );
	return (
		<div className="cortext-drag-lift cortext-sidebar__drag-lift">
			<div className="cortext-sidebar__row cortext-sidebar__drag-copy">
				<span
					className="cortext-sidebar__favorite-icon"
					aria-hidden="true"
				>
					{ listIcon?.() }
				</span>
				<span className="cortext-sidebar__favorite-title">
					{ item.title }
				</span>
			</div>
		</div>
	);
}

function SortableFavoriteRow( { item, isDisabled, onSelect, onRemove } ) {
	const { requestFromActivation } = useSurfaceFocusIntent();
	const listIcon = useFavoriteIcon( item );
	const {
		attributes,
		listeners,
		setActivatorNodeRef,
		setNodeRef,
		transform,
		transition,
		isDragging,
	} = useSortable( { id: item.sortableId } );
	const rowRef = useRef( null );
	const wasDraggingRef = useRef( false );
	// Only a key pressed on the row itself picks it up: Enter or Space on
	// its title or star still does what that button does.
	const setRowRef = useCallback(
		( node ) => {
			rowRef.current = node;
			setNodeRef( node );
			setActivatorNodeRef( node );
		},
		[ setNodeRef, setActivatorNodeRef ]
	);
	const rowClasses = [ 'cortext-sidebar__row' ];
	if ( isDragging ) {
		rowClasses.push( 'is-dragging', 'cortext-drop-placeholder' );
	}

	// A drag started on the title leaves it focused, which would keep the
	// row painted. A keyboard drag keeps the focus on the row itself.
	useEffect( () => {
		if ( wasDraggingRef.current && ! isDragging ) {
			const activeElement = rowRef.current?.ownerDocument?.activeElement;
			if (
				activeElement &&
				activeElement !== rowRef.current &&
				rowRef.current?.contains( activeElement ) &&
				typeof activeElement.blur === 'function'
			) {
				activeElement.blur();
			}
		}
		wasDraggingRef.current = isDragging;
	}, [ isDragging ] );

	return (
		<li
			className={
				'cortext-sidebar__node cortext-sidebar__favorite-row' +
				( item.isAdded ? ' is-added' : '' ) +
				( item.isRemoving ? ' is-removing' : '' )
			}
			data-favorite-key={ item.sortableId }
		>
			<div
				ref={ setRowRef }
				className={ rowClasses.join( ' ' ) }
				style={ {
					transform: transformToString( transform ),
					transition,
				} }
				{ ...attributes }
				{ ...listeners }
			>
				<span
					className="cortext-sidebar__favorite-icon"
					aria-hidden="true"
				>
					{ listIcon?.() }
				</span>
				<button
					type="button"
					className="cortext-sidebar__favorite-title"
					onClick={ ( event ) => {
						requestFromActivation( event, item.id );
						const isMouseClick = event.detail > 0;
						if ( ! isMouseClick ) {
							onSelect( item );
							return;
						}
						const button = event.currentTarget;
						if ( onSelect( item ) ) {
							// Hold focus through the canvas view transition
							// so :focus-within keeps the row painted (the
							// ::view-transition overlay briefly suspends
							// :hover hit-testing on the sidebar, which would
							// otherwise flicker). Blur once the transition
							// finishes so the row doesn't stay highlighted.
							whenViewTransitionsSettled().then( () =>
								button.blur()
							);
						} else {
							// No navigation (clicked the active favorite).
							// Drop focus right away so the row doesn't sit
							// in :focus-within state.
							button.blur();
						}
					} }
				>
					{ item.title }
				</button>
				<Button
					className="cortext-sidebar__favorite-toggle is-favorite"
					icon={ starFilled }
					size="small"
					disabled={ isDisabled }
					label={ sprintf(
						/* translators: %s: favorite title */
						__( 'Remove %s from favorites', 'cortext' ),
						item.title
					) }
					onPointerDown={ ( event ) => event.stopPropagation() }
					onClick={ () => onRemove( item ) }
					aria-pressed
				/>
			</div>
		</li>
	);
}

export default function SidebarFavorites( {
	favorites,
	hiddenDocumentIds,
	pages,
	collections,
	isResolving,
	isResolvingItems,
	isDisabled,
	onSelect,
	onRemove,
	onReorder,
} ) {
	const visibleFavorites = useMemo(
		() => filterFavoritesByDeletedIds( favorites, hiddenDocumentIds ),
		[ favorites, hiddenDocumentIds ]
	);
	const [ displayFavorites, setDisplayFavorites ] =
		useState( visibleFavorites );
	const [ addedKeys, setAddedKeys ] = useState( () => new Set() );
	const [ removingKeys, setRemovingKeys ] = useState( () => new Set() );
	const previousKeysRef = useRef( null );
	const latestFavoritesRef = useRef( visibleFavorites );
	const removingKeysRef = useRef( new Set() );
	const hasCompletedInitialLoadRef = useRef( ! isResolving );
	const timersRef = useRef( [] );

	// Before paint, so the list never shows a frame behind what has loaded.
	useLayoutEffect( () => {
		latestFavoritesRef.current = visibleFavorites;
		const currentKeys = new Set(
			visibleFavorites.map( ( favorite ) => favoriteKey( favorite ) )
		);
		const previousKeys = previousKeysRef.current;
		previousKeysRef.current = currentKeys;
		const canAnimateChanges = hasCompletedInitialLoadRef.current;

		if ( ! previousKeys ) {
			setDisplayFavorites( visibleFavorites );
			if ( ! isResolving ) {
				hasCompletedInitialLoadRef.current = true;
			}
			return;
		}

		const nextAdded = new Set(
			[ ...currentKeys ].filter( ( key ) => ! previousKeys.has( key ) )
		);
		const nextRemoved = new Set(
			[ ...previousKeys ].filter( ( key ) => ! currentKeys.has( key ) )
		);
		const nextRemovingKeys = new Set( removingKeysRef.current );
		nextAdded.forEach( ( key ) => nextRemovingKeys.delete( key ) );
		nextRemoved.forEach( ( key ) => nextRemovingKeys.add( key ) );

		if ( canAnimateChanges && nextAdded.size > 0 ) {
			setAddedKeys( nextAdded );
			const timer = setTimeout( () => {
				setAddedKeys( ( keys ) => {
					const next = new Set( keys );
					nextAdded.forEach( ( key ) => next.delete( key ) );
					return next;
				} );
			}, FAVORITE_ADD_ANIMATION_MS );
			timersRef.current.push( timer );
		}

		if ( nextAdded.size > 0 || nextRemoved.size > 0 ) {
			removingKeysRef.current = nextRemovingKeys;
			setRemovingKeys( nextRemovingKeys );
			setDisplayFavorites( ( current ) =>
				mergeDisplayFavorites(
					current,
					visibleFavorites,
					nextRemovingKeys
				)
			);
		} else {
			setDisplayFavorites( visibleFavorites );
		}

		if ( nextRemoved.size > 0 ) {
			const timer = setTimeout( () => {
				const next = new Set( removingKeysRef.current );
				nextRemoved.forEach( ( key ) => next.delete( key ) );
				removingKeysRef.current = next;
				setRemovingKeys( next );
				setDisplayFavorites( ( current ) =>
					mergeDisplayFavorites(
						current,
						latestFavoritesRef.current,
						next
					)
				);
			}, FAVORITE_REMOVE_ANIMATION_MS );
			timersRef.current.push( timer );
		}

		if ( ! isResolving ) {
			hasCompletedInitialLoadRef.current = true;
		}
	}, [ isResolving, visibleFavorites ] );

	const items = useMemo(
		() => resolveFavoriteItems( displayFavorites, pages, collections ),
		[ displayFavorites, pages, collections ]
	);
	const sortableIds = useMemo(
		() => items.map( ( item ) => item.sortableId ),
		[ items ]
	);
	const sensors = useSensors(
		useSensor( PointerSensor, { activationConstraint: { distance: 5 } } ),
		useSensor( KeyboardSensor, {
			coordinateGetter: sortableKeyboardCoordinates,
		} )
	);
	const { dropAnimation, prepareLanding, finishLanding } = useDropLanding();
	const [ activeKey, setActiveKey ] = useState( null );
	const activeItem = activeKey
		? items.find( ( item ) => item.sortableId === activeKey )
		: null;
	// Favorites by name, for screen readers.
	const accessibility = useMemo( () => {
		const titles = new Map(
			items.map( ( item ) => [ item.sortableId, item.title ] )
		);
		return {
			announcements: dragAnnouncements( ( item ) =>
				titles.get( item.id )
			),
		};
	}, [ items ] );

	useEffect( () => {
		return () => {
			timersRef.current.forEach( clearTimeout );
			timersRef.current = [];
		};
	}, [] );

	const handleDragStart = ( { active } ) => {
		finishLanding();
		setActiveKey( String( active.id ) );
	};

	const handleDragEnd = ( { active, over } ) => {
		setActiveKey( null );
		const next = isDisabled
			? favorites
			: moveFavorite(
					favorites,
					String( active.id ),
					over ? String( over.id ) : null
			  );
		prepareLanding( null, {
			duration:
				next === favorites ? DROP_RETURN_DURATION : DROP_MOVE_DURATION,
		} );
		if ( next !== favorites ) {
			onReorder( next );
		}
	};

	const handleDragCancel = () => {
		setActiveKey( null );
		prepareLanding( null, { duration: DROP_RETURN_DURATION } );
	};

	const requestRemove = ( item ) => {
		if ( isDisabled ) {
			return;
		}
		onRemove( item );
	};
	const hasFavorites = visibleFavorites.length > 0;
	const isLoading =
		isResolving ||
		( hasFavorites && isResolvingItems && items.length === 0 );
	const showSkeleton = useDelayedFlag(
		isLoading,
		120,
		SKELETON_MIN_VISIBLE_MS
	);
	const isEmpty = ! isLoading && ! hasFavorites;

	return (
		<div className="cortext-sidebar__favorites">
			{ isLoading && showSkeleton ? (
				<SidebarListSkeleton
					itemCount={ visibleFavorites.length || 3 }
				/>
			) : null }
			{ isEmpty ? (
				<p className="cortext-sidebar__empty cortext-sidebar__empty--inline">
					{ __(
						'Use “Add to favorites” on any document to keep it here.',
						'cortext'
					) }
				</p>
			) : null }
			{ items.length > 0 ? (
				<DndContext
					sensors={ sensors }
					accessibility={ accessibility }
					collisionDetection={ closestCenter }
					onDragStart={ handleDragStart }
					onDragEnd={ handleDragEnd }
					onDragCancel={ handleDragCancel }
				>
					<SortableContext
						items={ sortableIds }
						strategy={ verticalListSortingStrategy }
					>
						<ul className="cortext-sidebar__list">
							{ items.map( ( item ) => (
								<SortableFavoriteRow
									key={ item.key }
									item={ {
										...item,
										isAdded: addedKeys.has(
											item.sortableId
										),
										isRemoving: removingKeys.has(
											item.sortableId
										),
									} }
									isDisabled={ isDisabled }
									onSelect={ onSelect }
									onRemove={ requestRemove }
								/>
							) ) }
						</ul>
					</SortableContext>
					<DragOverlay dropAnimation={ dropAnimation }>
						{ activeItem ? (
							<FavoriteDragCopy item={ activeItem } />
						) : null }
					</DragOverlay>
				</DndContext>
			) : null }
		</div>
	);
}
