import { useDispatch } from '@wordpress/data';
import {
	createPortal,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { store as noticesStore } from '@wordpress/notices';
import {
	DndContext,
	DragOverlay,
	useDroppable,
	useSensor,
	useSensors,
} from '@dnd-kit/core';

import { canEditRow } from '../documents/readOnly';
import useDropLanding from '../hooks/useDropLanding';
import {
	DRAG_ACTIVATION_DISTANCE,
	LockableKeyboardSensor,
	LockablePointerSensor,
	MANUAL_SORT_ID,
	ManualSortDialog,
	ROW_DRAGGING_CLASS,
	ROW_DRAG_OVERLAY_Z_INDEX,
	ROW_REORDER_NOTICE_ID,
	RowDragPreview,
	RowDropPlaceholder,
	useRenderedRows,
} from './DataViewRowReorder';
import RowDragHandle from './RowDragHandle';
import dragAnnouncements from './dragAnnouncements';
import {
	DROP_EASING,
	DROP_MOVE_DURATION,
	DROP_RETURN_DURATION,
} from './dropLanding';
import { postRowReorder } from './rowsManualOrder';
import {
	AUTO_EXPAND_DELAY,
	dropPlaceName,
	parseDropId,
} from './sidebar/useSidebarDnd';
import {
	SUB_ITEM_INDENT,
	dropAtPointer,
	dropLineTop,
	dropTree,
	moveBack,
	moveForDrop,
	nextKeyboardDrop,
	subItemDestination,
	subItemDropDepth,
} from './subItemDrop';

const ZONES = [ 'before', 'inside', 'after' ];
const KEY_DIRECTIONS = {
	ArrowUp: 'up',
	ArrowDown: 'down',
	ArrowLeft: 'out',
	ArrowRight: 'in',
};

// The copy hangs from the pointer and shows the title alone, so it doesn't
// cover the row it's over.
const COPY_MAX_WIDTH = 320;
const COPY_OFFSET = { x: 24, y: 30 };

function titleCopy( row ) {
	const title = row.previewCells.find( ( { isPrimary } ) => isPrimary );
	if ( ! title ) {
		return row;
	}
	const width = Math.min( title.width, COPY_MAX_WIDTH );
	return {
		...row,
		previewCells: [ { ...title, width } ],
		previewWidth: width,
	};
}

const titleCellBox = ( row ) => row?.handleEl?.getBoundingClientRect();
const landingBox = ( { active } ) => titleCellBox( active.data.current );

const dropId = ( { zone, targetId } ) => `${ zone }:${ targetId }`;

// The drag library only drops over places it knows. Which one the row is
// over comes from the rows' own boxes, so these have no size.
function DropPlace( { id } ) {
	const { setNodeRef } = useDroppable( { id } );
	return <span ref={ setNodeRef } className="cortext-row-drop-place" />;
}

function rowTitle( row ) {
	return row?.title?.raw?.trim() || __( '(untitled)', 'cortext' );
}

function focusHandle( rowElement ) {
	rowElement?.querySelector( '.cortext-row-drag-handle' )?.focus();
}

/**
 * Dragging in a table that shows sub-items under their parent. A row goes
 * between two others, at the level the pointer picks, or inside one. The
 * rules come from the sidebar's tree; the handle, the dragged copy and the
 * sort question, from the other tables.
 *
 * @param {Object}                  props
 * @param {{current: ?HTMLElement}} props.wrapperRef   Element that holds the table.
 * @param {Object}                  props.view         Collection view.
 * @param {Function}                props.onChangeView Changes the view.
 * @param {number}                  props.collectionId Collection the table lists.
 * @param {Object[]}                props.rows         Rows in the order they show.
 * @param {Map<number, number>}     props.depths       How deep each row sits.
 * @param {Set<number>}             props.expandedIds  Rows that show their sub-items.
 * @param {Function}                props.onExpand     Opens a row.
 * @param {Function}                props.onPreload    Reads a closed row's sub-items ahead.
 * @param {Function}                props.onMove       Moves a row in the table before it's saved.
 * @param {Function}                props.onMoved      Called with a saved move and its response.
 */
export default function SubItemRowReorder( {
	wrapperRef,
	view,
	onChangeView,
	collectionId,
	rows,
	depths,
	expandedIds,
	onExpand,
	onPreload,
	onMove,
	onMoved,
} ) {
	// Rows stay in place while one is dragged, so they are measured
	// throughout: scrolling, or a parent that opens, moves them.
	const renderedRows = useRenderedRows( wrapperRef, view, rows, false );
	const [ activeRow, setActiveRow ] = useState( null );
	const [ overId, setOverId ] = useState( null );
	const [ pendingDrop, setPendingDrop ] = useState( null );
	const [ , setKeyboardMoves ] = useState( 0 );
	const isSavingRef = useRef( false );
	const startXRef = useRef( null );
	const keyboardDropRef = useRef( null );
	const bodyRef = useRef( null );
	const { createErrorNotice, createSuccessNotice } =
		useDispatch( noticesStore );
	const { dropAnimation, prepareLanding, finishLanding } = useDropLanding( {
		getTarget: landingBox,
	} );

	const draggedId = activeRow?.rowId ?? null;
	// The drag library puts the copy on the row's box, which starts before
	// the title.
	const copyModifiers = useMemo( () => {
		if ( ! activeRow ) {
			return undefined;
		}
		const { el, previewDirection } = activeRow;
		const title = titleCellBox( activeRow );
		const box = el.getBoundingClientRect();
		const x =
			( title?.left ?? box.left ) -
			box.left +
			( previewDirection === 'rtl' ? -COPY_OFFSET.x : COPY_OFFSET.x );
		return [
			( { transform } ) => ( {
				...transform,
				x: transform.x + x,
				y: transform.y + COPY_OFFSET.y,
			} ),
		];
	}, [ activeRow ] );
	const tree = useMemo(
		() =>
			draggedId && rows.some( ( { id } ) => id === draggedId )
				? dropTree( rows, depths, draggedId )
				: null,
		[ depths, draggedId, rows ]
	);
	const rects = useMemo(
		() => new Map( renderedRows.map( ( row ) => [ row.rowId, row.rect ] ) ),
		[ renderedRows ]
	);
	// What the drag library's callbacks read: they outlive a render.
	const latestRef = useRef( {} );
	latestRef.current = { tree, rects, rows, depths, view, activeRow };

	const getBody = useCallback( () => {
		bodyRef.current =
			wrapperRef.current?.ownerDocument?.body ??
			bodyRef.current ??
			document.body;
		return bodyRef.current;
	}, [ wrapperRef ] );
	useEffect(
		() => () => bodyRef.current?.classList.remove( ROW_DRAGGING_CLASS ),
		[]
	);

	// The arrow keys pick the place; the copy follows it.
	const coordinateGetter = useCallback( ( event, { context } ) => {
		const current = latestRef.current;
		let direction = KEY_DIRECTIONS[ event.code ];
		if ( ! direction || ! current.tree ) {
			return undefined;
		}
		event.preventDefault();
		if ( current.activeRow.previewDirection === 'rtl' ) {
			direction = { in: 'out', out: 'in' }[ direction ] ?? direction;
		}
		const next = nextKeyboardDrop(
			direction,
			keyboardDropRef.current,
			current.tree
		);
		const { collisionRect } = context;
		if ( ! next || ! collisionRect ) {
			return undefined;
		}
		keyboardDropRef.current = next;
		// The library may scroll the table instead of moving the copy, and
		// then it wouldn't look for the new place.
		setKeyboardMoves( ( count ) => count + 1 );
		const target = current.rects.get( next.targetId );
		return {
			x: collisionRect.left,
			y:
				next.zone === 'inside'
					? target?.top ?? collisionRect.top
					: dropLineTop( next, current.rects, current.tree ) ??
					  collisionRect.top,
		};
	}, [] );
	const isLocked = useCallback( () => isSavingRef.current, [] );
	const sensors = useSensors(
		useSensor( LockablePointerSensor, {
			activationConstraint: { distance: DRAG_ACTIVATION_DISTANCE },
			isLocked,
		} ),
		useSensor( LockableKeyboardSensor, { coordinateGetter, isLocked } )
	);

	const collisionDetection = useCallback( ( { pointerCoordinates } ) => {
		const current = latestRef.current;
		if ( ! current.tree ) {
			return [];
		}
		let drop = keyboardDropRef.current;
		if ( pointerCoordinates ) {
			startXRef.current ??= pointerCoordinates.x;
			const distance = pointerCoordinates.x - startXRef.current;
			drop = dropAtPointer(
				{
					...pointerCoordinates,
					shift:
						current.activeRow.previewDirection === 'rtl'
							? -distance
							: distance,
				},
				current.rects,
				current.tree
			);
		}
		return drop ? [ { id: dropId( drop ) } ] : [];
	}, [] );

	// The place on screen, while the row can still go there.
	const overDrop = tree ? parseDropId( overId ) : null;
	const activeDrop = subItemDestination( overDrop, tree ) ? overDrop : null;

	// Resting on a closed row opens it. What's inside loads right away, so a
	// drop there shows in place.
	const restingId =
		activeDrop?.zone === 'inside' &&
		! expandedIds.has( activeDrop.targetId ) &&
		tree.byId.get( activeDrop.targetId )?.row.child_count > 0
			? activeDrop.targetId
			: null;
	useEffect( () => {
		if ( ! restingId ) {
			return undefined;
		}
		onPreload( restingId );
		const timer = setTimeout(
			() => onExpand( restingId ),
			AUTO_EXPAND_DELAY
		);
		return () => clearTimeout( timer );
	}, [ onExpand, onPreload, restingId ] );

	const onChangeViewRef = useRef( onChangeView );
	onChangeViewRef.current = onChangeView;
	const onMoveRef = useRef( onMove );
	onMoveRef.current = onMove;
	const onMovedRef = useRef( onMoved );
	onMovedRef.current = onMoved;

	// Moves the row at once and saves its parent and place together. If that
	// fails it goes back, and so does the sort. Undo is the opposite move.
	// `keepsOrder` saves the parent alone.
	const save = useCallback(
		async ( {
			move,
			back,
			sort,
			clearsSort,
			keepsOrder,
			isUndo,
			undoSort,
			reload,
		} ) => {
			const setSort = ( next ) =>
				onChangeViewRef.current( {
					...( latestRef.current.view ?? {} ),
					sort: next,
				} );
			isSavingRef.current = true;
			onMoveRef.current( move );
			if ( clearsSort ) {
				setSort( null );
			}
			try {
				const response = await postRowReorder(
					collectionId,
					move.rowId,
					{
						parent_id: move.parentId,
						before_id: keepsOrder ? null : move.beforeId,
						after_id: keepsOrder ? null : move.afterId,
					},
					sort
				);
				isSavingRef.current = false;
				if ( undoSort ) {
					setSort( undoSort );
				}
				onMovedRef.current( { move, back, response } );
			} catch ( error ) {
				isSavingRef.current = false;
				onMoveRef.current( back );
				if ( clearsSort ) {
					setSort( sort );
				}
				if ( reload ) {
					onPreload( move.parentId );
				}
				createErrorNotice(
					String( error?.code ?? '' ).startsWith( 'cortext_' )
						? error.message
						: __(
								"Couldn't move the document, so it's back where it was.",
								'cortext'
						  ),
					{ id: ROW_REORDER_NOTICE_ID, type: 'snackbar' }
				);
				return;
			}
			createSuccessNotice(
				isUndo
					? __( 'Document moved back.', 'cortext' )
					: __( 'Document moved.', 'cortext' ),
				{
					id: ROW_REORDER_NOTICE_ID,
					type: 'snackbar',
					actions: isUndo
						? []
						: [
								{
									label: __( 'Undo', 'cortext' ),
									onClick: () =>
										save( {
											move: back,
											back: move,
											isUndo: true,
											keepsOrder,
											sort: keepsOrder ? sort : null,
											undoSort: clearsSort ? sort : null,
										} ),
								},
						  ],
				}
			);
		},
		[ collectionId, createErrorNotice, createSuccessNotice, onPreload ]
	);

	const onDragStart = useCallback(
		( { active } ) => {
			finishLanding();
			startXRef.current = null;
			keyboardDropRef.current = null;
			setOverId( null );
			setActiveRow( titleCopy( active.data.current ) );
			getBody().classList.add( ROW_DRAGGING_CLASS );
		},
		[ finishLanding, getBody ]
	);

	const onDragOver = useCallback(
		( { over } ) => setOverId( over?.id ?? null ),
		[]
	);

	const endDrag = useCallback( () => {
		setActiveRow( null );
		setOverId( null );
		getBody().classList.remove( ROW_DRAGGING_CLASS );
	}, [ getBody ] );

	// The copy lands on the row, wherever it is by then.
	const land = useCallback(
		( { active, activatorEvent }, duration ) => {
			const rowElement = active.data.current?.el;
			prepareLanding(
				activatorEvent?.type?.startsWith( 'key' )
					? () => focusHandle( rowElement )
					: null,
				{
					duration,
					ownerWindow: getBody().ownerDocument.defaultView ?? window,
				}
			);
		},
		[ getBody, prepareLanding ]
	);

	const onDragEnd = useCallback(
		( event ) => {
			const current = latestRef.current;
			const drop = parseDropId( event.over?.id );
			const destination =
				drop && current.tree
					? subItemDestination( drop, current.tree )
					: null;
			endDrag();
			if ( ! destination || destination.isOrigin ) {
				land( event, DROP_RETURN_DURATION );
				return;
			}

			const sort = current.view?.sort?.field ? current.view.sort : null;
			const isSorted = Boolean( sort ) && sort.field !== MANUAL_SORT_ID;
			const isInside = drop.zone === 'inside';
			const target = current.tree.byId.get( drop.targetId ).row;
			const request = {
				move: moveForDrop( current.tree.draggedId, drop, destination ),
				back: moveBack( current.tree ),
				sort,
				// Inside a row the sort finds its place. Between two rows
				// it's placed by hand, which clears the sort.
				keepsOrder: isSorted && isInside,
				clearsSort: isSorted && ! isInside,
				reload:
					isInside &&
					target.child_count > 0 &&
					! expandedIds.has( target.id ),
			};
			if ( request.clearsSort ) {
				land( event, DROP_RETURN_DURATION );
				setPendingDrop( request );
				return;
			}

			const title = getBody().querySelector(
				'.cortext-row-drag-preview .cortext-title-cell--nested'
			);
			if ( title ) {
				// The copy's title moves to its new depth as it lands.
				title.style.transition = `padding-inline-start ${ DROP_MOVE_DURATION }ms ${ DROP_EASING }`;
				title.style.setProperty(
					'--cortext-sub-item-depth',
					String( subItemDropDepth( drop, current.tree ) )
				);
			}
			save( request );
			land( event, DROP_MOVE_DURATION );
		},
		[ endDrag, expandedIds, getBody, land, save ]
	);

	const onDragCancel = useCallback(
		( event ) => {
			endDrag();
			land( event, DROP_RETURN_DURATION );
		},
		[ endDrag, land ]
	);

	const accessibility = useMemo(
		() => ( {
			announcements: dragAnnouncements( ( item ) => {
				const drop = parseDropId( item.id );
				return drop
					? dropPlaceName(
							drop.zone,
							rowTitle(
								latestRef.current.rows.find(
									( { id } ) => id === drop.targetId
								)
							)
					  )
					: item.data?.current?.label;
			} ),
			screenReaderInstructions: {
				draggable: __(
					'Press Space or Enter to pick up the document. Use the up and down arrow keys to move it, the right one to put it under the document before it, and the left one to take it out of its parent. Press Space or Enter again to drop it, or Escape to cancel.',
					'cortext'
				),
			},
		} ),
		[]
	);

	const indicator = tree && activeDrop && (
		<DropIndicator
			drop={ activeDrop }
			tree={ tree }
			rects={ rects }
			renderedRows={ renderedRows }
		/>
	);

	return (
		<DndContext
			sensors={ sensors }
			collisionDetection={ collisionDetection }
			accessibility={ accessibility }
			onDragStart={ onDragStart }
			onDragOver={ onDragOver }
			onDragEnd={ onDragEnd }
			onDragCancel={ onDragCancel }
			autoScroll={ false }
		>
			{ renderedRows.map( ( row, index ) => (
				<RowDragHandle
					key={ `row-handle:${ row.rowId }` }
					row={ row }
					disabled={ ! canEditRow( rows[ index ] ) }
				/>
			) ) }
			{ tree &&
				createPortal(
					<>
						{ tree.others.flatMap( ( { id } ) =>
							ZONES.map( ( zone ) => (
								<DropPlace
									key={ `${ zone }:${ id }` }
									id={ dropId( { zone, targetId: id } ) }
								/>
							) )
						) }
						{ renderedRows
							.filter( ( { rowId } ) => tree.isInBranch( rowId ) )
							.map( ( { rowId, rect } ) => (
								<div
									key={ `moving:${ rowId }` }
									className="cortext-row-moving"
									style={ {
										...fixedBox( rect ),
										zIndex: ROW_DRAG_OVERLAY_Z_INDEX - 1,
									} }
									aria-hidden="true"
								/>
							) ) }
						{ indicator }
					</>,
					getBody()
				) }
			<DragOverlay
				dropAnimation={ dropAnimation }
				modifiers={ copyModifiers }
				zIndex={ ROW_DRAG_OVERLAY_Z_INDEX }
			>
				{ activeRow ? (
					<RowDragPreview
						row={ activeRow }
						className="cortext-drag-lift"
					/>
				) : null }
			</DragOverlay>
			{ pendingDrop ? (
				<ManualSortDialog
					onConfirm={ () => {
						setPendingDrop( null );
						save( pendingDrop );
					} }
					onCancel={ () => setPendingDrop( null ) }
				/>
			) : null }
		</DndContext>
	);
}

function fixedBox( { top, left, width, height } ) {
	return {
		position: 'fixed',
		top: `${ top }px`,
		left: `${ left }px`,
		width: `${ width }px`,
		height: `${ height }px`,
	};
}

// The drop outline around the row it goes inside, or a line between rows
// that starts where a title at that level does.
function DropIndicator( { drop, tree, rects, renderedRows } ) {
	const target = renderedRows.find(
		( { rowId } ) => rowId === drop.targetId
	);
	if ( ! target ) {
		return null;
	}
	if ( drop.zone === 'inside' ) {
		return <RowDropPlaceholder rect={ target.rect } />;
	}
	const top = dropLineTop( drop, rects, tree );
	if ( top === null ) {
		return null;
	}
	const { rect } = target;
	const title = target.el
		.querySelector( '.cortext-title-cell' )
		?.getBoundingClientRect();
	const indent = subItemDropDepth( drop, tree ) * SUB_ITEM_INDENT;
	const isRtl = target.previewDirection === 'rtl';
	const start = isRtl
		? ( title?.right ?? rect.left + rect.width ) - indent
		: ( title?.left ?? rect.left ) + indent;
	const left = isRtl ? rect.left : start;
	const right = isRtl ? start : rect.left + rect.width;
	return (
		<div
			className="cortext-row-drop-line"
			style={ {
				position: 'fixed',
				top: `${ top - 1 }px`,
				left: `${ left }px`,
				width: `${ Math.max( 0, right - left ) }px`,
				zIndex: ROW_DRAG_OVERLAY_Z_INDEX - 1,
			} }
			aria-hidden="true"
		/>
	);
}
