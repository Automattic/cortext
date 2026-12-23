import { Fragment, forwardRef, useMemo, useState } from '@wordpress/element';
import { Button, Dropdown, VisuallyHidden } from '@wordpress/components';
import { useInstanceId } from '@wordpress/compose';
import { getSettings } from '@wordpress/date';
import { __, _n, isRTL, sprintf } from '@wordpress/i18n';
import { chevronLeft, chevronRight } from '@wordpress/icons';

import '../board/board.scss';
import './calendar.scss';
import BoardCard from '../board/BoardCard';
import { TITLE_FIELD_ID } from '../dataViewColumns';
import { CALENDAR_SCALES } from '../dataViewAdapter';
import { formatClock, formatDay, siteToday } from '../../utils/siteDay';
import { dateFieldType, resolveDateField } from '../dateLayouts/dateRows';
import CalendarHours from './CalendarHours';
import { isTimed } from './hours';
import {
	colorStyle,
	resolveColorField,
	rowColor,
} from '../dateLayouts/colorBy';
import {
	agendaDays,
	calendarEntries,
	calendarWeeks,
	layoutWeek,
	layoutWeekWithDrop,
	shownDays,
	stepAnchor,
} from './calendarGrid';

const SCALE_LABELS = {
	month: () => __( 'Month', 'cortext' ),
	week: () => __( 'Week', 'cortext' ),
	day: () => __( 'Day', 'cortext' ),
	agenda: () => __( 'Agenda', 'cortext' ),
};

// A month shows this many rows on a day before the rest go behind "more".
const MONTH_MAX_LANES = 3;

export function dayLabel( day ) {
	/* translators: PHP date format for a day in the calendar, see https://www.php.net/manual/datetime.format.php */
	return formatDay( __( 'l, F j', 'cortext' ), day );
}

function rangeLabel( entry ) {
	if ( entry.end === entry.start ) {
		return dayLabel( entry.start );
	}
	return sprintf(
		/* translators: 1: first day of a date range, 2: last day */
		__( '%1$s to %2$s', 'cortext' ),
		dayLabel( entry.start ),
		dayLabel( entry.end )
	);
}

function titleFor( scale, weeks, anchor ) {
	if ( scale === 'day' ) {
		/* translators: PHP date format for the day a calendar shows */
		return formatDay( __( 'l, F j, Y', 'cortext' ), anchor );
	}
	if ( scale !== 'week' ) {
		/* translators: PHP date format for the month a calendar shows */
		return formatDay( __( 'F Y', 'cortext' ), anchor );
	}
	const week = weeks[ 0 ];
	return sprintf(
		/* translators: 1: first day of the week, 2: last day */
		__( '%1$s – %2$s', 'cortext' ),
		/* translators: PHP date format for the first day of a week range */
		formatDay( __( 'M j', 'cortext' ), week[ 0 ] ),
		/* translators: PHP date format for the last day of a week range */
		formatDay( __( 'M j, Y', 'cortext' ), week[ 6 ] )
	);
}

// A row's card on the calendar. A datetime shows its start time, and screen
// readers hear the days it covers, which the grid only shows by position.
// A row without a date has an entry with no days.
export const CalendarCard = forwardRef( function Card(
	{ entry, cardProps: { colorField, ...cardProps }, ...props },
	ref
) {
	const color = rowColor( entry.row, colorField );
	return (
		<BoardCard
			ref={ ref }
			item={ entry.row }
			className={
				'cortext-calendar__card' + ( color ? ' is-colored' : '' )
			}
			style={ colorStyle( color ) }
			before={
				entry.start ? (
					<>
						{ entry.time && entry.start === entry.end ? (
							<span className="cortext-calendar__time">
								{ formatClock( entry.time, {
									hour12: cardProps.hour12,
								} ) }
							</span>
						) : null }
						<VisuallyHidden>{ rangeLabel( entry ) }</VisuallyHidden>
					</>
				) : null
			}
			{ ...cardProps }
			{ ...props }
		/>
	);
} );

function CalendarDay( { className, style, children } ) {
	return (
		<div className={ className } style={ style }>
			{ children }
		</div>
	);
}

// The pieces the app swaps for ones that drag and drop. A card gets a
// `dragId` unique on screen, since a range shows once per week it crosses,
// and where it sits: its `segment` of a `week`, or the `day` whose list it
// is in.
const DEFAULT_COMPONENTS = {
	Card: ( { dragId, segment, week, day, ...props } ) => (
		<CalendarCard { ...props } />
	),
	Day: CalendarDay,
};

// Where a dragged card lands, or was: the outline a board draws.
function DropPlaceholder( { height } ) {
	return (
		<div
			className="cortext-board__drop-placeholder"
			style={ { height } }
			aria-hidden="true"
		/>
	);
}

// `held` is the entry dragged out of the list: its card stays, unseen, until
// the drop.
function DayMore( { day, more, held, cardProps, components } ) {
	const { Card } = components;
	const listed = held ? [ ...more.entries, held ] : more.entries;
	return (
		<Dropdown
			className="cortext-calendar__more"
			popoverProps={ { placement: 'bottom-start' } }
			renderToggle={ ( { isOpen, onToggle } ) => (
				<Button
					size="small"
					variant="tertiary"
					onClick={ onToggle }
					aria-expanded={ isOpen }
					aria-label={ sprintf(
						/* translators: 1: number of documents, 2: a day */
						_n(
							'%1$d more on %2$s',
							'%1$d more on %2$s',
							more.hidden,
							'cortext'
						),
						more.hidden,
						dayLabel( day )
					) }
				>
					{ sprintf(
						/* translators: %d: number of documents not shown on a day */
						__( '+%d more', 'cortext' ),
						more.hidden
					) }
				</Button>
			) }
			renderContent={ () => (
				<div
					className={
						'cortext-calendar__day-list' +
						( held ? ' is-dragged-from' : '' )
					}
				>
					<h3 className="cortext-calendar__day-list-title">
						{ dayLabel( day ) }
					</h3>
					{ listed.map( ( entry ) => (
						<Card
							key={ entry.row.id }
							dragId={ `more:${ day }:${ entry.row.id }` }
							entry={ entry }
							day={ day }
							cardProps={ cardProps }
						/>
					) ) }
				</div>
			) }
		/>
	);
}

// The month as a list: each day that has documents, with their cards.
function CalendarAgenda( { entries, anchor, today, weekends, cardProps } ) {
	const days = agendaDays( entries, anchor, { weekends } );
	if ( days.length === 0 ) {
		return (
			<p className="cortext-calendar__agenda-empty">
				{ __( 'Nothing on these days.', 'cortext' ) }
			</p>
		);
	}
	return (
		<div className="cortext-calendar__agenda">
			{ days.map( ( { day, entries: dayEntries } ) => (
				<section
					key={ day }
					className={
						'cortext-calendar__agenda-day' +
						( day === today ? ' is-today' : '' )
					}
					aria-label={ dayLabel( day ) }
				>
					<h3 className="cortext-calendar__agenda-date">
						<span className="cortext-calendar__day-number">
							{ formatDay( 'j', day ) }
						</span>
						{ formatDay( 'l', day ) }
					</h3>
					<div className="cortext-calendar__agenda-cards">
						{ dayEntries.map( ( entry ) => (
							<CalendarCard
								key={ entry.row.id }
								entry={ entry }
								cardProps={ cardProps }
							/>
						) ) }
					</div>
				</section>
			) ) }
		</div>
	);
}

function CalendarWeek( {
	week,
	entries,
	scale,
	anchor,
	today,
	cardProps,
	components,
	drag,
} ) {
	const { Card, Day } = components;
	const { segments, more, lanes } = useMemo( () => {
		const options = {
			maxLanes: scale === 'month' ? MONTH_MAX_LANES : Infinity,
		};
		return drag
			? layoutWeekWithDrop( week, entries, drag.row, options )
			: layoutWeek( week, entries, options );
	}, [ week, entries, scale, drag ] );
	// The card a drag started from stays where it was, unseen, until the drop.
	const held = drag?.segment && drag.week[ 0 ] === week[ 0 ] ? drag : null;
	const month = anchor.slice( 0, 7 );

	return (
		<div
			className="cortext-calendar__week"
			role="group"
			aria-label={ sprintf(
				/* translators: %s: first day of a week */
				__( 'Week of %s', 'cortext' ),
				dayLabel( week[ 0 ] )
			) }
			// The day numbers, a row per lane, and the rest of the day's
			// height. The day cells span every row, behind the cards, so
			// the first row takes its height from a variable.
			style={ {
				gridTemplateRows: [
					'var(--cortext-calendar-day-number-height)',
					...Array( lanes ).fill( 'auto' ),
					'1fr',
				].join( ' ' ),
			} }
		>
			{ week.map( ( day, column ) => {
				let className = 'cortext-calendar__day';
				if ( day === today ) {
					className += ' is-today';
				}
				if ( scale === 'month' && day.slice( 0, 7 ) !== month ) {
					className += ' is-outside';
				}
				return (
					<Day
						key={ day }
						day={ day }
						className={ className }
						style={ { gridColumn: column + 1, gridRow: '1 / -1' } }
					>
						<span
							className="cortext-calendar__day-number"
							aria-hidden="true"
						>
							{ formatDay( 'j', day ) }
						</span>
					</Day>
				);
			} ) }
			{ [ ...segments, ...( held ? [ held.segment ] : [] ) ].map(
				( segment ) => {
					const isHeld = segment === held?.segment;
					const isDrop = ! isHeld && segment.entry.row === drag?.row;
					let className = 'cortext-calendar__item';
					if ( segment.continuesBefore ) {
						className += ' continues-before';
					}
					if ( segment.continuesAfter ) {
						className += ' continues-after';
					}
					return (
						<div
							key={ isDrop ? 'drop' : segment.entry.row.id }
							data-item={
								isHeld || isDrop
									? undefined
									: segment.entry.row.id
							}
							className={ className }
							style={ {
								display: isHeld ? 'none' : undefined,
								gridColumn: `${ segment.column + 1 } / span ${
									segment.span
								}`,
								gridRow: segment.lane + 2,
							} }
						>
							{ isDrop ? (
								<DropPlaceholder height={ drag.height } />
							) : (
								<Card
									dragId={ `${ week[ 0 ] }:${ segment.entry.row.id }` }
									entry={ segment.entry }
									segment={ segment }
									week={ week }
									cardProps={ cardProps }
								/>
							) }
						</div>
					);
				}
			) }
			{ more.map( ( dayMore, column ) => {
				const heldHere =
					drag?.inMore && drag.day === week[ column ]
						? drag.entry
						: null;
				return dayMore.hidden || heldHere ? (
					<div
						key={ `more-${ week[ column ] }` }
						data-item={ `more-${ week[ column ] }` }
						className="cortext-calendar__item"
						style={ {
							gridColumn: column + 1,
							gridRow: ( dayMore.lane ?? 0 ) + 2,
							visibility: dayMore.hidden ? undefined : 'hidden',
						} }
					>
						<DayMore
							day={ week[ column ] }
							more={ dayMore }
							held={ heldHere }
							cardProps={ cardProps }
							components={ components }
						/>
					</div>
				) : null;
			} ) }
		</div>
	);
}

// Cortext's calendar layout: a month or a week of days, with each row's card
// on the days its date property covers. `view` is the DataViews view the
// toolbar edits (card fields, density, sort); `layout` holds the calendar's
// own settings. Rows without a date wait in a side panel.
//
// The month on screen is not part of the view: the calendar opens on today.
// `components` swaps in cards and days that drag and drop. `drag` is the drag
// going on, if any: `row` as it would be after the drop, which the calendar
// lays out as a placeholder of `height`, and where the card came from.
export default function CalendarView( {
	view,
	layout,
	fields,
	rows,
	onOpenRow,
	onChangeSettings,
	components = DEFAULT_COMPONENTS,
	drag = null,
	calendarRef,
} ) {
	const today = siteToday();
	const [ anchor, setAnchor ] = useState( today );
	const [ showUndated, setShowUndated ] = useState( false );
	const dateField = resolveDateField( fields, layout?.dateField );
	// A day only shows more than a week does when it has hours to show.
	const hasHours = dateFieldType( dateField ) === 'datetime';
	const scales = hasHours
		? CALENDAR_SCALES
		: CALENDAR_SCALES.filter( ( value ) => value !== 'day' );
	let scale = scales[ 0 ];
	if ( scales.includes( layout?.scale ) ) {
		scale = layout.scale;
	} else if ( layout?.scale === 'day' ) {
		scale = 'week';
	}
	const weekStartsOn = getSettings()?.l10n?.startOfWeek ?? 0;
	const weekends = layout?.weekends !== false;
	const fieldsById = useMemo(
		() => new Map( fields.map( ( field ) => [ field.id, field ] ) ),
		[ fields ]
	);
	const sort = view?.sort;
	const byDate = sort?.field === dateField?.id;
	const byTime = ! sort?.field || byDate;
	const latestFirst = byDate && sort?.direction === 'desc';
	const { entries, undated } = useMemo(
		() => calendarEntries( rows, dateField, { byTime, latestFirst } ),
		[ rows, dateField, byTime, latestFirst ]
	);
	// The rows as they would be after the drop, in the order the calendar
	// gives them.
	const shownEntries = useMemo(
		() =>
			drag
				? calendarEntries(
						rows.map( ( row ) =>
							row.id === drag.row.id ? drag.row : row
						),
						dateField,
						{ byTime, latestFirst }
				  ).entries
				: entries,
		[ rows, dateField, byTime, latestFirst, drag, entries ]
	);
	const weeks = useMemo(
		() => calendarWeeks( anchor, scale, weekStartsOn ),
		[ anchor, scale, weekStartsOn ]
	);
	const cardProps = {
		titleField: fieldsById.get( TITLE_FIELD_ID ),
		cardFields: ( view?.fields ?? [] )
			.map( ( id ) => fieldsById.get( id ) )
			.filter( Boolean ),
		onOpen: onOpenRow,
		// Card times follow the property's 12 or 24 hour setting, as cells do.
		hour12: dateField.cortextFormat?.hour12 ?? true,
		colorField: resolveColorField( fields, layout?.colorField ),
	};
	const undatedId = useInstanceId( CalendarView, 'cortext-calendar-undated' );

	const previousLabel =
		{
			week: __( 'Previous week', 'cortext' ),
			day: __( 'Previous day', 'cortext' ),
		}[ scale ] ?? __( 'Previous month', 'cortext' );
	const nextLabel =
		{
			week: __( 'Next week', 'cortext' ),
			day: __( 'Next day', 'cortext' ),
		}[ scale ] ?? __( 'Next month', 'cortext' );
	// A week or a day of a Date and time property goes on the hours.
	// The day on screen on the day scale, past a hidden weekend.
	const current =
		scale === 'day' ? stepAnchor( anchor, scale, 0, { weekends } ) : anchor;
	const days =
		scale === 'day' ? [ current ] : shownDays( weeks[ 0 ], { weekends } );
	const onHours = hasHours && ( scale === 'week' || scale === 'day' );
	const timedEntries = onHours
		? entries.filter( ( entry ) => isTimed( entry ) )
		: [];
	const allDayEntries = onHours
		? shownEntries.filter( ( entry ) => ! isTimed( entry ) )
		: shownEntries;
	const weekdays = (
		<div className="cortext-calendar__weekdays" aria-hidden="true">
			{ days.map( ( day ) => (
				<span key={ day }>{ formatDay( 'D', day ) }</span>
			) ) }
		</div>
	);
	const density = view?.layout?.density;

	return (
		<div
			ref={ calendarRef }
			className={
				'cortext-calendar' +
				` cortext-calendar--${ scale }` +
				( density ? ` cortext-calendar--${ density }` : '' )
			}
			style={ { '--cortext-calendar-columns': days.length } }
		>
			<div className="cortext-calendar__header">
				<h2 className="cortext-calendar__title" aria-live="polite">
					{ titleFor( scale, weeks, current ) }
				</h2>
				<div className="cortext-calendar__nav">
					<Button
						size="compact"
						icon={ isRTL() ? chevronRight : chevronLeft }
						label={ previousLabel }
						onClick={ () =>
							setAnchor(
								stepAnchor( current, scale, -1, { weekends } )
							)
						}
					/>
					<Button
						size="compact"
						variant="secondary"
						onClick={ () => setAnchor( today ) }
					>
						{ __( 'Today', 'cortext' ) }
					</Button>
					<Button
						size="compact"
						icon={ isRTL() ? chevronLeft : chevronRight }
						label={ nextLabel }
						onClick={ () =>
							setAnchor(
								stepAnchor( current, scale, 1, { weekends } )
							)
						}
					/>
				</div>
				<div
					className="cortext-calendar__scale"
					role="group"
					aria-label={ __( 'Show', 'cortext' ) }
				>
					{ scales.map( ( value ) => (
						<Button
							key={ value }
							size="compact"
							isPressed={ scale === value }
							onClick={ () =>
								onChangeSettings?.( { scale: value } )
							}
						>
							{ SCALE_LABELS[ value ]() }
						</Button>
					) ) }
				</div>
				{ undated.length > 0 ? (
					<Button
						className="cortext-calendar__undated-toggle"
						size="compact"
						variant="tertiary"
						aria-expanded={ showUndated }
						aria-controls={ undatedId }
						onClick={ () => setShowUndated( ! showUndated ) }
					>
						{ sprintf(
							/* translators: %d: number of documents without a date */
							_n(
								'%d without a date',
								'%d without a date',
								undated.length,
								'cortext'
							),
							undated.length
						) }
					</Button>
				) : null }
			</div>
			<div className="cortext-calendar__body">
				{ scale === 'agenda' ? (
					<CalendarAgenda
						entries={ entries }
						anchor={ anchor }
						today={ today }
						weekends={ weekends }
						cardProps={ cardProps }
					/>
				) : null }
				{ onHours ? (
					<CalendarHours
						days={ days }
						timedEntries={ timedEntries }
						today={ today }
						cardProps={ cardProps }
						components={ components }
						allDay={
							<>
								{ weekdays }
								<CalendarWeek
									week={ days }
									entries={ allDayEntries }
									scale="week"
									anchor={ anchor }
									today={ today }
									cardProps={ cardProps }
									components={ components }
									drag={ drag }
								/>
							</>
						}
					/>
				) : null }
				{ scale !== 'agenda' && ! onHours ? (
					<div className="cortext-calendar__grid">
						{ weekdays }
						{ weeks.map( ( week ) => (
							<CalendarWeek
								key={ week[ 0 ] }
								week={ shownDays( week, { weekends } ) }
								entries={ shownEntries }
								scale={ scale }
								anchor={ anchor }
								today={ today }
								cardProps={ cardProps }
								components={ components }
								drag={ drag }
							/>
						) ) }
					</div>
				) : null }
				{ showUndated && undated.length > 0 ? (
					<section
						id={ undatedId }
						className="cortext-calendar__undated"
						aria-label={ __( 'Without a date', 'cortext' ) }
					>
						<h3 className="cortext-calendar__undated-title">
							{ __( 'Without a date', 'cortext' ) }
						</h3>
						{ undated.map( ( row ) => (
							<Fragment key={ row.id }>
								{ row === drag?.row ? (
									<DropPlaceholder height={ drag.height } />
								) : null }
								<components.Card
									dragId={ `undated:${ row.id }` }
									entry={ { row } }
									cardProps={ cardProps }
								/>
							</Fragment>
						) ) }
					</section>
				) : null }
			</div>
		</div>
	);
}
