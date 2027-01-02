import { useDispatch } from '@wordpress/data';
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { store as noticesStore } from '@wordpress/notices';
import { useDroppable } from '@dnd-kit/core';

import DataViewRowReorder, {
	MANUAL_SORT_ID,
	ROW_REORDER_NOTICE_ID,
} from './DataViewRowReorder';
import dragAnnouncements from './dragAnnouncements';
import {
	DROP_EASING,
	DROP_MOVE_DURATION,
	DROP_RETURN_DURATION,
} from './dropLanding';
import { openGap } from './rowGap';
import { postRowReorder } from './rowsManualOrder';
import {
	AUTO_EXPAND_DELAY,
	dropPlaceName,
	parseDropId,
} from './sidebar/useSidebarDnd';
import {
	SUB_ITEM_INDENT,
	dropTree,
	gapBeforeId,
	moveBack,
	moveForDrop,
	nextKeyboardPlace,
	ownPlace as ownPlaceIn,
	placeAtPointer,
	subItemDestination,
	subItemDropDepth,
} from './subItemDrop';
import { titleText } from '../documents/title';

const ZONES = [ 'before', 'inside', 'after' ];
const KEY_DIRECTIONS = {
	ArrowUp: 'up',
	ArrowDown: 'down',
	ArrowLeft: 'out',
	ArrowRight: 'in',
};

const dropId = ( { zone, targetId } ) => `${ zone }:${ targetId }`;

// The drag library only drops over places it knows. Which one the row is
// over comes from the rows' own boxes, so these have no size.
function DropPlace( { id } ) {
	const { setNodeRef } = useDroppable( { id } );
	return <span ref={ setNodeRef } className="cortext-row-drop-place" />;
}

function rowTitle( row ) {
	return titleText( row?.title ).trim() || __( '(untitled)', 'cortext' );
}

/**
 * Dragging in a table or a list that shows sub-items under their parent. Up and
 * down pick the gap between two rows where the dragged one goes, and sideways
 * its level, down to inside the row above. The rules for where a row can go
 * come from the sidebar's tree, and everything on screen from
 * DataViewRowReorder, like in the other views.
 *
 * A row's sub-items go along, tucked in while it's dragged: the gap has the
 * height of the row alone, and takes them in as it lands.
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
	const [ draggedRow, setDraggedRow ] = useState( null );
	// Where the row would go and the row the gap is open above.
	const [ place, setPlace ] = useState( null );
	const [ , setKeyboardMoves ] = useState( 0 );
	const isSavingRef = useRef( false );
	const { createErrorNotice, createSuccessNotice } =
		useDispatch( noticesStore );

	const draggedId = draggedRow?.rowId ?? null;
	const tree = useMemo(
		() =>
			draggedId && rows.some( ( { id } ) => id === draggedId )
				? dropTree( rows, depths, draggedId )
				: null,
		[ depths, draggedId, rows ]
	);
	// What the drag library's callbacks read: they outlive a render.
	const latestRef = useRef( {} );
	Object.assign( latestRef.current, { tree, rows, view, expandedIds } );

	const placeOf = useCallback( ( drop ) => {
		const current = latestRef.current;
		return current.tree
			? { drop, beforeId: gapBeforeId( drop, current.tree ) }
			: null;
	}, [] );

	const detectDrop = useCallback(
		( { pointerCoordinates, droppableContainers }, renderedRows ) => {
			const current = latestRef.current;
			if ( ! current.tree ) {
				return [];
			}
			// The next pointer position is read against this place, before
			// it renders.
			current.dragPlace ??= ownPlaceIn(
				current.tree,
				pointerCoordinates?.x
			);
			if ( pointerCoordinates ) {
				current.dragPlace = placeAtPointer(
					{
						...pointerCoordinates,
						isRtl: current.draggedRow?.previewDirection === 'rtl',
						screenWidth: current.screenWidth,
					},
					renderedRows,
					current.tree,
					current.dragPlace
				);
			}
			// The library announces a place once, so not before it's there.
			const { drop } = current.dragPlace;
			return droppableContainers.filter(
				( { id } ) => drop && id === dropId( drop )
			);
		},
		[]
	);

	// The box the row lands on, in a gap for it alone or, as it lands, for its
	// sub-items too.
	const displacement = useCallback(
		( renderedRows, current ) => {
			const { drop, beforeId, isLanding } =
				current ?? placeOf( null ) ?? {};
			const dragged = renderedRows.find(
				( { rowId } ) => rowId === draggedId
			);
			if ( ! tree || ! dragged ) {
				return { movingIds: new Set(), offsets: new Map() };
			}
			const { rect, previewDirection } = dragged;
			const { offsets, top } = openGap(
				renderedRows,
				tree.movingIds,
				beforeId,
				isLanding
					? renderedRows
							.filter( ( { rowId } ) =>
								tree.movingIds.has( rowId )
							)
							.reduce(
								( total, row ) => total + row.rect.height,
								0
							)
					: rect.height
			);
			const target = { ...rect, top };
			const parent =
				drop?.zone === 'inside' &&
				! isLanding &&
				! subItemDestination( drop, tree )?.isOrigin &&
				renderedRows.find( ( { rowId } ) => rowId === drop.targetId );
			const indent =
				SUB_ITEM_INDENT *
				( drop
					? subItemDropDepth( drop, tree )
					: tree.depthOf( draggedId ) );
			return {
				movingIds: tree.movingIds,
				offsets: new Map(
					[ ...offsets ].map( ( [ id, y ] ) => [ id, { x: 0, y } ] )
				),
				target,
				placeholder: {
					...target,
					left:
						target.left +
						( previewDirection === 'rtl' ? 0 : indent ),
					width: target.width - indent,
				},
				// The row it goes inside of, which the copy leaves in sight.
				parent: parent && {
					...parent.rect,
					top: parent.rect.top + ( offsets.get( parent.rowId ) ?? 0 ),
				},
			};
		},
		[ draggedId, placeOf, tree ]
	);
	latestRef.current.displacement = displacement;

	// The arrow keys pick the place; the copy follows it.
	const keyboardCoordinates = useCallback(
		( event, { context }, renderedRows ) => {
			const current = latestRef.current;
			let direction = KEY_DIRECTIONS[ event.code ];
			if ( ! direction || ! current.tree ) {
				return undefined;
			}
			event.preventDefault();
			if ( current.draggedRow.previewDirection === 'rtl' ) {
				direction = { in: 'out', out: 'in' }[ direction ] ?? direction;
			}
			const next = nextKeyboardPlace(
				direction,
				current.dragPlace ?? ownPlaceIn( current.tree ),
				current.tree
			);
			const { collisionRect } = context;
			if ( ! next || ! collisionRect ) {
				return undefined;
			}
			current.dragPlace = next;
			const { target } = current.displacement( renderedRows, next );
			// The library may scroll the table instead of moving the copy, and
			// then it wouldn't look for the new place.
			setKeyboardMoves( ( count ) => count + 1 );
			return { x: collisionRect.left, y: target.top };
		},
		[]
	);

	const start = useCallback( ( row, isTouch ) => {
		latestRef.current.screenWidth = isTouch
			? row.el.ownerDocument.defaultView.innerWidth
			: null;
		latestRef.current.dragPlace = null;
		latestRef.current.draggedRow = row;
		setPlace( null );
		setDraggedRow( row );
	}, [] );
	const finish = useCallback( () => {
		latestRef.current.dragPlace = null;
		setPlace( null );
		setDraggedRow( null );
	}, [] );
	const dropFrom = useCallback(
		( over ) => {
			const next = placeOf( parseDropId( over?.id ) );
			setPlace( next );
			return next;
		},
		[ placeOf ]
	);
	const ownPlace = useCallback( () => {
		setPlace( null );
		return { ...placeOf( null ), isLanding: true };
	}, [ placeOf ] );

	// Resting on a closed row opens it. What's inside loads right away, so a
	// drop there shows in place.
	const overDrop = tree ? place?.drop : null;
	const restingId =
		overDrop?.zone === 'inside' &&
		! expandedIds.has( overDrop.targetId ) &&
		tree.byId.get( overDrop.targetId )?.row.child_count > 0
			? overDrop.targetId
			: null;
	useEffect( () => {
		if ( ! restingId ) {
			return undefined;
		}
		onPreload( restingId );
		const timer = setTimeout( () => {
			// Its sub-items show up under the pointer, and the row stays one
			// of them.
			if ( latestRef.current.dragPlace ) {
				latestRef.current.dragPlace.openedId = restingId;
			}
			onExpand( restingId );
		}, AUTO_EXPAND_DELAY );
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
		async (
			{
				move,
				back,
				sort,
				clearsSort,
				keepsOrder,
				isUndo,
				undoSort,
				reload,
			},
			visualSettled
		) => {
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
				await visualSettled;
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

	// What a drop saves and where it lands, or null when nothing changes.
	const requestFor = useCallback(
		( over ) => {
			const current = latestRef.current;
			const to = parseDropId( over?.id );
			const destination =
				to && current.tree
					? subItemDestination( to, current.tree )
					: null;
			setPlace( null );
			if ( ! destination || destination.isOrigin ) {
				return null;
			}
			const sort = current.view?.sort?.field ? current.view.sort : null;
			const isSorted = Boolean( sort ) && sort.field !== MANUAL_SORT_ID;
			const isInside = to.zone === 'inside';
			const target = current.tree.byId.get( to.targetId ).row;
			const clearsSort = isSorted && ! isInside;
			if ( ! clearsSort ) {
				indentCopy(
					current.draggedRow,
					subItemDropDepth( to, current.tree )
				);
			}
			return {
				move: moveForDrop( current.tree.draggedId, to, destination ),
				back: moveBack( current.tree ),
				sort,
				// Inside a row the sort finds its place. Between two rows it's
				// placed by hand, which clears the sort.
				keepsOrder: isSorted && isInside,
				clearsSort,
				reload:
					isInside &&
					target.child_count > 0 &&
					! current.expandedIds.has( target.id ),
				landing: { ...placeOf( to ), isLanding: true },
				duration:
					current.tree.movingIds.size > 1
						? DROP_RETURN_DURATION
						: DROP_MOVE_DURATION,
			};
		},
		[ placeOf ]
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

	const levels = useMemo(
		() => ( {
			accessibility,
			detectDrop,
			displacement,
			dropFrom,
			dropPlaces: tree?.others.flatMap( ( { id } ) =>
				ZONES.map( ( zone ) => (
					<DropPlace
						key={ `${ zone }:${ id }` }
						id={ dropId( { zone, targetId: id } ) }
					/>
				) )
			),
			finish,
			isSaving: () => isSavingRef.current,
			keyboardCoordinates,
			ownPlace,
			requestFor,
			save,
			start,
		} ),
		[
			accessibility,
			detectDrop,
			displacement,
			dropFrom,
			finish,
			keyboardCoordinates,
			ownPlace,
			requestFor,
			save,
			start,
			tree,
		]
	);

	return (
		<DataViewRowReorder
			wrapperRef={ wrapperRef }
			view={ view }
			onChangeView={ onChangeView }
			collectionId={ collectionId }
			rows={ rows }
			data={ rows }
			levels={ levels }
		/>
	);
}

// The copy's title moves to its new depth as it lands.
function indentCopy( row, depth ) {
	const title = row?.el?.ownerDocument.querySelector(
		'.cortext-row-drag-preview .cortext-title-cell--nested'
	);
	if ( title ) {
		title.style.transition = `padding-inline-start ${ DROP_MOVE_DURATION }ms ${ DROP_EASING }`;
		title.style.setProperty( '--cortext-sub-item-depth', String( depth ) );
	}
}
