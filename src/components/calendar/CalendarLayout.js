import {
	createContext,
	useCallback,
	useContext,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { __, isRTL, sprintf } from '@wordpress/i18n';
import {
	DndContext,
	DragOverlay,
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

import { getReadOnlyState } from '../../documents/readOnly';
import { addDays, daysBetween } from '../../utils/siteDay';
import { TITLE_FIELD_ID } from '../dataViewColumns';
import dragAnnouncements from '../dragAnnouncements';
import draggedCardBoxes, { DRAGGED_CARD_MEASURING } from '../draggedCardBoxes';
import ignoreReleaseClick from '../ignoreReleaseClick';
import PageKeyboardSensor from '../PageKeyboardSensor';
import { DROP_MOVE_DURATION, DROP_RETURN_DURATION } from '../dropLanding';
import { hasUsableFilterValue } from '../../hooks/useCollectionRows';
import useCardSlide from '../../hooks/useCardSlide';
import useDropLanding from '../../hooks/useDropLanding';
import { valueMatchesFilters } from '../groupedFilters';
import CalendarView, { CalendarCard, dayLabel } from './CalendarView';
import {
	calendarDateType,
	isCalendarDateField,
	resolveCalendarDateField,
} from './calendarGrid';
import { calendarKeyboardCoordinates } from './calendarKeyboard';
import {
	canMoveOnCalendar,
	dateValueForDay,
	shiftDateValue,
} from './calendarMoves';
import MissingDateHint from './MissingDateHint';

const DRAG_ACTIVATION_DISTANCE = 5;
const SYSTEM_DATE_IDS = [ 'created_at', 'modified_at' ];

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
	return addDays( first, offset );
}

function DraggableCard( { dragId, entry, segment, week, day, cardProps } ) {
	const { canMove, draggedId } = useContext( CalendarDragContext );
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

	return (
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
}

function DroppableDay( { day, className, style, children } ) {
	const { canDrop, newRowFor } = useContext( CalendarDragContext );
	const { setNodeRef } = useDroppable( {
		id: `day:${ day }`,
		data: { day },
		disabled: ! canDrop,
	} );

	return (
		<div ref={ setNodeRef } className={ className } style={ style }>
			{ children }
			{ newRowFor?.( day ) }
		</div>
	);
}

const COMPONENTS = { Card: DraggableCard, Day: DroppableDay };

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
// take its date: a range moves whole, and a row without a date gets the
// day it lands on. Rows that are locked, archived or in the trash stay,
// and so does every row when the calendar shows a date nobody edits, like
// Created. `renderNewRow` renders a day's button that creates a row on it,
// unless the view's `filters` would hide that row.
export default function CalendarLayout( {
	collectionId,
	onMoveRow,
	renderNewRow,
	filters,
	...props
} ) {
	const { fields, layout, onChangeSettings } = props;
	// The view may change while a property is being created.
	const onChangeSettingsRef = useRef( onChangeSettings );
	onChangeSettingsRef.current = onChangeSettings;
	const dateField = resolveCalendarDateField( fields, layout?.dateField );
	const titleField = useMemo(
		() => fields.find( ( field ) => field.id === TITLE_FIELD_ID ),
		[ fields ]
	);
	// Only the dates every document has: a formula's or a rollup's is a date
	// people chose to show by.
	const lacksDate = fields
		.filter( isCalendarDateField )
		.every( ( field ) => SYSTEM_DATE_IDS.includes( field.id ) );
	const canDrop = Boolean( onMoveRow ) && canMoveOnCalendar( dateField );
	const [ active, setActive ] = useState( null );
	const [ overDay, setOverDay ] = useState( null );
	const sensors = useSensors(
		useSensor( PointerSensor, {
			activationConstraint: { distance: DRAG_ACTIVATION_DISTANCE },
		} ),
		useSensor( PageKeyboardSensor, {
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
			const value = dateValueForDay( day, calendarDateType( dateField ) );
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
						calendarDateType( dateField ),
						daysBetween( from, to )
				  )
				: dateValueForDay( to, calendarDateType( dateField ) );
		},
		[ dateField ]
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
		() => ( { canMove, canDrop, draggedId: active?.dragId, newRowFor } ),
		[ canMove, canDrop, active?.dragId, newRowFor ]
	);

	const titleOf = useCallback(
		( row ) =>
			titleField?.getValue?.( { item: row } )?.trim?.() ||
			__( '(untitled)', 'cortext' ),
		[ titleField ]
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
	// A card that lands on another day can be drawn again there, so the handle a
	// keyboard drag started from loses the focus. It gets it back once the card
	// shows again; a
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
					renderHint={
						lacksDate
							? ( keepFocus ) => (
									<MissingDateHint
										collectionId={ collectionId }
										dateField={ dateField }
										onAdd={ ( fieldId ) => {
											keepFocus();
											onChangeSettingsRef.current?.( {
												dateField: fieldId,
											} );
										} }
									/>
							  )
							: undefined
					}
					showMatches={
						Boolean( props.view?.search ) ||
						filters?.some(
							( filter ) =>
								filter.filters || hasUsableFilterValue( filter )
						)
					}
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
