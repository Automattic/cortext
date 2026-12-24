import { useDispatch } from '@wordpress/data';
import { useCallback, useMemo, useRef, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { store as noticesStore } from '@wordpress/notices';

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
import { postRowReorder } from './rowsManualOrder';
import {
	SUB_ITEM_INDENT,
	dropTree,
	moveBack,
	moveForDrop,
	subItemDestination,
	subItemDropDepth,
} from './subItemDrop';
import useTreeDrop, {
	dropPlaceName,
	parseDropId,
	treeDragInstructions,
} from '../hooks/useTreeDrop';

function rowTitle( row ) {
	return row?.title?.raw?.trim() || __( '(untitled)', 'cortext' );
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

	const {
		detectDrop,
		displacement,
		dropFrom,
		dropPlaces,
		finish: finishDrop,
		keyboardCoordinates,
		placeOf,
		setPlace,
		start: startDrop,
	} = useTreeDrop( {
		tree,
		indent: SUB_ITEM_INDENT,
		expandedIds,
		onExpand,
		onPreload,
	} );
	const start = useCallback(
		( row, isTouch ) => {
			latestRef.current.draggedRow = row;
			startDrop( {
				isRtl: row.previewDirection === 'rtl',
				screenWidth: isTouch
					? row.el.ownerDocument.defaultView.innerWidth
					: null,
			} );
			setDraggedRow( row );
		},
		[ startDrop ]
	);
	const finish = useCallback( () => {
		finishDrop();
		setDraggedRow( null );
	}, [ finishDrop ] );
	const ownPlace = useCallback( () => {
		setPlace( null );
		return { ...placeOf( null ), isLanding: true };
	}, [ placeOf, setPlace ] );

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
		[ placeOf, setPlace ]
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
			screenReaderInstructions: treeDragInstructions(),
		} ),
		[]
	);

	const levels = useMemo(
		() => ( {
			accessibility,
			detectDrop,
			displacement,
			dropFrom,
			dropPlaces,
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
			dropPlaces,
			finish,
			keyboardCoordinates,
			ownPlace,
			requestFor,
			save,
			start,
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
