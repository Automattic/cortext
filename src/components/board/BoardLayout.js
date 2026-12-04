import { useCallback, useMemo, useState } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import {
	DndContext,
	DragOverlay,
	KeyboardSensor,
	PointerSensor,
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
import { canDropInColumn, nextValueForMove } from './boardMoves';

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

function DraggableCard( { column, row, canMove, ...cardProps } ) {
	const {
		attributes,
		listeners,
		setNodeRef,
		setActivatorNodeRef,
		isDragging,
	} = useDraggable( {
		id: cardDragId( column, row ),
		data: { column, row },
		disabled: ! canMove,
	} );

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

function BoardColumn( { column, canDrop, children } ) {
	const { setNodeRef, isOver } = useDroppable( {
		id: column.id,
		data: { column },
		disabled: ! canDrop,
	} );

	return (
		<section
			ref={ setNodeRef }
			className={
				'cortext-board__column' + ( isOver ? ' is-drop-target' : '' )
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
		</section>
	);
}

// Prefer the column under the pointer; fall back to overlap for keyboard
// drags and for cards dropped in the gap between columns.
function boardCollisionDetection( args ) {
	const pointerCollisions = pointerWithin( args );
	return pointerCollisions.length > 0
		? pointerCollisions
		: rectIntersection( args );
}

// Cortext's board layout: one column per option of a Status, select or
// multiselect property, with a card per row. `view` is the DataViews view the
// toolbar edits (card fields, cover, card size); `layout` holds the board's
// own settings. With `onMoveRow`, cards move between columns and take the
// column's value.
export default function BoardLayout( {
	view,
	layout,
	fields,
	rows,
	optionOverrides,
	onOpenRow,
	onMoveRow,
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
	const onDragCancel = useCallback( () => setActiveCard( null ), [] );
	const onDragEnd = useCallback(
		( { active, over } ) => {
			setActiveCard( null );
			const { row, column: from } = active.data.current ?? {};
			const to = over?.data.current?.column;
			const value = nextValueForMove( {
				field: groupField,
				elements,
				row,
				from,
				to,
			} );
			if ( value !== undefined ) {
				onMoveRow( row, groupField.id, value );
			}
		},
		[ elements, groupField, onMoveRow ]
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
				{ columns.map( ( column ) => (
					<BoardColumn
						key={ column.id }
						column={ column }
						canDrop={
							canMoveCards && canDropInColumn( column, elements )
						}
					>
						{ column.rows.map( ( row ) => (
							<DraggableCard
								key={ row.id }
								column={ column }
								row={ row }
								canMove={
									canMoveCards &&
									getReadOnlyState( row ) === null
								}
								{ ...cardProps }
							/>
						) ) }
					</BoardColumn>
				) ) }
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
