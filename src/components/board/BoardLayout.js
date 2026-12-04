import {
	Fragment,
	useCallback,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import {
	DndContext,
	DragOverlay,
	KeyboardSensor,
	PointerSensor,
	closestCenter,
	pointerWithin,
	rectIntersection,
	useDraggable,
	useDroppable,
	useSensor,
	useSensors,
} from '@dnd-kit/core';

import Chip from '../fields/Chip';
import { TITLE_FIELD_ID } from '../dataViewColumns';
import { getReadOnlyState } from '../../documents/readOnly';
import BoardCard from './BoardCard';
import { boardColumns, resolveBoardGroupField } from './boardColumns';
import { boardKeyboardCoordinates } from './boardKeyboard';
import { valueMatchesFilters } from '../groupedFilters';
import {
	canDropInColumn,
	neighborsForDrop,
	nextValueForMove,
	valueForNewRow,
} from './boardMoves';

const DRAG_ACTIVATION_DISTANCE = 5;

function ColumnHeading( { column } ) {
	if ( column.value === null ) {
		return (
			<span className="cortext-board__column-label">
				{ column.label }
			</span>
		);
	}
	return (
		<Chip
			label={ column.label }
			color={ column.color }
			group={ column.group }
			statusIcon={ column.statusIcon }
		/>
	);
}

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
	...cardProps
} ) {
	const id = cardDragId( column, row );
	const {
		attributes,
		listeners,
		setNodeRef: setDragNodeRef,
		setActivatorNodeRef,
		isDragging,
	} = useDraggable( {
		id,
		data: { column, row },
		disabled: ! canMove,
	} );
	const { setNodeRef: setDropNodeRef } = useDroppable( {
		id: `drop:${ id }`,
		data: { column, index },
		disabled: ! canDrop,
	} );
	const setNodeRef = useCallback(
		( node ) => {
			setDragNodeRef( node );
			setDropNodeRef( node );
		},
		[ setDragNodeRef, setDropNodeRef ]
	);

	return (
		<BoardCard
			ref={ setNodeRef }
			item={ row }
			isDragging={ isDragging }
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
			className={
				'cortext-board__column' +
				( isDropTarget ? ' is-drop-target' : '' )
			}
			aria-label={ column.label }
		>
			<header className="cortext-board__column-header">
				<ColumnHeading column={ column } />
				<span
					className="cortext-board__column-count"
					aria-label={ sprintf(
						/* translators: %d: number of documents in a board column. */
						_n(
							'%d document',
							'%d documents',
							column.rows.length,
							'cortext'
						),
						column.rows.length
					) }
				>
					{ column.rows.length }
				</span>
			</header>
			<div className="cortext-board__cards">{ children }</div>
			{ footer }
		</section>
	);
}

function isCardTarget( collision ) {
	return String( collision.id ).startsWith( 'drop:' );
}

// Prefer the card under the pointer, then its column; fall back to overlap
// for keyboard drags and for cards dropped in the gap between columns.
function boardCollisionDetection( args ) {
	const pointerCollisions = pointerWithin( args );
	const collisions =
		pointerCollisions.length > 0
			? pointerCollisions
			: rectIntersection( args );
	const cards = collisions.filter( isCardTarget );
	const columns = collisions.filter(
		( collision ) => ! isCardTarget( collision )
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
	const [ landing, setLanding ] = useState( null );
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

	const onDragStart = useCallback( ( { active } ) => {
		setActiveCard( active.data.current );
	}, [] );
	const onDragMove = useCallback(
		( { active, over } ) => updateLanding( dropTarget( active, over ) ),
		[ updateLanding ]
	);
	const onDragCancel = useCallback( () => {
		setActiveCard( null );
		updateLanding( null );
	}, [ updateLanding ] );
	const onDragEnd = useCallback(
		( { active, over } ) => {
			setActiveCard( null );
			updateLanding( null );
			const { row, column: from } = active.data.current ?? {};
			const target = dropTarget( active, over );
			if ( ! target ) {
				return;
			}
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
				onMoveRow( row, groupField.id, value, position );
			}
		},
		[ canPlaceByHand, elements, groupField, onMoveRow, updateLanding ]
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
	const canMoveCards = Boolean( onMoveRow );
	const cardProps = {
		titleField: fieldsById.get( TITLE_FIELD_ID ),
		mediaField: fieldsById.get( view?.mediaField ),
		cardFields,
		onOpen: onOpenRow,
	};
	const density = view?.layout?.density;

	return (
		<DndContext
			sensors={ sensors }
			collisionDetection={ boardCollisionDetection }
			onDragStart={ onDragStart }
			onDragMove={ onDragMove }
			onDragOver={ onDragMove }
			onDragCancel={ onDragCancel }
			onDragEnd={ onDragEnd }
		>
			<div
				className={
					'cortext-board' +
					( density ? ` cortext-board--${ density }` : '' )
				}
				style={ {
					'--cortext-board-column-width': `${
						view?.layout?.previewSize ?? 230
					}px`,
				} }
			>
				{ columns.map( ( column ) => {
					const canDrop =
						canMoveCards && canDropInColumn( column, elements );
					// The line shows only where a drop would change the
					// card's place.
					const landingIndex =
						canPlaceByHand &&
						landing?.column.id === column.id &&
						neighborsForDrop(
							column.rows,
							activeCard?.row.id,
							landing.index
						)
							? landing.index
							: null;
					const indicator = (
						<div
							className="cortext-board__drop-indicator"
							aria-hidden="true"
						/>
					);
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
							{ column.rows.map( ( row, index ) => (
								<Fragment key={ row.id }>
									{ landingIndex === index
										? indicator
										: null }
									<DraggableCard
										column={ column }
										row={ row }
										index={ index }
										canMove={
											canMoveCards &&
											getReadOnlyState( row ) === null
										}
										canDrop={ canDrop }
										{ ...cardProps }
									/>
								</Fragment>
							) ) }
							{ landingIndex === column.rows.length
								? indicator
								: null }
						</BoardColumn>
					);
				} ) }
				{ rows.length === 0 && empty ? (
					<div className="cortext-board__empty">{ empty }</div>
				) : null }
			</div>
			<DragOverlay dropAnimation={ null }>
				{ activeCard ? (
					<BoardCard
						item={ activeCard.row }
						isOverlay
						{ ...cardProps }
					/>
				) : null }
			</DragOverlay>
		</DndContext>
	);
}
