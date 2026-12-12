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

import { speak } from '@wordpress/a11y';
import { VisuallyHidden } from '@wordpress/components';
import { useInstanceId } from '@wordpress/compose';

import { getReadOnlyState } from '../../documents/readOnly';
import { joinDateRange } from '../../utils/dateRange';
import { addDays, daysBetween } from '../../utils/siteDay';
import { TITLE_FIELD_ID } from '../dataViewColumns';
import { valueMatchesFilters } from '../groupedFilters';
import CalendarView, { CalendarCard, dayLabel } from './CalendarView';
import {
	dateFieldType,
	resolveDateField,
	rowDays,
} from '../dateLayouts/dateRows';
import { calendarKeyboardCoordinates } from './calendarKeyboard';
import {
	canMoveOnCalendar,
	dateValueForDay,
	shiftDateEdge,
	shiftDateValue,
} from '../dateLayouts/dateMoves';

const DRAG_ACTIVATION_DISTANCE = 5;

const CalendarDragContext = createContext( {} );

// The day cell under a pointer, which may sit in another day's cell while
// the pointer is captured. Cards sit over the cells, not in them, so this
// looks through them.
export function dayUnder( event ) {
	const doc = event.currentTarget.ownerDocument;
	for ( const element of doc.elementsFromPoint(
		event.clientX,
		event.clientY
	) ) {
		const day = element.closest( '[data-day]' );
		if ( day ) {
			return day.getAttribute( 'data-day' );
		}
	}
	return null;
}

// The ends of a card on the grid: drag them, or use the arrow keys on them,
// to change the start or the end of the row's dates.
function CardEdges( { entry, segment, title } ) {
	const { resize, setPreview, instructionsId } =
		useContext( CalendarDragContext );
	const [ dragging, setDragging ] = useState( null );
	const direction = isRTL() ? -1 : 1;

	const edges = [];
	if ( ! segment.continuesBefore ) {
		edges.push( 'start' );
	}
	if ( ! segment.continuesAfter ) {
		edges.push( 'end' );
	}
	const edgeDay = ( edge ) => ( edge === 'start' ? entry.start : entry.end );

	return edges.map( ( edge ) => (
		<button
			key={ edge }
			type="button"
			className={ `cortext-calendar__card-edge is-${ edge }` }
			aria-label={
				edge === 'start'
					? sprintf(
							/* translators: %s: document title */
							__( 'Start of %s', 'cortext' ),
							title
					  )
					: sprintf(
							/* translators: %s: document title */
							__( 'End of %s', 'cortext' ),
							title
					  )
			}
			aria-describedby={ instructionsId }
			onPointerDown={ ( event ) => {
				if ( event.button !== 0 ) {
					return;
				}
				event.preventDefault();
				event.stopPropagation();
				event.currentTarget.setPointerCapture?.( event.pointerId );
				setDragging( edge );
			} }
			onPointerMove={ ( event ) => {
				if ( dragging ) {
					setPreview( dayUnder( event ) );
				}
			} }
			onPointerUp={ ( event ) => {
				if ( ! dragging ) {
					return;
				}
				setDragging( null );
				setPreview( null );
				const to = dayUnder( event );
				if ( to ) {
					resize(
						entry.row,
						edge,
						daysBetween( edgeDay( edge ), to )
					);
				}
			} }
			onPointerCancel={ () => {
				setDragging( null );
				setPreview( null );
			} }
			// The editor's arrow keys move the caret to the next block unless
			// the key is taken first, in the capture phase.
			onKeyDownCapture={ ( event ) => {
				const step = { ArrowLeft: -1, ArrowRight: 1 }[ event.key ];
				const week = { ArrowUp: -7, ArrowDown: 7 }[ event.key ];
				if ( ! step && ! week ) {
					return;
				}
				event.preventDefault();
				resize(
					entry.row,
					edge,
					week ?? step * direction * ( event.shiftKey ? 7 : 1 )
				);
			} }
		/>
	) );
}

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
	const { canMove, titleOf } = useContext( CalendarDragContext );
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

	const card = (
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
	if ( ! movable || ! segment ) {
		return card;
	}
	return (
		<>
			{ card }
			<CardEdges
				entry={ entry }
				segment={ segment }
				title={ titleOf( entry.row ) }
			/>
		</>
	);
}

function DroppableDay( { day, className, style, children } ) {
	const {
		canDrop,
		dropRange,
		newRowFor,
		preview,
		selection,
		select,
		canSelect,
	} = useContext( CalendarDragContext );
	const { setNodeRef } = useDroppable( {
		id: `day:${ day }`,
		data: { day },
		disabled: ! canDrop,
	} );

	return (
		// Pressing on a day and letting go on another creates a row with
		// those dates; the day's "+" is the keyboard path to creating.
		<div
			ref={ setNodeRef }
			data-day={ day }
			className={
				className +
				( ( dropRange &&
					day >= dropRange.start &&
					day <= dropRange.end ) ||
				preview === day
					? ' is-drop-target'
					: '' ) +
				( selection && day >= selection.start && day <= selection.end
					? ' is-selected'
					: '' )
			}
			style={ style }
			{ ...( canSelect ? select( day ) : {} ) }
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
// take its date: a range moves whole, a row without a date gets the day it
// lands on, and the ends of a card change the start and the end. Rows that
// are locked, archived or in the trash stay, and so does every row when the
// calendar shows a date nobody edits, like Created. `renderNewRow` renders
// a day's button that creates a row on it, unless the view's `filters`
// would hide that row. With `onCreateRow`, pressing on one day and letting
// go on another creates a row with those dates.
export default function CalendarLayout( {
	onMoveRow,
	renderNewRow,
	onCreateRow,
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
	const titleOf = useCallback(
		( row ) =>
			titleField?.getValue?.( { item: row } )?.trim?.() ||
			__( '(untitled)', 'cortext' ),
		[ titleField ]
	);
	const type = dateFieldType( dateField );
	const instructionsId = useInstanceId(
		CalendarLayout,
		'cortext-calendar-instructions'
	);
	const [ preview, setPreview ] = useState( null );
	const [ selecting, setSelecting ] = useState( null );
	const canSelect = Boolean( onCreateRow ) && canMoveOnCalendar( dateField );
	const resize = useCallback(
		( row, edge, days ) => {
			if ( ! days ) {
				return;
			}
			const value = dateField.getValue( { item: row } );
			const next = shiftDateEdge( value, type, edge, days );
			if ( next === value ) {
				return;
			}
			onMoveRow( row, dateField.id, next );
			const range = rowDays(
				{ ...row, meta: { ...row.meta, [ dateField.id ]: next } },
				dateField
			);
			speak(
				sprintf(
					/* translators: 1: document title, 2: its dates */
					__( '%1$s: %2$s.', 'cortext' ),
					titleOf( row ),
					range.start === range.end
						? dayLabel( range.start )
						: sprintf(
								/* translators: 1: first day, 2: last day */
								__( '%1$s to %2$s', 'cortext' ),
								dayLabel( range.start ),
								dayLabel( range.end )
						  )
				)
			);
		},
		[ dateField, onMoveRow, titleOf, type ]
	);
	// Pointer handlers for a day: press, drag across days, let go.
	const select = useCallback(
		( day ) => ( {
			onPointerDown: ( event ) => {
				if (
					event.button !== 0 ||
					( event.target !== event.currentTarget &&
						! event.target.matches?.(
							'.cortext-calendar__day-number'
						) )
				) {
					return;
				}
				// Otherwise the browser starts dragging the block the
				// calendar is in, and cancels the pointer.
				event.preventDefault();
				event.currentTarget.setPointerCapture?.( event.pointerId );
				setSelecting( { from: day, to: day } );
			},
			onPointerMove: ( event ) => {
				const to = selecting && dayUnder( event );
				if ( to && to !== selecting.to ) {
					setSelecting( { ...selecting, to } );
				}
			},
			onPointerUp: () => {
				if ( ! selecting ) {
					return;
				}
				setSelecting( null );
				const [ start, end ] = [ selecting.from, selecting.to ].sort();
				if ( start !== end ) {
					onCreateRow( {
						[ dateField.id ]: joinDateRange(
							dateValueForDay( start, type ),
							dateValueForDay( end, type )
						),
					} );
				}
			},
			onPointerCancel: () => setSelecting( null ),
		} ),
		[ dateField, onCreateRow, selecting, type ]
	);
	const selection = selecting
		? ( ( [ start, end ] ) => ( { start, end } ) )(
				[ selecting.from, selecting.to ].sort()
		  )
		: null;
	const context = useMemo(
		() => ( {
			canMove,
			canDrop,
			dropRange,
			newRowFor,
			titleOf,
			resize,
			preview,
			setPreview,
			instructionsId,
			canSelect,
			select,
			selection,
		} ),
		[
			canMove,
			canDrop,
			dropRange,
			newRowFor,
			titleOf,
			resize,
			preview,
			instructionsId,
			canSelect,
			select,
			selection,
		]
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
			<VisuallyHidden id={ instructionsId }>
				{ __(
					'Use the left and right arrows to move by a day, and up and down to move by a week.',
					'cortext'
				) }
			</VisuallyHidden>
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
