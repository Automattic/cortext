import {
	closestCenter,
	DndContext,
	DragOverlay,
	PointerSensor,
	useSensor,
	useSensors,
} from '@dnd-kit/core';
import {
	horizontalListSortingStrategy,
	SortableContext,
	useSortable,
} from '@dnd-kit/sortable';
import {
	Button,
	Dropdown,
	MenuGroup,
	MenuItem,
	NavigableMenu,
	TextControl,
} from '@wordpress/components';
import { useInstanceId } from '@wordpress/compose';
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { __, _n, isRTL, sprintf } from '@wordpress/i18n';
import {
	arrowLeft,
	arrowRight,
	chevronDown,
	copy,
	link,
	pencil,
	plus,
	trash,
} from '@wordpress/icons';

import useSortableDrop from '../hooks/useSortableDrop';
import { isComposingEvent } from '../utils/keyboard';
import {
	BOARD_LAYOUT_TYPE,
	layoutChoices,
	layoutIcon,
} from './dataViewLayouts';

// Matches the `$grid-unit-05` gap and the 32px icon buttons of the bar.
const GAP = 4;
const ICON_BUTTON_WIDTH = 32;

function moreLabel( count ) {
	return sprintf(
		/* translators: %d: number of views not shown as tabs */
		_n( '%d more', '%d more', count, 'cortext' ),
		count
	);
}

// A dragged tab slides along the bar, like the tabs it passes.
const alongTheBar = ( { transform } ) => ( { ...transform, y: 0 } );

// The views whose tabs fit in `available` pixels, in their order. When some
// don't fit, room is kept for the "more" button, and the active view always
// keeps its tab.
export function fitTabs( slugs, widths, available, activeSlug, moreWidth ) {
	const total =
		widths.reduce( ( sum, width ) => sum + width, 0 ) +
		GAP * Math.max( slugs.length - 1, 0 );
	if ( total <= available ) {
		return slugs;
	}

	const activeIndex = Math.max( slugs.indexOf( activeSlug ), 0 );
	const room = available - moreWidth - GAP;
	const shown = new Set( [ slugs[ activeIndex ] ] );
	let used = widths[ activeIndex ];
	for ( let index = 0; index < slugs.length; index++ ) {
		if ( index === activeIndex ) {
			continue;
		}
		if ( used + GAP + widths[ index ] > room ) {
			break;
		}
		used += GAP + widths[ index ];
		shown.add( slugs[ index ] );
	}
	return slugs.filter( ( slug ) => shown.has( slug ) );
}

function ViewMenu( {
	canCopyLink,
	canMoveLeft,
	canMoveRight,
	canDelete,
	onStartRename,
	onDuplicate,
	onCopyLink,
	onMove,
	onDelete,
	onClose,
} ) {
	const run = ( action ) => () => {
		action();
		onClose();
	};

	return (
		<NavigableMenu
			className="cortext-collection-view-actions"
			role="menu"
			aria-label={ __( 'View options', 'cortext' ) }
		>
			<MenuGroup>
				<MenuItem icon={ pencil } onClick={ run( onStartRename ) }>
					{ __( 'Rename', 'cortext' ) }
				</MenuItem>
				<MenuItem icon={ copy } onClick={ run( onDuplicate ) }>
					{ __( 'Duplicate', 'cortext' ) }
				</MenuItem>
				{ canCopyLink && (
					<MenuItem icon={ link } onClick={ run( onCopyLink ) }>
						{ __( 'Copy link', 'cortext' ) }
					</MenuItem>
				) }
				<MenuItem
					icon={ isRTL() ? arrowRight : arrowLeft }
					disabled={ ! canMoveLeft }
					onClick={ run( () => onMove( -1 ) ) }
				>
					{ __( 'Move left', 'cortext' ) }
				</MenuItem>
				<MenuItem
					icon={ isRTL() ? arrowLeft : arrowRight }
					disabled={ ! canMoveRight }
					onClick={ run( () => onMove( 1 ) ) }
				>
					{ __( 'Move right', 'cortext' ) }
				</MenuItem>
			</MenuGroup>
			<MenuGroup>
				<MenuItem
					icon={ trash }
					isDestructive
					disabled={ ! canDelete }
					onClick={ run( onDelete ) }
				>
					{ __( 'Delete', 'cortext' ) }
				</MenuItem>
			</MenuGroup>
		</NavigableMenu>
	);
}

function NewViewForm( { canUseBoard, onCreate, onDuplicate, onClose } ) {
	const [ title, setTitle ] = useState( '' );
	const hintId = useInstanceId( NewViewForm, 'cortext-new-view-hint' );
	const create = ( type ) => {
		onCreate( { type, title } );
		onClose();
	};

	return (
		<div className="cortext-collection-view-new">
			<TextControl
				label={ __( 'Name', 'cortext' ) }
				value={ title }
				onChange={ setTitle }
				onKeyDown={ ( event ) => {
					if ( event.key === 'Enter' ) {
						create( 'table' );
					}
				} }
				__next40pxDefaultSize
				__nextHasNoMarginBottom
			/>
			<div
				className="cortext-collection-view-new__layouts"
				role="group"
				aria-label={ __( 'Layout', 'cortext' ) }
			>
				{ layoutChoices().map( ( choice ) => {
					const isUnavailable =
						choice.value === BOARD_LAYOUT_TYPE && ! canUseBoard;
					return (
						<Button
							key={ choice.value }
							className="cortext-collection-view-new__layout"
							icon={ choice.icon }
							disabled={ isUnavailable }
							accessibleWhenDisabled
							aria-describedby={
								isUnavailable ? hintId : undefined
							}
							onClick={ () => create( choice.value ) }
						>
							{ choice.label }
						</Button>
					);
				} ) }
			</div>
			{ ! canUseBoard && (
				<p id={ hintId } className="cortext-collection-view-new__hint">
					{ __(
						'A board needs a Status, Select or Multi-select property.',
						'cortext'
					) }
				</p>
			) }
			<MenuGroup>
				<MenuItem
					icon={ copy }
					onClick={ () => {
						onDuplicate();
						onClose();
					} }
				>
					{ __( 'Duplicate this view', 'cortext' ) }
				</MenuItem>
			</MenuGroup>
		</div>
	);
}

// Renames a view in place of its tab, like a document in the sidebar: Enter or
// leaving the field saves, Escape keeps the old name.
function ViewTabRename( { entry, onDone } ) {
	const [ title, setTitle ] = useState( entry.title );
	const wrapperRef = useRef( null );
	const isDoneRef = useRef( false );

	useEffect( () => {
		const input = wrapperRef.current?.querySelector( 'input' );
		input?.focus();
		input?.select();
	}, [] );

	const finish = ( nextTitle ) => {
		if ( isDoneRef.current ) {
			return;
		}
		isDoneRef.current = true;
		onDone( nextTitle );
	};

	return (
		<div
			ref={ wrapperRef }
			className="cortext-collection-view-bar__tab-wrapper cortext-collection-view-bar__rename"
		>
			<TextControl
				label={ __( 'View name', 'cortext' ) }
				hideLabelFromVision
				size="compact"
				value={ title }
				onChange={ setTitle }
				onBlur={ () => finish( title ) }
				onKeyDown={ ( event ) => {
					// Keep the tab bar's arrow keys and dragging out of the field.
					event.stopPropagation();
					if ( isComposingEvent( event ) ) {
						return;
					}
					if ( event.key === 'Enter' ) {
						event.preventDefault();
						finish( title );
					} else if ( event.key === 'Escape' ) {
						event.preventDefault();
						finish( null );
					}
				} }
				onPointerDown={ ( event ) => event.stopPropagation() }
				__nextHasNoMarginBottom
			/>
		</div>
	);
}

function ViewTab( {
	entry,
	isActive,
	isMenuOpen,
	isReadOnly,
	isRenaming,
	onRenameDone,
	setTabRef,
	onClick,
	onContextMenu,
	onKeyDown,
	onMenuToggle,
	renderMenu,
} ) {
	const { listeners, setNodeRef, transform, transition, isDragging } =
		useSortable( { id: entry.slug, disabled: isReadOnly } );
	const setRef = useCallback(
		( node ) => {
			setNodeRef( node );
			setTabRef( entry.slug, node );
		},
		[ entry.slug, setNodeRef, setTabRef ]
	);

	if ( isRenaming ) {
		return <ViewTabRename entry={ entry } onDone={ onRenameDone } />;
	}

	return (
		<Dropdown
			className="cortext-collection-view-bar__tab-wrapper"
			contentClassName="cortext-collection-view-actions-popover"
			popoverProps={ { placement: 'bottom-start' } }
			open={ isActive && isMenuOpen }
			onToggle={ onMenuToggle }
			renderToggle={ () => (
				<Button
					ref={ setRef }
					{ ...listeners }
					className={
						'cortext-collection-view-bar__tab' +
						// Not `is-dragging`: the block editor fades anything
						// with that class in the canvas to 10%.
						( isDragging ? ' cortext-drop-placeholder' : '' )
					}
					role="tab"
					aria-selected={ isActive }
					aria-haspopup={
						isActive && ! isReadOnly ? 'menu' : undefined
					}
					aria-expanded={
						isActive && ! isReadOnly ? isMenuOpen : undefined
					}
					tabIndex={ isActive ? 0 : -1 }
					icon={ layoutIcon( entry.view.type ) }
					style={ {
						transform: transform
							? `translate3d(${ transform.x }px, 0, 0)`
							: undefined,
						transition,
					} }
					onClick={ () => onClick( entry.slug ) }
					onContextMenu={ ( event ) =>
						onContextMenu( event, entry.slug )
					}
					onKeyDown={ ( event ) => onKeyDown( event, entry.slug ) }
				>
					<span className="cortext-collection-view-bar__tab-label">
						{ entry.title }
					</span>
				</Button>
			) }
			renderContent={ renderMenu }
		/>
	);
}

// The lifted copy of a dragged tab. The tab stays in the bar as the place it
// will land on.
function ViewTabCopy( { entry, isActive } ) {
	return (
		<div
			className="cortext-drag-lift cortext-drag-lift--chip cortext-collection-view-bar__tab-copy"
			aria-hidden="true"
			inert=""
		>
			<Button
				className="cortext-collection-view-bar__tab"
				role="tab"
				aria-selected={ isActive }
				tabIndex={ -1 }
				icon={ layoutIcon( entry.view.type ) }
			>
				<span className="cortext-collection-view-bar__tab-label">
					{ entry.title }
				</span>
			</Button>
		</div>
	);
}

// The views of a collection as tabs. Clicking the open view, or right-clicking
// any view, opens its menu; "+" adds a view with the layout picked. Tabs that
// don't fit go into a "more" menu.
//
// DataViews starts again for each view, and takes these tabs with it, so
// `nextTabRef` lives in the parent: it says which tab takes the focus once its
// view is on screen, and whether its menu opens.
export default function CollectionViewTabs( {
	viewList,
	activeSlug,
	nextTabRef,
	isReadOnly,
	canCopyLink,
	canUseBoard,
	onSelect,
	onCreate,
	onDuplicate,
	onRename,
	onMove,
	onDelete,
	onCopyLink,
} ) {
	const [ isMenuOpen, setIsMenuOpen ] = useState( false );
	const [ renamingSlug, setRenamingSlug ] = useState( null );
	const barRef = useRef( null );
	const measureRef = useRef( null );
	const tabRefs = useRef( new Map() );
	const isDraggingRef = useRef( false );
	const [ barWidth, setBarWidth ] = useState( 0 );
	const [ tabWidths, setTabWidths ] = useState( [] );

	const slugs = viewList.map( ( entry ) => entry.slug );
	const activeIndex = slugs.indexOf( activeSlug );
	const tabsKey = viewList
		.map( ( entry ) => `${ entry.view.type }:${ entry.title }` )
		.join( '\n' );

	const setTabRef = useCallback( ( slug, node ) => {
		if ( node ) {
			tabRefs.current.set( slug, node );
		} else {
			tabRefs.current.delete( slug );
		}
	}, [] );

	// Reads the bar's width and, from the hidden copies, each tab's and the
	// "more" button's (the last copy). They change with the titles, and also
	// when the canvas first shows or its styles load, so a size change on
	// either measures again.
	const measure = useCallback( () => {
		const bar = barRef.current;
		if ( ! bar ) {
			return;
		}
		setBarWidth( bar.clientWidth );
		const widths = Array.from(
			measureRef.current?.children ?? [],
			( child ) => child.offsetWidth
		);
		setTabWidths( ( current ) =>
			current.join() === widths.join() ? current : widths
		);
	}, [] );

	useEffect( () => {
		const bar = barRef.current;
		const ResizeObserver = bar?.ownerDocument?.defaultView?.ResizeObserver;
		if ( ! ResizeObserver ) {
			return undefined;
		}
		const observer = new ResizeObserver( measure );
		observer.observe( bar );
		observer.observe( measureRef.current );
		return () => observer.disconnect();
	}, [ measure ] );

	useLayoutEffect( measure, [ measure, tabsKey ] );

	// Arrow keys move to another view; once it's on screen, its tab takes the
	// focus, even if it was in the "more" menu before.
	const arriveAtTab = useCallback( () => {
		const next = nextTabRef.current;
		if ( next?.slug !== activeSlug ) {
			return;
		}
		nextTabRef.current = null;
		tabRefs.current.get( activeSlug )?.focus();
		if ( next.opensMenu ) {
			setIsMenuOpen( true );
		}
	}, [ activeSlug, nextTabRef ] );
	useEffect( arriveAtTab, [ arriveAtTab ] );

	const controlsWidth = isReadOnly ? 0 : ICON_BUTTON_WIDTH + GAP;
	// Before the bar has a width (or where nothing is laid out), every tab
	// shows.
	const shownSlugs =
		barWidth > 0 && tabWidths.length === slugs.length + 1
			? fitTabs(
					slugs,
					tabWidths.slice( 0, -1 ),
					barWidth - controlsWidth,
					activeSlug,
					tabWidths[ slugs.length ]
			  )
			: slugs;
	const shownSet = new Set( shownSlugs );
	const hiddenViews = viewList.filter(
		( entry ) => ! shownSet.has( entry.slug )
	);

	const selectAndFocus = ( slug ) => {
		if ( slug === activeSlug ) {
			tabRefs.current.get( slug )?.focus();
			return;
		}
		nextTabRef.current = { slug };
		onSelect( slug );
	};

	const onTabClick = ( slug ) => {
		if ( isDraggingRef.current ) {
			return;
		}
		if ( slug !== activeSlug ) {
			setIsMenuOpen( false );
			selectAndFocus( slug );
			return;
		}
		if ( ! isReadOnly ) {
			setIsMenuOpen( ( open ) => ! open );
		}
	};

	const onTabContextMenu = ( event, slug ) => {
		if ( isReadOnly ) {
			return;
		}
		event.preventDefault();
		if ( slug === activeSlug ) {
			setIsMenuOpen( true );
			return;
		}
		nextTabRef.current = { slug, opensMenu: true };
		onSelect( slug );
	};

	const onTabKeyDown = ( event, slug ) => {
		const index = slugs.indexOf( slug );
		const forward = isRTL() ? 'ArrowLeft' : 'ArrowRight';
		const backward = isRTL() ? 'ArrowRight' : 'ArrowLeft';
		let next = null;
		if ( event.key === forward ) {
			next = slugs[ ( index + 1 ) % slugs.length ];
		} else if ( event.key === backward ) {
			next = slugs[ ( index - 1 + slugs.length ) % slugs.length ];
		} else if ( event.key === 'Home' ) {
			next = slugs[ 0 ];
		} else if ( event.key === 'End' ) {
			next = slugs[ slugs.length - 1 ];
		} else if (
			! isReadOnly &&
			slug === activeSlug &&
			( event.key === 'ContextMenu' ||
				( event.shiftKey && event.key === 'F10' ) )
		) {
			event.preventDefault();
			setIsMenuOpen( true );
			return;
		}
		if ( next ) {
			event.preventDefault();
			setIsMenuOpen( false );
			selectAndFocus( next );
		}
	};

	const sensors = useSensors(
		useSensor( PointerSensor, { activationConstraint: { distance: 5 } } )
	);
	// Views by name, for screen readers.
	const labels = useMemo(
		() =>
			new Map( viewList.map( ( entry ) => [ entry.slug, entry.title ] ) ),
		[ viewList ]
	);
	const {
		draggedId: draggedSlug,
		dropAnimation,
		accessibility,
		...drag
	} = useSortableDrop( {
		labels,
		onMove: ( { active, over } ) =>
			onMove( active.id, slugs.indexOf( over.id ) ),
		getOwnerWindow: () => barRef.current?.ownerDocument?.defaultView,
	} );
	const onDragStart = ( event ) => {
		drag.onDragStart( event );
		isDraggingRef.current = true;
		setIsMenuOpen( false );
	};
	// The click that ends a drag must not open the menu.
	const afterDrag = ( handler ) => ( event ) => {
		handler( event );
		setTimeout( () => {
			isDraggingRef.current = false;
		} );
	};
	const onDragCancel = afterDrag( drag.onDragCancel );
	const onDragEnd = afterDrag( drag.onDragEnd );
	const draggedEntry = viewList.find(
		( entry ) => entry.slug === draggedSlug
	);

	const activeEntry = viewList[ activeIndex ] ?? viewList[ 0 ];
	const finishRename = ( slug, title ) => {
		setRenamingSlug( null );
		const entry = viewList.find( ( candidate ) => candidate.slug === slug );
		if ( title !== null && title.trim() && title.trim() !== entry?.title ) {
			onRename( title );
		}
		// The tab comes back in place of the field; give it the focus.
		nextTabRef.current = { slug };
	};
	useEffect( () => {
		if ( renamingSlug === null ) {
			arriveAtTab();
		}
	}, [ renamingSlug, arriveAtTab ] );
	const renderMenu = ( { onClose } ) => (
		<ViewMenu
			canCopyLink={ canCopyLink }
			canMoveLeft={ activeIndex > 0 }
			canMoveRight={ activeIndex < slugs.length - 1 }
			canDelete={ slugs.length > 1 }
			onStartRename={ () => setRenamingSlug( activeEntry.slug ) }
			onDuplicate={ onDuplicate }
			onCopyLink={ onCopyLink }
			onMove={ ( direction ) =>
				onMove( activeEntry.slug, activeIndex + direction )
			}
			onDelete={ onDelete }
			onClose={ onClose }
		/>
	);

	return (
		<div
			ref={ barRef }
			className="cortext-collection-view-bar cortext-collection-view-toolbar"
		>
			<div className="cortext-collection-view-bar__measure-box">
				<div
					ref={ measureRef }
					className="cortext-collection-view-bar__measure"
					aria-hidden="true"
					inert=""
				>
					{ viewList.map( ( entry ) => (
						<Button
							key={ entry.slug }
							className="cortext-collection-view-bar__tab"
							icon={ layoutIcon( entry.view.type ) }
							tabIndex={ -1 }
						>
							<span className="cortext-collection-view-bar__tab-label">
								{ entry.title }
							</span>
						</Button>
					) ) }
					<Button
						className="cortext-collection-view-bar__more"
						icon={ chevronDown }
						iconPosition="right"
						tabIndex={ -1 }
					>
						{ moreLabel( viewList.length ) }
					</Button>
				</div>
			</div>
			<DndContext
				sensors={ sensors }
				accessibility={ accessibility }
				collisionDetection={ closestCenter }
				onDragStart={ onDragStart }
				onDragCancel={ onDragCancel }
				onDragEnd={ onDragEnd }
			>
				<SortableContext
					items={ shownSlugs }
					strategy={ horizontalListSortingStrategy }
				>
					<div
						className="cortext-collection-view-bar__tabs"
						role="tablist"
						aria-label={ __( 'Views', 'cortext' ) }
					>
						{ viewList
							.filter( ( entry ) => shownSet.has( entry.slug ) )
							.map( ( entry ) => (
								<ViewTab
									key={ entry.slug }
									entry={ entry }
									isActive={ entry.slug === activeSlug }
									isMenuOpen={ isMenuOpen }
									isReadOnly={ isReadOnly }
									isRenaming={ entry.slug === renamingSlug }
									onRenameDone={ ( title ) =>
										finishRename( entry.slug, title )
									}
									setTabRef={ setTabRef }
									onClick={ onTabClick }
									onContextMenu={ onTabContextMenu }
									onKeyDown={ onTabKeyDown }
									onMenuToggle={ setIsMenuOpen }
									renderMenu={ renderMenu }
								/>
							) ) }
					</div>
				</SortableContext>
				<DragOverlay
					dropAnimation={ dropAnimation }
					modifiers={ [ alongTheBar ] }
				>
					{ draggedEntry ? (
						<ViewTabCopy
							entry={ draggedEntry }
							isActive={ draggedEntry.slug === activeSlug }
						/>
					) : null }
				</DragOverlay>
			</DndContext>
			{ hiddenViews.length > 0 && (
				<Dropdown
					contentClassName="cortext-collection-view-more-popover"
					popoverProps={ { placement: 'bottom-start' } }
					renderToggle={ ( { isOpen, onToggle } ) => (
						<Button
							className="cortext-collection-view-bar__more"
							icon={ chevronDown }
							iconPosition="right"
							onClick={ onToggle }
							aria-expanded={ isOpen }
						>
							{ moreLabel( hiddenViews.length ) }
						</Button>
					) }
					renderContent={ ( { onClose } ) => (
						<NavigableMenu
							role="menu"
							aria-label={ __( 'Views', 'cortext' ) }
						>
							<MenuGroup label={ __( 'Views', 'cortext' ) }>
								{ hiddenViews.map( ( entry ) => (
									<MenuItem
										key={ entry.slug }
										icon={ layoutIcon( entry.view.type ) }
										iconPosition="left"
										onClick={ () => {
											nextTabRef.current = {
												slug: entry.slug,
											};
											onSelect( entry.slug );
											onClose();
										} }
									>
										{ entry.title }
									</MenuItem>
								) ) }
							</MenuGroup>
						</NavigableMenu>
					) }
				/>
			) }
			{ ! isReadOnly && (
				<Dropdown
					contentClassName="cortext-collection-view-new-popover"
					popoverProps={ { placement: 'bottom-start' } }
					renderToggle={ ( { isOpen, onToggle } ) => (
						<Button
							className="cortext-collection-view-bar__icon"
							icon={ plus }
							label={ __( 'New view', 'cortext' ) }
							onClick={ onToggle }
							aria-expanded={ isOpen }
						/>
					) }
					renderContent={ ( { onClose } ) => (
						<NewViewForm
							canUseBoard={ canUseBoard }
							onCreate={ onCreate }
							onDuplicate={ onDuplicate }
							onClose={ onClose }
						/>
					) }
				/>
			) }
		</div>
	);
}
