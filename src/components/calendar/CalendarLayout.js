import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { __, isRTL, sprintf } from '@wordpress/i18n';
import {
	DndContext,
	DragOverlay,
	KeyboardSensor,
	PointerSensor,
	closestCenter,
	getClientRect,
	pointerWithin,
	rectIntersection,
	useDndContext,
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
import { addDays, daysBetween, formatClock } from '../../utils/siteDay';
import { isCardGrabTarget } from '../board/BoardCard';
import { TITLE_FIELD_ID } from '../dataViewColumns';
import dragAnnouncements from '../dragAnnouncements';
import draggedCardBoxes, { DRAGGED_CARD_MEASURING } from '../draggedCardBoxes';
import { DROP_MOVE_DURATION, DROP_RETURN_DURATION } from '../dropLanding';
import useCardSlide from '../../hooks/useCardSlide';
import useDropLanding from '../../hooks/useDropLanding';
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
	shiftDateTime,
	shiftDateValue,
	timeRangeValue,
} from '../dateLayouts/dateMoves';
import { HOUR_HEIGHT, SNAP_MINUTES, snap, timeOf } from './hours';
import cancelOnEscape from '../dateLayouts/cancelOnEscape';

const DRAG_ACTIVATION_DISTANCE = 5;

const CalendarDragContext = createContext( {} );

// Keeps the release of a cancelled drag from opening the row under it: the
// browser still sends a click then. dnd-kit stops that click for a moment
// only, and the pointer may be held for longer.
function ignoreReleaseClick( { target } ) {
	const doc = target.ownerDocument;
	const controller = new AbortController();
	const options = { capture: true, signal: controller.signal };
	doc.addEventListener(
		'click',
		( event ) => {
			// Zero from the keyboard.
			if ( event.detail ) {
				event.stopPropagation();
			}
		},
		options
	);
	doc.addEventListener( 'pointerdown', () => controller.abort(), options );
}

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
				cancelOnEscape( event, () => {
					setDragging( null );
					setPreview( null );
				} );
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
	const { canMove, titleOf, draggedId } = useContext( CalendarDragContext );
	const nodeRef = useRef( null );
	const movable = canMove( entry.row );
	const {
		attributes,
		listeners,
		setNodeRef,
		setActivatorNodeRef,
		isDragging,
	} = useDraggable( {
		id: dragId,
		data: { dragId, nodeRef, entry, segment, week, day, cardProps },
		disabled: ! movable,
	} );

	const ref = useCallback(
		( node ) => {
			nodeRef.current = node;
			setNodeRef( node );
		},
		[ setNodeRef ]
	);

	const card = (
		<CalendarCard
			ref={ ref }
			entry={ entry }
			cardProps={ cardProps }
			// Until the drop lands, a little after the drag ends.
			isDragging={ isDragging || draggedId === dragId }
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
	const { canDrop, newRowFor, preview, selection, select, canSelect } =
		useContext( CalendarDragContext );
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
				( preview === day ? ' is-drop-target' : '' ) +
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

// Turns a pointer's travel into days across the hour columns and minutes
// down them, in steps of a quarter of an hour.
function travel( event, start, columnWidth ) {
	const direction = isRTL() ? -1 : 1;
	return {
		days: Math.round(
			( ( event.clientX - start.x ) * direction ) / columnWidth
		),
		minutes: snap( ( ( event.clientY - start.y ) / HOUR_HEIGHT ) * 60 ),
		distance: Math.hypot(
			event.clientX - start.x,
			event.clientY - start.y
		),
	};
}

// A row on the hours that moves to another time or day when dragged, and
// whose bottom edge changes when it ends. With the keyboard, on its handle,
// up and down move it a quarter of an hour (an hour with Shift), left and
// right a day, and Enter opens it; on its bottom edge, up and down change
// when it ends.
function EditableTimedEvent( { event, cardProps } ) {
	const {
		canMove,
		moveTime,
		titleOf,
		hoursInstructionsId,
		endInstructionsId,
		refocus,
	} = useContext( CalendarDragContext );
	const { row } = event.entry;
	const movable = canMove( row );
	const [ drag, setDrag ] = useState( null );
	const bodyRef = useRef( null );

	// A row moved to another day with the keyboard comes back here, in that
	// day's column: its handle takes the focus again.
	useEffect( () => {
		if ( movable && refocus.current === row.id ) {
			refocus.current = null;
			bodyRef.current
				?.querySelector( '.cortext-board__card-handle' )
				?.focus();
		}
	}, [ movable, refocus, row.id ] );

	if ( ! movable ) {
		return <CalendarCard entry={ event.entry } cardProps={ cardProps } />;
	}

	const start = ( mode ) => ( pointer ) => {
		if (
			pointer.button !== 0 ||
			( mode === 'move' && ! isCardGrabTarget( pointer.target ) )
		) {
			return;
		}
		pointer.preventDefault();
		pointer.stopPropagation();
		const column = pointer.currentTarget.closest(
			'.cortext-calendar__hour-column'
		);
		pointer.currentTarget.setPointerCapture?.( pointer.pointerId );
		setDrag( {
			mode,
			x: pointer.clientX,
			y: pointer.clientY,
			width: column?.offsetWidth || 1,
			days: 0,
			minutes: 0,
			distance: 0,
		} );
		cancelOnEscape( pointer, () => setDrag( null ) );
	};
	const move = ( pointer ) => {
		if ( drag ) {
			setDrag( { ...drag, ...travel( pointer, drag, drag.width ) } );
		}
	};
	const end = () => {
		if ( ! drag ) {
			return;
		}
		setDrag( null );
		if ( drag.days || drag.minutes ) {
			moveTime(
				row,
				drag.mode,
				drag.mode === 'move' ? drag.days : 0,
				drag.minutes
			);
		} else if ( drag.distance < 4 && drag.mode === 'move' ) {
			cardProps.onOpen?.( row );
		}
	};
	const keys = ( mode ) => ( key ) => {
		if ( key.key === 'Enter' && mode === 'move' ) {
			key.preventDefault();
			cardProps.onOpen?.( row );
			return;
		}
		const minutes = { ArrowUp: -1, ArrowDown: 1 }[ key.key ];
		const days = { ArrowLeft: -1, ArrowRight: 1 }[ key.key ];
		if ( ! minutes && ( ! days || mode === 'end' ) ) {
			return;
		}
		// Taken in the capture phase, or the editor moves the caret.
		key.preventDefault();
		key.stopPropagation();
		const step = ( days ?? 0 ) * ( isRTL() ? -1 : 1 );
		if ( step ) {
			// Only to a day on screen, where the row and its focus can follow.
			const target = addDays( event.entry.start, step );
			if (
				! bodyRef.current
					?.closest( '.cortext-calendar' )
					?.querySelector(
						`.cortext-calendar__hour-column[data-day="${ target }"]`
					)
			) {
				return;
			}
			refocus.current = row.id;
		}
		moveTime(
			row,
			mode,
			step,
			( minutes ?? 0 ) * ( key.shiftKey ? 60 : SNAP_MINUTES )
		);
	};

	let style;
	if ( drag?.mode === 'move' ) {
		style = {
			transform: `translate(${
				drag.days * drag.width * ( isRTL() ? -1 : 1 )
			}px, ${ ( drag.minutes / 60 ) * HOUR_HEIGHT }px)`,
		};
	} else if ( drag?.mode === 'end' ) {
		style = {
			height: `calc(100% + ${ ( drag.minutes / 60 ) * HOUR_HEIGHT }px)`,
		};
	}

	return (
		<div
			ref={ bodyRef }
			className={
				'cortext-calendar__event-body' + ( drag ? ' is-moving' : '' )
			}
			style={ style }
			onPointerDown={ start( 'move' ) }
			onPointerMove={ move }
			onPointerUp={ end }
			onPointerCancel={ () => setDrag( null ) }
			onKeyDownCapture={ ( key ) => {
				if ( key.target.closest?.( '.cortext-board__card-handle' ) ) {
					keys( 'move' )( key );
				}
			} }
		>
			<CalendarCard
				entry={ event.entry }
				cardProps={ { ...cardProps, onOpen: undefined } }
				drag={ {
					attributes: {
						'aria-describedby': hoursInstructionsId,
					},
					listeners: {},
					setActivatorNodeRef: () => {},
				} }
			/>
			<button
				type="button"
				className="cortext-calendar__event-edge"
				aria-label={ sprintf(
					/* translators: %s: document title */
					__( 'End of %s', 'cortext' ),
					titleOf( row )
				) }
				aria-describedby={ endInstructionsId }
				onPointerDown={ start( 'end' ) }
				onKeyDownCapture={ keys( 'end' ) }
			/>
		</div>
	);
}

// A day's column of hours. Pressing on an hour and letting go on a later
// one creates a row from one to the other.
function EditableHourColumn( { day, label, children } ) {
	const { canSelect, createAtTimes } = useContext( CalendarDragContext );
	const [ selecting, setSelecting ] = useState( null );
	const minuteAt = ( pointer ) => {
		const rect = pointer.currentTarget.getBoundingClientRect();
		return snap( ( ( pointer.clientY - rect.top ) / HOUR_HEIGHT ) * 60 );
	};
	const handlers = canSelect
		? {
				onPointerDown: ( pointer ) => {
					if (
						pointer.button !== 0 ||
						pointer.target !== pointer.currentTarget
					) {
						return;
					}
					// Otherwise the browser starts dragging the block the
					// calendar is in, and cancels the pointer.
					pointer.preventDefault();
					pointer.currentTarget.setPointerCapture?.(
						pointer.pointerId
					);
					const minute = minuteAt( pointer );
					setSelecting( { from: minute, to: minute } );
					cancelOnEscape( pointer, () => setSelecting( null ) );
				},
				onPointerMove: ( pointer ) => {
					if ( selecting ) {
						setSelecting( {
							...selecting,
							to: minuteAt( pointer ),
						} );
					}
				},
				onPointerUp: () => {
					if ( ! selecting ) {
						return;
					}
					setSelecting( null );
					const [ from, to ] = [ selecting.from, selecting.to ].sort(
						( a, b ) => a - b
					);
					if ( to - from >= SNAP_MINUTES ) {
						createAtTimes( day, timeOf( from ), timeOf( to ) );
					}
				},
				onPointerCancel: () => setSelecting( null ),
		  }
		: {};
	const [ top, bottom ] = selecting
		? [ selecting.from, selecting.to ].sort( ( a, b ) => a - b )
		: [];

	return (
		<div
			className="cortext-calendar__hour-column"
			role="group"
			aria-label={ label }
			data-day={ day }
			{ ...handlers }
		>
			{ children }
			{ selecting ? (
				<div
					className="cortext-calendar__event-preview"
					style={ {
						top: ( top / 60 ) * HOUR_HEIGHT,
						height: ( ( bottom - top ) / 60 ) * HOUR_HEIGHT,
					} }
				/>
			) : null }
		</div>
	);
}

const COMPONENTS = {
	Card: DraggableCard,
	Day: DroppableDay,
	Event: EditableTimedEvent,
	Slot: EditableHourColumn,
};

// A week grows to make room for the drop, which moves the ones below it, so
// the days are measured again.
function MeasuredDays( { overDay } ) {
	const { measureDroppableContainers } = useDndContext();
	useLayoutEffect(
		() => measureDroppableContainers(),
		[ measureDroppableContainers, overDay ]
	);
	return null;
}

// Where each card sits in its week, to slide the ones that move while a card
// is dragged.
function cardPositions( calendar ) {
	const positions = new Map();
	calendar
		?.querySelectorAll( '.cortext-calendar__week' )
		.forEach( ( week, weekIndex ) => {
			week.querySelectorAll( '[data-item]' ).forEach( ( card ) =>
				positions.set( `${ weekIndex }:${ card.dataset.item }`, {
					card,
					top: card.offsetTop,
					left: card.offsetLeft,
				} )
			);
		} );
	return positions;
}

// The day under the pointer, or on the line between two days, the one the
// card overlaps most. A keyboard drag has no pointer, so it takes the day
// nearest the card.
function dayCollisions( args ) {
	if ( ! args.pointerCoordinates ) {
		return closestCenter( args );
	}
	const collisions = pointerWithin( args );
	return collisions.length > 0 ? collisions : rectIntersection( args );
}

// How far the calendar's frame is from the page a card is dragged from. The
// list behind a day's "more" opens in the page around the canvas, where the
// pointer is measured from another corner.
function frameOffset( card, calendar ) {
	const doc = calendar?.ownerDocument;
	const frame = doc?.defaultView?.frameElement;
	if ( ! card || ! frame || card.ownerDocument === doc ) {
		return { x: 0, y: 0 };
	}
	const { left, top } = frame.getBoundingClientRect();
	return { x: left, y: top };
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
	const hoursInstructionsId = useInstanceId(
		CalendarLayout,
		'cortext-calendar-hours-instructions'
	);
	const endInstructionsId = useInstanceId(
		CalendarLayout,
		'cortext-calendar-end-instructions'
	);
	// The row whose handle takes the focus back after a keyboard move to
	// another day remounts it.
	const refocus = useRef( null );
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
				cancelOnEscape( event, () => setSelecting( null ) );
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
	const hour12 = dateField.cortextFormat?.hour12 ?? true;
	const moveTime = useCallback(
		( row, mode, days, minutes ) => {
			const value = dateField.getValue( { item: row } );
			const next = shiftDateTime( value, mode, days, minutes );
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
					/* translators: 1: document title, 2: a day, 3: a time, 4: a time */
					__( '%1$s: %2$s, %3$s to %4$s.', 'cortext' ),
					titleOf( row ),
					dayLabel( range.start ),
					formatClock( range.time, { hour12 } ),
					formatClock( range.endTime ?? range.time, { hour12 } )
				)
			);
		},
		[ dateField, hour12, onMoveRow, titleOf ]
	);
	const createAtTimes = useCallback(
		( day, from, to ) =>
			onCreateRow( {
				[ dateField.id ]: timeRangeValue( day, from, to ),
			} ),
		[ dateField, onCreateRow ]
	);
	// The value the dragged row takes on a day, or undefined where it would
	// keep the one it has.
	const valueOn = useCallback(
		( { entry, from }, to ) => {
			if ( ! to || to === from ) {
				return undefined;
			}
			return from
				? shiftDateValue(
						dateField.getValue( { item: entry.row } ),
						type,
						daysBetween( from, to )
				  )
				: dateValueForDay( to, type );
		},
		[ dateField, type ]
	);
	// The row as it would be after the drop; back where it was when it isn't
	// over a day.
	const drag = useMemo( () => {
		if ( ! active ) {
			return null;
		}
		const { row } = active.entry;
		const value = valueOn( active, overDay );
		return {
			...active,
			inMore: active.dragId.startsWith( 'more:' ),
			row:
				value === undefined
					? row
					: {
							...row,
							meta: { ...row.meta, [ dateField.id ]: value },
					  },
		};
	}, [ active, overDay, valueOn, dateField ] );
	const context = useMemo(
		() => ( {
			moveTime,
			createAtTimes,
			canMove,
			canDrop,
			draggedId: active?.dragId,
			newRowFor,
			titleOf,
			resize,
			preview,
			setPreview,
			instructionsId,
			hoursInstructionsId,
			endInstructionsId,
			refocus,
			canSelect,
			select,
			selection,
		} ),
		[
			moveTime,
			createAtTimes,
			canMove,
			canDrop,
			active?.dragId,
			newRowFor,
			titleOf,
			resize,
			preview,
			instructionsId,
			hoursInstructionsId,
			endInstructionsId,
			canSelect,
			select,
			selection,
		]
	);

	const announcements = useMemo(
		() =>
			dragAnnouncements( ( item ) => {
				const { entry, day } = item.data.current;
				return entry ? titleOf( entry.row ) : dayLabel( day );
			} ),
		[ titleOf ]
	);

	const calendarRef = useRef( null );
	const offsetRef = useRef( { x: 0, y: 0 } );
	const collisionDetection = useCallback( ( args ) => {
		const { pointerCoordinates: pointer } = args;
		const { x, y } = offsetRef.current;
		return dayCollisions( {
			...args,
			pointerCoordinates: pointer && {
				x: pointer.x - x,
				y: pointer.y - y,
			},
		} );
	}, [] );
	const modifiers = useMemo(
		() => [
			( { transform } ) => ( {
				...transform,
				x: transform.x - offsetRef.current.x,
				y: transform.y - offsetRef.current.y,
			} ),
		],
		[]
	);
	const cardRefocus = useRef( null );
	const startSliding = useCardSlide( {
		isDragging: Boolean( active ),
		containerRef: calendarRef,
		getPositions: cardPositions,
	} );
	const { dropAnimation, prepareLanding, finishLanding } = useDropLanding( {
		getTarget: () =>
			calendarRef.current
				?.querySelector( '.cortext-board__drop-placeholder' )
				?.getBoundingClientRect(),
	} );
	// Lands the drop: the card leaves the drag, and `move` saves it. With
	// motion, the dragged card first slides onto its outline.
	const startLanding = useCallback(
		( move ) => {
			const card = active;
			prepareLanding(
				() => {
					draggedCardBoxes.delete( card?.nodeRef.current );
					setActive( null );
					setOverDay( null );
					move?.();
					if ( card?.fromKeyboard ) {
						cardRefocus.current = card.entry.row.id;
					}
				},
				{
					duration: move ? DROP_MOVE_DURATION : DROP_RETURN_DURATION,
					ownerWindow:
						calendarRef.current?.ownerDocument?.defaultView ??
						window,
				}
			);
		},
		[ active, prepareLanding ]
	);
	// The card was hidden while it was dragged, so the handle a keyboard drag
	// started from lost focus. It gets it back once the card shows again; a
	// move may take a render or two to get there.
	useLayoutEffect( () => {
		if ( active || cardRefocus.current === null ) {
			return;
		}
		const handle = calendarRef.current?.querySelector(
			`[data-item="${ cardRefocus.current }"] .cortext-board__card-handle`
		);
		if ( handle ) {
			cardRefocus.current = null;
			handle.focus();
			return;
		}
		// The drop went under a day's "more", and the focus is elsewhere.
		const doc = calendarRef.current?.ownerDocument;
		if ( doc && doc.activeElement !== doc.body ) {
			cardRefocus.current = null;
		}
	} );

	const onDragStart = useCallback(
		( { active: item, activatorEvent } ) => {
			// A new drag lands the last drop at once.
			finishLanding();
			cardRefocus.current = null;
			startSliding();
			const data = item.data.current;
			offsetRef.current = frameOffset(
				data.nodeRef.current,
				calendarRef.current
			);
			const box = data.nodeRef.current
				? getClientRect( data.nodeRef.current )
				: null;
			if ( box ) {
				draggedCardBoxes.set( data.nodeRef.current, box );
			}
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
				height: box?.height,
				fromKeyboard: activatorEvent?.type === 'keydown',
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
		},
		[ finishLanding, startSliding ]
	);
	const onDragOver = useCallback(
		( { over } ) => setOverDay( over?.data.current?.day ?? null ),
		[]
	);
	const onDragCancel = useCallback(
		( { activatorEvent } ) => {
			setOverDay( null );
			startLanding();
			if ( activatorEvent.type === 'pointerdown' ) {
				ignoreReleaseClick( activatorEvent );
			}
		},
		[ startLanding ]
	);
	const onDragEnd = useCallback(
		( { over } ) => {
			const to = over?.data.current?.day;
			const value = active ? valueOn( active, to ) : undefined;
			setOverDay( value === undefined ? null : to );
			startLanding(
				value === undefined
					? null
					: () => onMoveRow( active.entry.row, dateField.id, value )
			);
		},
		[ active, dateField, onMoveRow, startLanding, valueOn ]
	);

	return (
		<CalendarDragContext.Provider value={ context }>
			<VisuallyHidden id={ instructionsId }>
				{ __(
					'Use the left and right arrows to move by a day, and up and down to move by a week.',
					'cortext'
				) }
			</VisuallyHidden>
			<VisuallyHidden id={ hoursInstructionsId }>
				{ __(
					'Use the up and down arrows to move by a quarter of an hour, or an hour with Shift, the left and right arrows to move by a day, and Enter to open.',
					'cortext'
				) }
			</VisuallyHidden>
			<VisuallyHidden id={ endInstructionsId }>
				{ __(
					'Use the up and down arrows to change when it ends by a quarter of an hour, or an hour with Shift.',
					'cortext'
				) }
			</VisuallyHidden>
			<DndContext
				sensors={ sensors }
				collisionDetection={ collisionDetection }
				modifiers={ modifiers }
				measuring={ DRAGGED_CARD_MEASURING }
				accessibility={ { announcements } }
				onDragStart={ onDragStart }
				onDragOver={ onDragOver }
				onDragCancel={ onDragCancel }
				onDragEnd={ onDragEnd }
			>
				{ active ? <MeasuredDays overDay={ overDay } /> : null }
				<CalendarView
					{ ...props }
					components={ COMPONENTS }
					drag={ drag }
					calendarRef={ calendarRef }
				/>
				<DragOverlay dropAnimation={ dropAnimation }>
					{ active ? (
						<div
							className="cortext-drag-lift cortext-drag-lift--card"
							style={ active.overlay ?? undefined }
						>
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
