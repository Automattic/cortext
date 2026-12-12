import {
	createContext,
	useCallback,
	useContext,
	useMemo,
	useState,
} from '@wordpress/element';
import { __, isRTL, sprintf } from '@wordpress/i18n';
import {
	DndContext,
	DragOverlay,
	KeyboardSensor,
	PointerSensor,
	closestCenter,
	pointerWithin,
	useDraggable,
	useDroppable,
	useSensor,
	useSensors,
} from '@dnd-kit/core';

import { getReadOnlyState } from '../../documents/readOnly';
import { daysBetween } from '../../utils/siteDay';
import { TITLE_FIELD_ID } from '../dataViewColumns';
import { valueMatchesFilters } from '../groupedFilters';
import CalendarView, { CalendarCard, dayLabel } from './CalendarView';
import { dateFieldType, resolveDateField } from '../dateLayouts/dateRows';
import { calendarKeyboardCoordinates } from './calendarKeyboard';
import {
	canMoveOnCalendar,
	dateValueForDay,
	shiftDateValue,
} from '../dateLayouts/dateMoves';

const DRAG_ACTIVATION_DISTANCE = 5;

const CalendarDragContext = createContext( {} );

// The day of a card that was grabbed: the day under the pointer on a range
// that spans several days, the day of the list the card was in, or the
// row's first day. Null for a row without a date.
export function grabbedDay( { entry, segment, week, day }, pointerX, rect ) {
	if ( ! entry.start ) {
		return null;
	}
	if ( day ) {
		return day;
	}
	if ( ! segment ) {
		return entry.start;
	}
	const first = week[ segment.column ];
	if ( segment.span === 1 || pointerX === undefined || ! rect?.width ) {
		return first;
	}
	const ratio = ( pointerX - rect.left ) / rect.width;
	const offset = Math.min(
		segment.span - 1,
		Math.max(
			0,
			Math.floor( ( isRTL() ? 1 - ratio : ratio ) * segment.span )
		)
	);
	// The week's shown days, which skip a hidden weekend.
	return week[ segment.column + offset ];
}

function DraggableCard( { dragId, entry, segment, week, day, cardProps } ) {
	const { canMove } = useContext( CalendarDragContext );
	const movable = canMove( entry.row );
	const {
		attributes,
		listeners,
		setNodeRef,
		setActivatorNodeRef,
		isDragging,
	} = useDraggable( {
		id: dragId,
		data: { entry, segment, week, day, cardProps },
		disabled: ! movable,
	} );

	return (
		<CalendarCard
			ref={ setNodeRef }
			entry={ entry }
			cardProps={ cardProps }
			isDragging={ isDragging }
			drag={
				movable
					? { attributes, listeners, setActivatorNodeRef }
					: undefined
			}
		/>
	);
}

function DroppableDay( { day, className, style, children } ) {
	const { canDrop, dropRange, newRowFor } = useContext( CalendarDragContext );
	const { setNodeRef } = useDroppable( {
		id: `day:${ day }`,
		data: { day },
		disabled: ! canDrop,
	} );

	return (
		<div
			ref={ setNodeRef }
			className={
				className +
				( dropRange && day >= dropRange.start && day <= dropRange.end
					? ' is-drop-target'
					: '' )
			}
			style={ style }
		>
			{ children }
			{ newRowFor?.( day ) }
		</div>
	);
}

const COMPONENTS = { Card: DraggableCard, Day: DroppableDay };

// The day under the pointer; a keyboard drag has no pointer, so the day
// nearest the card.
function calendarCollisionDetection( args ) {
	const collisions = pointerWithin( args );
	return collisions.length > 0 ? collisions : closestCenter( args );
}

// The calendar in the app. With `onMoveRow`, cards move to another day and
// take its date: a range moves whole, and a row without a date gets the
// day it lands on. Rows that are locked, archived or in the trash stay,
// and so does every row when the calendar shows a date nobody edits, like
// Created. `renderNewRow` renders a day's button that creates a row on it,
// unless the view's `filters` would hide that row.
export default function CalendarLayout( {
	onMoveRow,
	renderNewRow,
	filters,
	...props
} ) {
	const { fields, layout } = props;
	const dateField = resolveDateField( fields, layout?.dateField );
	const titleField = useMemo(
		() => fields.find( ( field ) => field.id === TITLE_FIELD_ID ),
		[ fields ]
	);
	const canDrop = Boolean( onMoveRow ) && canMoveOnCalendar( dateField );
	const [ active, setActive ] = useState( null );
	const [ overDay, setOverDay ] = useState( null );
	const sensors = useSensors(
		useSensor( PointerSensor, {
			activationConstraint: { distance: DRAG_ACTIVATION_DISTANCE },
		} ),
		useSensor( KeyboardSensor, {
			coordinateGetter: calendarKeyboardCoordinates,
		} )
	);

	const canMove = useCallback(
		( row ) => canDrop && getReadOnlyState( row ) === null,
		[ canDrop ]
	);
	const newRowFor = useCallback(
		( day ) => {
			if ( ! renderNewRow || ! canMoveOnCalendar( dateField ) ) {
				return null;
			}
			const value = dateValueForDay( day, dateFieldType( dateField ) );
			if ( ! valueMatchesFilters( dateField, value, filters ) ) {
				return null;
			}
			return renderNewRow(
				{ [ dateField.id ]: value },
				sprintf(
					/* translators: %s: a day */
					__( 'New document on %s', 'cortext' ),
					dayLabel( day )
				)
			);
		},
		[ dateField, filters, renderNewRow ]
	);
	// The days a dragged row will cover where it is dropped.
	const dropRange = useMemo( () => {
		if ( ! active || ! overDay ) {
			return null;
		}
		if ( ! active.from ) {
			return { start: overDay, end: overDay };
		}
		const days = daysBetween( active.from, overDay );
		return {
			start: addDays( active.entry.start, days ),
			end: addDays( active.entry.end, days ),
		};
	}, [ active, overDay ] );
	const context = useMemo(
		() => ( { canMove, canDrop, dropRange, newRowFor } ),
		[ canMove, canDrop, dropRange, newRowFor ]
	);

	const titleOf = useCallback(
		( row ) =>
			titleField?.getValue?.( { item: row } )?.trim?.() ||
			__( '(untitled)', 'cortext' ),
		[ titleField ]
	);
	const announcements = useMemo( () => {
		const title = ( item ) => titleOf( item.data.current.entry.row );
		return {
			onDragStart: ( { active: item } ) =>
				sprintf(
					/* translators: %s: document title */
					__( 'Picked up %s.', 'cortext' ),
					title( item )
				),
			onDragOver: ( { active: item, over } ) =>
				over
					? sprintf(
							/* translators: 1: document title, 2: a day */
							__( '%1$s is over %2$s.', 'cortext' ),
							title( item ),
							dayLabel( over.data.current.day )
					  )
					: sprintf(
							/* translators: %s: document title */
							__( '%s is not over a day.', 'cortext' ),
							title( item )
					  ),
			onDragEnd: ( { active: item, over } ) =>
				over
					? sprintf(
							/* translators: 1: document title, 2: a day */
							__( '%1$s moved to %2$s.', 'cortext' ),
							title( item ),
							dayLabel( over.data.current.day )
					  )
					: sprintf(
							/* translators: %s: document title */
							__( '%s stayed where it was.', 'cortext' ),
							title( item )
					  ),
			onDragCancel: ( { active: item } ) =>
				sprintf(
					/* translators: %s: document title */
					__( '%s stayed where it was.', 'cortext' ),
					title( item )
				),
		};
	}, [ titleOf ] );

	const onDragStart = useCallback( ( { active: item, activatorEvent } ) => {
		const data = item.data.current;
		// dnd-kit hasn't measured the card yet when the drag starts.
		const card = activatorEvent?.target?.closest?.(
			'.cortext-calendar__card'
		);
		const rect = card?.getBoundingClientRect();
		const from = grabbedDay( data, activatorEvent?.clientX, rect );
		// A range's copy is one day wide, on the day it was grabbed by, so
		// it reads as the card in hand rather than a slice of the week.
		const span = data.segment?.span ?? 1;
		const dayWidth = rect?.width ? rect.width / span : null;
		setActive( {
			...data,
			from,
			overlay:
				span > 1 && dayWidth
					? {
							width: dayWidth,
							marginInlineStart:
								( data.week.indexOf( from ) -
									data.segment.column ) *
								dayWidth,
					  }
					: null,
		} );
	}, [] );
	const onDragOver = useCallback(
		( { over } ) => setOverDay( over?.data.current?.day ?? null ),
		[]
	);
	const onDragCancel = useCallback( () => {
		setActive( null );
		setOverDay( null );
	}, [] );
	const onDragEnd = useCallback(
		( { over } ) => {
			const moving = active;
			setActive( null );
			setOverDay( null );
			const to = over?.data.current?.day;
			if ( ! moving || ! to ) {
				return;
			}
			const { row } = moving.entry;
			let value;
			if ( ! moving.from ) {
				value = dateValueForDay( to, dateFieldType( dateField ) );
			} else {
				const days = daysBetween( moving.from, to );
				if ( days === 0 ) {
					return;
				}
				value = shiftDateValue(
					dateField.getValue( { item: row } ),
					dateFieldType( dateField ),
					days
				);
			}
			onMoveRow( row, dateField.id, value );
		},
		[ active, dateField, onMoveRow ]
	);

	return (
		<CalendarDragContext.Provider value={ context }>
			<DndContext
				sensors={ sensors }
				collisionDetection={ calendarCollisionDetection }
				accessibility={ { announcements } }
				onDragStart={ onDragStart }
				onDragOver={ onDragOver }
				onDragCancel={ onDragCancel }
				onDragEnd={ onDragEnd }
			>
				<CalendarView { ...props } components={ COMPONENTS } />
				<DragOverlay dropAnimation={ null }>
					{ active ? (
						<div style={ active.overlay ?? undefined }>
							<CalendarCard
								entry={ active.entry }
								cardProps={ active.cardProps }
								isOverlay
							/>
						</div>
					) : null }
				</DragOverlay>
			</DndContext>
		</CalendarDragContext.Provider>
	);
}
