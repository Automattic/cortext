import { __, sprintf } from '@wordpress/i18n';
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { useDroppable } from '@dnd-kit/core';

import { openGap } from '../components/rowGap';
import {
	gapBeforeId,
	nextKeyboardPlace,
	ownPlace,
	placeAtPointer,
	subItemDestination,
	subItemDropDepth,
} from '../components/subItemDrop';

const AUTO_EXPAND_DELAY = 700;
const ZONES = [ 'before', 'inside', 'after' ];
const KEY_DIRECTIONS = {
	ArrowUp: 'up',
	ArrowDown: 'down',
	ArrowLeft: 'out',
	ArrowRight: 'in',
};

const dropId = ( { zone, targetId } ) => `${ zone }:${ targetId }`;

export function parseDropId( id ) {
	if ( typeof id !== 'string' ) {
		return null;
	}
	const [ zone, rest ] = id.split( ':' );
	const targetId = Number( rest );
	return targetId && ZONES.includes( zone ) ? { zone, targetId } : null;
}

/**
 * What a screen reader calls the place a dragged document is over.
 *
 * @param {string} zone  `before`, `inside` or `after`.
 * @param {string} title Title of the document the place is next to or in.
 * @return {string} The place's name.
 */
export function dropPlaceName( zone, title ) {
	if ( zone === 'before' ) {
		/* translators: %s: document title */
		return sprintf( __( 'the place before %s', 'cortext' ), title );
	}
	if ( zone === 'after' ) {
		/* translators: %s: document title */
		return sprintf( __( 'the place after %s', 'cortext' ), title );
	}
	/* translators: %s: document title */
	return sprintf( __( 'the place inside %s', 'cortext' ), title );
}

/**
 * What a screen reader hears on a document that can be dragged between levels.
 *
 * @return {Object} `screenReaderInstructions` for the drag context.
 */
export function treeDragInstructions() {
	return {
		draggable: __(
			'Press Space or Enter to pick up the document. Use the up and down arrow keys to move it, the right one to put it under the document before it, and the left one to take it out of its parent. Press Space or Enter again to drop it, or Escape to cancel.',
			'cortext'
		),
	};
}

// The drag library only drops over places it knows. Which one the row is
// over comes from the rows' own boxes, so these have no size.
function DropPlace( { id } ) {
	const { setNodeRef } = useDroppable( { id } );
	return <span ref={ setNodeRef } className="cortext-row-drop-place" />;
}

/**
 * The places of a drag between the levels of a tree: a table's sub-items or
 * the sidebar's documents. Up and down pick the gap between two rows where the
 * dragged one goes, and sideways its level, down to inside the row above.
 *
 * What's under the dragged row goes along, tucked in: the gap has the height
 * of the row alone.
 *
 * @param {Object}      options
 * @param {?Object}     options.tree        From `dropTree`, during a drag.
 * @param {number}      options.indent      How far one level sits from the next.
 * @param {Set<number>} options.expandedIds Rows that show what's under them.
 * @param {Function}    options.onExpand    Opens a row.
 * @param {Function}    options.onPreload   Reads ahead what's under a closed row.
 * @param {number}      [options.endReach]  How far below the last row a drop still goes after it.
 * @return {Object} The place, and what the drag library needs to find it.
 */
export default function useTreeDrop( {
	tree,
	indent,
	expandedIds,
	onExpand,
	onPreload,
	endReach,
} ) {
	// Where the row would go and the row the gap is open above.
	const [ place, setPlace ] = useState( null );
	const [ , setKeyboardMoves ] = useState( 0 );
	// What the drag library's callbacks read: they outlive a render.
	const latestRef = useRef( {} );
	Object.assign( latestRef.current, { tree, endReach } );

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
			current.dragPlace ??= ownPlace(
				current.tree,
				pointerCoordinates?.x
			);
			if ( pointerCoordinates ) {
				current.dragPlace = placeAtPointer(
					{
						...pointerCoordinates,
						isRtl: current.isRtl,
						screenWidth: current.screenWidth,
						endReach: current.endReach,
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

	// The box the row lands on, in a gap for it alone or, as it lands, for
	// what's under it too.
	const displacement = useCallback(
		( renderedRows, current ) => {
			const { drop = null, isLanding } = current ?? {};
			const dragged = renderedRows.find(
				( { rowId } ) => rowId === tree?.draggedId
			);
			if ( ! dragged ) {
				return { movingIds: new Set(), offsets: new Map() };
			}
			const { rect, previewDirection } = dragged;
			const { offsets, top } = openGap(
				renderedRows,
				tree.movingIds,
				// The rows may have changed since it got to this place.
				gapBeforeId( drop, tree ),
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
			const inset =
				indent *
				( drop
					? subItemDropDepth( drop, tree )
					: tree.depthOf( tree.draggedId ) );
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
						( previewDirection === 'rtl' ? 0 : inset ),
					width: target.width - inset,
				},
				// The row it goes inside of, which the copy leaves in sight.
				parent: parent && {
					...parent.rect,
					top: parent.rect.top + ( offsets.get( parent.rowId ) ?? 0 ),
				},
			};
		},
		[ indent, tree ]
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
			if ( current.isRtl ) {
				direction = { in: 'out', out: 'in' }[ direction ] ?? direction;
			}
			const next = nextKeyboardPlace(
				direction,
				current.dragPlace ?? ownPlace( current.tree ),
				current.tree
			);
			const { collisionRect } = context;
			if ( ! next || ! collisionRect ) {
				return undefined;
			}
			current.dragPlace = next;
			const { target } = current.displacement( renderedRows, next );
			// The library may scroll the rows instead of moving the copy, and
			// then it wouldn't look for the new place.
			setKeyboardMoves( ( count ) => count + 1 );
			return { x: collisionRect.left, y: target.top };
		},
		[]
	);

	const start = useCallback( ( { isRtl, screenWidth } ) => {
		Object.assign( latestRef.current, {
			isRtl,
			screenWidth,
			dragPlace: null,
		} );
		setPlace( null );
	}, [] );
	const finish = useCallback( () => {
		latestRef.current.dragPlace = null;
		setPlace( null );
	}, [] );
	const dropFrom = useCallback(
		( over ) => {
			// The library takes a moment to know the places of rows that just
			// showed up.
			const next = placeOf(
				over
					? parseDropId( over.id )
					: latestRef.current.dragPlace?.drop
			);
			setPlace( next );
			return next;
		},
		[ placeOf ]
	);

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
			// What's under it shows up under the pointer, and the row stays
			// there.
			if ( latestRef.current.dragPlace ) {
				latestRef.current.dragPlace.openedId = restingId;
			}
			onExpand( restingId );
		}, AUTO_EXPAND_DELAY );
		return () => clearTimeout( timer );
	}, [ onExpand, onPreload, restingId ] );

	const dropPlaces = useMemo(
		() =>
			tree?.others.flatMap( ( { id } ) =>
				ZONES.map( ( zone ) => (
					<DropPlace
						key={ `${ zone }:${ id }` }
						id={ dropId( { zone, targetId: id } ) }
					/>
				) )
			),
		[ tree ]
	);

	return {
		detectDrop,
		displacement,
		dropFrom,
		dropPlaces,
		finish,
		keyboardCoordinates,
		place,
		placeOf,
		setPlace,
		start,
	};
}
