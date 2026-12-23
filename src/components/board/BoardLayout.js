import {
	Fragment,
	useCallback,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import {
	DndContext,
	DragOverlay,
	KeyboardSensor,
	PointerSensor,
	closestCenter,
	getClientRect,
	pointerWithin,
	rectIntersection,
	useDraggable,
	useDroppable,
	useSensor,
	useSensors,
} from '@dnd-kit/core';

import { TITLE_FIELD_ID } from '../dataViewColumns';
import { getReadOnlyState } from '../../documents/readOnly';

import './board.scss';
import BoardCard from './BoardCard';
import BoardColumnHeader from './BoardColumnHeader';
import { boardContainerProps } from './boardContainer';
import { boardColumns, resolveBoardGroupField } from './boardColumns';
import { boardKeyboardCoordinates } from './boardKeyboard';
import { valueMatchesFilters } from '../groupedFilters';
import {
	DROP_MOVE_DURATION,
	DROP_RETURN_DURATION,
	canAnimateDrop,
} from '../dropLanding';
import useDropLanding from '../../hooks/useDropLanding';
import dragAnnouncements from '../dragAnnouncements';
import ignoreReleaseClick from '../ignoreReleaseClick';
import {
	canDropInColumn,
	cardPlacement,
	neighborsForDrop,
	nextValueForMove,
	valueForNewRow,
} from './boardMoves';

const DRAG_ACTIVATION_DISTANCE = 5;
const PLACEHOLDER_DROP_ID = 'board-placeholder';
// The dragged card leaves its column while its copy follows the pointer. The
// copy is placed and sized from the card's box, so the box from the start of
// the drag stands in for it until the drop lands.
const draggedCardBoxes = new WeakMap();
const MEASURING = {
	draggable: {
		measure: ( node ) =>
			draggedCardBoxes.get( node ) ?? getClientRect( node ),
	},
};

// A card is dragged by its row and the column it sits in: a multi-select
// row shows up in several columns, and each copy moves on its own.
function cardDragId( column, row ) {
	return `${ column.id }\u0000${ row.id }`;
}

// Each card is also a drop target, so a card dropped on it lands right above
// or below it.
function DraggableCard( {
	column,
	row,
	index,
	canMove,
	canDrop,
	isHidden,
	...cardProps
} ) {
	const id = cardDragId( column, row );
	const nodeRef = useRef( null );
	const {
		attributes,
		listeners,
		setNodeRef: setDragNodeRef,
		setActivatorNodeRef,
		isDragging,
	} = useDraggable( {
		id,
		data: { column, row, nodeRef },
		disabled: ! canMove,
	} );
	// A hidden card has no box to drop on.
	const { setNodeRef: setDropNodeRef } = useDroppable( {
		id: `drop:${ id }`,
		data: { column, index, row },
		disabled: ! canDrop || isHidden,
	} );
	const setNodeRef = useCallback(
		( node ) => {
			nodeRef.current = node;
			setDragNodeRef( node );
			setDropNodeRef( node );
		},
		[ setDragNodeRef, setDropNodeRef ]
	);

	return (
		<BoardCard
			ref={ setNodeRef }
			item={ row }
			isDragging={ isDragging || isHidden }
			drag={
				canMove
					? { attributes, listeners, setActivatorNodeRef }
					: undefined
			}
			{ ...cardProps }
		/>
	);
}

function BoardColumn( { column, canDrop, isDropTarget, footer, children } ) {
	const { setNodeRef } = useDroppable( {
		id: column.id,
		data: { column, index: column.rows.length },
		disabled: ! canDrop,
	} );

	return (
		<section
			ref={ setNodeRef }
			data-column-id={ column.id }
			className={
				'cortext-board__column' +
				( isDropTarget ? ' is-drop-target' : '' )
			}
			aria-label={ column.label }
		>
			<BoardColumnHeader column={ column } />
			<div className="cortext-board__cards">{ children }</div>
			{ footer }
		</section>
	);
}

// Holds the dragged card's place. Over it, the card keeps the place it has:
// the cards it pushed aside would otherwise give a different one.
function DropPlaceholder( { height, placeholderRef } ) {
	const { setNodeRef } = useDroppable( { id: PLACEHOLDER_DROP_ID } );
	const ref = useCallback(
		( node ) => {
			setNodeRef( node );
			placeholderRef.current = node;
		},
		[ placeholderRef, setNodeRef ]
	);
	return (
		<div
			ref={ ref }
			className="cortext-board__drop-placeholder"
			style={ { height } }
			aria-hidden="true"
		/>
	);
}

function isCardTarget( collision ) {
	return String( collision.id ).startsWith( 'drop:' );
}

// Prefer the card under the pointer, then its column; fall back to overlap
// for keyboard drags and for cards dropped in the gap between columns.
function boardCollisionDetection( args ) {
	const pointerCollisions = pointerWithin( args );
	const placeholder = pointerCollisions.find(
		( collision ) => collision.id === PLACEHOLDER_DROP_ID
	);
	if ( placeholder ) {
		return [ placeholder ];
	}
	// Between two columns the dragged card's overlap picks the column. The cards
	// don't count there: they move to open the gap, so choosing by them would
	// send the gap back and forth between the two columns.
	const collisions =
		pointerCollisions.length > 0
			? pointerCollisions
			: rectIntersection( args ).filter(
					( collision ) =>
						! args.pointerCoordinates || ! isCardTarget( collision )
			  );
	const cards = collisions.filter( isCardTarget );
	const columns = collisions.filter(
		( collision ) =>
			! isCardTarget( collision ) && collision.id !== PLACEHOLDER_DROP_ID
	);
	if ( cards.length === 0 && columns.length > 0 ) {
		// Between two cards, under the header or below the last card, the
		// nearest card of the column decides the place.
		const columnId = columns[ 0 ].id;
		cards.push(
			...closestCenter( {
				...args,
				droppableContainers: args.droppableContainers.filter(
					( container ) =>
						isCardTarget( container ) &&
						container.data.current?.column.id === columnId
				),
			} ).slice( 0, 1 )
		);
	}
	return [ ...cards, ...columns ];
}

// Where a dragged card would land: its column, and its index among the
// column's cards. Over a card, the card's lower half puts it below.
function dropTarget( active, over ) {
	const target = over?.data.current;
	if ( ! target?.column ) {
		return null;
	}
	let index = target.index;
	const dragged = active.rect.current.translated;
	if ( isCardTarget( over ) && dragged ) {
		const draggedCenter = dragged.top + dragged.height / 2;
		const overCenter = over.rect.top + over.rect.height / 2;
		if ( draggedCenter > overCenter ) {
			index += 1;
		}
	}
	return { column: target.column, index };
}

// Where each card sits in its column, to slide the cards that move while a
// card is dragged. The dragged card is left out.
function cardPositions( board ) {
	const positions = new Map();
	board
		?.querySelectorAll( '.cortext-board__column' )
		.forEach( ( column, columnIndex ) => {
			column
				.querySelectorAll(
					'.cortext-board__cards > .cortext-board__card'
				)
				.forEach( ( card ) => {
					if ( ! card.classList.contains( 'is-dragging' ) ) {
						positions.set(
							`${ columnIndex }:${ card.dataset.rowId }`,
							{
								card,
								top: card.offsetTop,
								left: card.offsetLeft,
							}
						);
					}
				} );
		} );
	return positions;
}

// The values a row created in a column starts with, or null when the
// column offers no "New": a column that takes no cards, or one whose value
// the view's filters would hide the new row for. A workflow group column
// starts the row on the first of its options the filters let through.
function newRowMeta( field, elements, column, filters ) {
	if ( ! canDropInColumn( column, elements ) ) {
		return null;
	}
	const value = valueForNewRow( { field, elements, column } );
	if ( value === undefined ) {
		return {};
	}
	const candidates =
		column.kind === 'group'
			? elements
					.filter( ( option ) => option.group === column.value )
					.map( ( option ) => option.value )
			: [ value ];
	const passing = candidates.find( ( candidate ) =>
		valueMatchesFilters( field, candidate, filters )
	);
	return passing === undefined ? null : { [ field.id ]: passing };
}

// Cortext's board layout: one column per option of a Status, select or
// multiselect property, with a card per row. `view` is the DataViews view the
// toolbar edits (card fields, cover, card size); `layout` holds the board's
// own settings. With `onMoveRow`, cards move between columns and take the
// column's value. With `canPlaceByHand`, a card also keeps the place it is
// dropped at. `renderNewRow` renders a column's "New" button from the values
// a row created there starts with, unless `filters` would hide that row.
export default function BoardLayout( {
	view,
	layout,
	fields,
	rows,
	optionOverrides,
	onOpenRow,
	onMoveRow,
	canPlaceByHand = false,
	renderNewRow,
	filters,
	empty,
} ) {
	const groupField = resolveBoardGroupField( fields, layout?.groupField );
	// A synced collection's source sets the values of its own properties, so
	// cards grouped by one only move within their column.
	const isGroupSynced = groupField?.cortextSynced === true;
	const elements =
		optionOverrides?.[ groupField?.id ] ??
		groupField?.cortextElements ??
		groupField?.elements;
	const fieldsById = useMemo(
		() => new Map( fields.map( ( field ) => [ field.id, field ] ) ),
		[ fields ]
	);
	const columns = useMemo(
		() =>
			boardColumns( rows, groupField, {
				elements,
				statusColumns: layout?.statusColumns,
			} ),
		[ rows, groupField, elements, layout?.statusColumns ]
	);
	const cardFields = useMemo(
		() =>
			( view?.fields ?? [] )
				.map( ( id ) => fieldsById.get( id ) )
				.filter( Boolean ),
		[ view?.fields, fieldsById ]
	);
	const [ activeCard, setActiveCard ] = useState( null );
	const activeCardRef = useRef( null );
	activeCardRef.current = activeCard;
	const [ landing, setLanding ] = useState( null );
	const boardRef = useRef( null );
	const placeholderRef = useRef( null );
	const positionsRef = useRef( null );
	const refocusRef = useRef( null );
	const landingRef = useRef( null );
	const updateLanding = useCallback( ( next ) => {
		const current = landingRef.current;
		if (
			current?.column.id === next?.column.id &&
			current?.index === next?.index
		) {
			return;
		}
		landingRef.current = next;
		setLanding( next );
	}, [] );
	const sensors = useSensors(
		useSensor( PointerSensor, {
			activationConstraint: { distance: DRAG_ACTIVATION_DISTANCE },
		} ),
		useSensor( KeyboardSensor, {
			coordinateGetter: boardKeyboardCoordinates,
		} )
	);

	// While a card is dragged, the cards that move to open or close a gap
	// slide to their new place instead of jumping there.
	useLayoutEffect( () => {
		if ( ! activeCard ) {
			positionsRef.current = null;
			return;
		}
		const board = boardRef.current;
		const before = positionsRef.current;
		const after = cardPositions( board );
		const ownerWindow = board?.ownerDocument?.defaultView ?? window;
		if ( before && canAnimateDrop( ownerWindow ) ) {
			for ( const [ key, { card, top, left } ] of after ) {
				const previous = before.get( key );
				if (
					previous &&
					( previous.top !== top || previous.left !== left )
				) {
					card.animate(
						[
							{
								transform: `translate(${
									previous.left - left
								}px, ${ previous.top - top }px)`,
							},
							{ transform: 'none' },
						],
						{ duration: DROP_RETURN_DURATION, easing: 'ease' }
					);
				}
			}
		}
		positionsRef.current = after;
	} );

	// The card was hidden while it was dragged, so the handle a keyboard drag
	// started from lost focus. Give it back once the card shows again in the
	// column it landed in; a move may take a render or two to get there.
	useLayoutEffect( () => {
		const refocus = refocusRef.current;
		if ( ! refocus || activeCard ) {
			return;
		}
		const column = Array.from(
			boardRef.current?.querySelectorAll( '.cortext-board__column' ) ?? []
		).find( ( section ) => section.dataset.columnId === refocus.columnId );
		const handle = column?.querySelector(
			`.cortext-board__card[data-row-id="${ refocus.rowId }"] .cortext-board__card-handle`
		);
		if ( handle ) {
			refocusRef.current = null;
			handle.focus();
		}
	} );

	// Cards and columns by name, for screen readers.
	const accessibility = useMemo( () => {
		const titleOf = ( row ) =>
			fieldsById.get( TITLE_FIELD_ID )?.getValue?.( { item: row } ) ||
			__( '(untitled)', 'cortext' );
		return {
			announcements: dragAnnouncements( ( item ) => {
				if ( item.id === PLACEHOLDER_DROP_ID ) {
					return landingRef.current?.column.label;
				}
				const { row, column } = item.data?.current ?? {};
				return row ? titleOf( row ) : column?.label;
			} ),
		};
	}, [ fieldsById ] );

	const { dropAnimation, prepareLanding, finishLanding } = useDropLanding( {
		getTarget: () => placeholderRef.current?.getBoundingClientRect(),
	} );

	// Lands the drop: the card leaves the drag, and `move` saves it. With
	// motion, the dragged card first slides onto the placeholder.
	const startLanding = useCallback(
		( move, duration, columnId ) => {
			const card = activeCardRef.current;
			prepareLanding(
				() => {
					const node = card?.nodeRef?.current;
					if ( node ) {
						draggedCardBoxes.delete( node );
					}
					setActiveCard( null );
					updateLanding( null );
					move?.();
					if ( card?.fromKeyboard ) {
						refocusRef.current = {
							rowId: card.row.id,
							columnId: columnId ?? card.column.id,
						};
					}
				},
				{
					duration,
					ownerWindow:
						boardRef.current?.ownerDocument?.defaultView ?? window,
				}
			);
		},
		[ prepareLanding, updateLanding ]
	);

	const onDragStart = useCallback(
		( { active, activatorEvent } ) => {
			// A new drag lands the last drop at once.
			finishLanding();
			refocusRef.current = null;
			positionsRef.current = cardPositions( boardRef.current );
			const node = active.data.current?.nodeRef?.current;
			const box = node ? getClientRect( node ) : null;
			if ( box ) {
				draggedCardBoxes.set( node, box );
			}
			setActiveCard( {
				...active.data.current,
				height: box?.height,
				fromKeyboard: activatorEvent?.type === 'keydown',
			} );
		},
		[ finishLanding ]
	);
	const onDragMove = useCallback(
		( { active, over } ) => {
			if ( over?.id !== PLACEHOLDER_DROP_ID ) {
				updateLanding( dropTarget( active, over ) );
			}
		},
		[ updateLanding ]
	);
	const onDragCancel = useCallback(
		( { activatorEvent } ) => {
			updateLanding( null );
			startLanding( null, DROP_RETURN_DURATION );
			if ( activatorEvent.type === 'pointerdown' ) {
				ignoreReleaseClick( activatorEvent );
			}
		},
		[ startLanding, updateLanding ]
	);
	const onDragEnd = useCallback(
		( { active, over } ) => {
			const { row, column: from } = active.data.current ?? {};
			const target =
				over?.id === PLACEHOLDER_DROP_ID
					? landingRef.current
					: dropTarget( active, over );
			let move = null;
			if (
				target &&
				! ( isGroupSynced && target.column.id !== from?.id )
			) {
				const { column: to, index } = target;
				const value = nextValueForMove( {
					field: groupField,
					elements,
					row,
					from,
					to,
				} );
				const position =
					canPlaceByHand && canDropInColumn( to, elements )
						? neighborsForDrop( to.rows, row.id, index )
						: null;
				if ( value !== undefined || position ) {
					move = () =>
						onMoveRow( row, groupField.id, value, position );
				}
			}
			if ( ! move ) {
				// Nothing changes, so the card goes back to its place.
				updateLanding( null );
			}
			startLanding(
				move,
				move ? DROP_MOVE_DURATION : DROP_RETURN_DURATION,
				move ? target.column.id : from.id
			);
		},
		[
			canPlaceByHand,
			elements,
			groupField,
			isGroupSynced,
			onMoveRow,
			startLanding,
			updateLanding,
		]
	);

	if ( ! groupField ) {
		return (
			<div className="cortext-board cortext-board--empty">
				<p>
					{ __(
						'Add a Status, Select or Multi-select property to sort cards into columns.',
						'cortext'
					) }
				</p>
			</div>
		);
	}

	const newRowFooter = ( column ) => {
		const meta = renderNewRow
			? newRowMeta( groupField, elements, column, filters )
			: null;
		return meta ? renderNewRow( meta ) : null;
	};
	const canMoveCards =
		Boolean( onMoveRow ) && ( ! isGroupSynced || canPlaceByHand );
	const placement = activeCard
		? cardPlacement( {
				activeCard,
				landing,
				rows,
				canPlaceByHand,
				elements,
		  } )
		: null;
	const cardProps = {
		titleField: fieldsById.get( TITLE_FIELD_ID ),
		mediaField: fieldsById.get( view?.mediaField ),
		cardFields,
		onOpen: onOpenRow,
	};

	return (
		<DndContext
			sensors={ sensors }
			accessibility={ accessibility }
			collisionDetection={ boardCollisionDetection }
			measuring={ MEASURING }
			onDragStart={ onDragStart }
			onDragMove={ onDragMove }
			onDragOver={ onDragMove }
			onDragCancel={ onDragCancel }
			onDragEnd={ onDragEnd }
		>
			<div ref={ boardRef } { ...boardContainerProps( view ) }>
				{ columns.map( ( column ) => {
					const canDrop =
						canMoveCards &&
						canDropInColumn( column, elements ) &&
						( ! isGroupSynced ||
							! activeCard ||
							activeCard.column.id === column.id );
					// The placeholder holds the dragged card's place: where it
					// would land, or where it was.
					const placeholderIndex =
						placement?.columnId === column.id
							? placement.index
							: null;
					const placeholder = (
						<DropPlaceholder
							height={ activeCard?.height }
							placeholderRef={ placeholderRef }
						/>
					);
					let shownIndex = 0;
					return (
						<BoardColumn
							key={ column.id }
							column={ column }
							canDrop={ canDrop }
							isDropTarget={
								landing?.column.id === column.id &&
								landing.column.id !== activeCard?.column.id
							}
							footer={ newRowFooter( column ) }
						>
							{ column.rows.map( ( row, index ) => {
								const isHidden =
									activeCard?.column.id === column.id &&
									activeCard.row.id === row.id;
								const placeholderBefore =
									! isHidden &&
									placeholderIndex === shownIndex;
								if ( ! isHidden ) {
									shownIndex += 1;
								}
								return (
									<Fragment key={ row.id }>
										{ placeholderBefore
											? placeholder
											: null }
										<DraggableCard
											column={ column }
											row={ row }
											index={ index }
											isHidden={ isHidden }
											canMove={
												canMoveCards &&
												getReadOnlyState( row ) === null
											}
											canDrop={ canDrop }
											{ ...cardProps }
										/>
									</Fragment>
								);
							} ) }
							{ placeholderIndex !== null &&
							placeholderIndex >= shownIndex
								? placeholder
								: null }
						</BoardColumn>
					);
				} ) }
				{ rows.length === 0 && empty ? (
					<div className="cortext-board__empty">{ empty }</div>
				) : null }
			</div>
			<DragOverlay dropAnimation={ dropAnimation }>
				{ activeCard ? (
					<div className="cortext-drag-lift cortext-drag-lift--card">
						<BoardCard
							item={ activeCard.row }
							isOverlay
							{ ...cardProps }
						/>
					</div>
				) : null }
			</DragOverlay>
		</DndContext>
	);
}
