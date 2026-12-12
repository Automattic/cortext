import { forwardRef, useMemo, useState } from '@wordpress/element';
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
import { resolveDateField } from '../dateLayouts/dateRows';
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
	shownDays,
	stepAnchor,
} from './calendarGrid';

const SCALE_LABELS = {
	month: () => __( 'Month', 'cortext' ),
	week: () => __( 'Week', 'cortext' ),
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
	{ entry, cardProps: { colorField, ...cardProps }, isDragging, ...props },
	ref
) {
	const color = rowColor( entry.row, colorField );
	return (
		<BoardCard
			ref={ ref }
			item={ entry.row }
			// While its copy is dragged, the card holds its place as an outline.
			className={
				'cortext-calendar__card' +
				( color ? ' is-colored' : '' ) +
				( isDragging
					? ' cortext-drop-placeholder cortext-drop-placeholder--card'
					: '' )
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

function DayMore( { day, more, cardProps, components } ) {
	const { Card } = components;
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
				<div className="cortext-calendar__day-list">
					<h3 className="cortext-calendar__day-list-title">
						{ dayLabel( day ) }
					</h3>
					{ more.entries.map( ( entry ) => (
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
} ) {
	const { Card, Day } = components;
	const { segments, more, lanes } = useMemo(
		() =>
			layoutWeek( week, entries, {
				maxLanes: scale === 'month' ? MONTH_MAX_LANES : Infinity,
			} ),
		[ week, entries, scale ]
	);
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
			{ segments.map( ( segment ) => {
				let className = 'cortext-calendar__item';
				if ( segment.continuesBefore ) {
					className += ' continues-before';
				}
				if ( segment.continuesAfter ) {
					className += ' continues-after';
				}
				return (
					<div
						key={ segment.entry.row.id }
						className={ className }
						style={ {
							gridColumn: `${ segment.column + 1 } / span ${
								segment.span
							}`,
							gridRow: segment.lane + 2,
						} }
					>
						<Card
							dragId={ `${ week[ 0 ] }:${ segment.entry.row.id }` }
							entry={ segment.entry }
							segment={ segment }
							week={ week }
							cardProps={ cardProps }
						/>
					</div>
				);
			} ) }
			{ more.map( ( dayMore, column ) =>
				dayMore.hidden ? (
					<div
						key={ `more-${ week[ column ] }` }
						className="cortext-calendar__item"
						style={ {
							gridColumn: column + 1,
							gridRow: dayMore.lane + 2,
						} }
					>
						<DayMore
							day={ week[ column ] }
							more={ dayMore }
							cardProps={ cardProps }
							components={ components }
						/>
					</div>
				) : null
			) }
		</div>
	);
}

// Cortext's calendar layout: a month or a week of days, with each row's card
// on the days its date property covers. `view` is the DataViews view the
// toolbar edits (card fields, density, sort); `layout` holds the calendar's
// own settings. Rows without a date wait in a side panel.
//
// The month on screen is not part of the view: the calendar opens on today.
// `components` swaps in cards and days that drag and drop.
export default function CalendarView( {
	view,
	layout,
	fields,
	rows,
	onOpenRow,
	onChangeSettings,
	components = DEFAULT_COMPONENTS,
} ) {
	const today = siteToday();
	const [ anchor, setAnchor ] = useState( today );
	const [ showUndated, setShowUndated ] = useState( false );
	const scale = CALENDAR_SCALES.includes( layout?.scale )
		? layout.scale
		: CALENDAR_SCALES[ 0 ];
	const weekStartsOn = getSettings()?.l10n?.startOfWeek ?? 0;
	const weekends = layout?.weekends !== false;
	const dateField = resolveDateField( fields, layout?.dateField );
	const fieldsById = useMemo(
		() => new Map( fields.map( ( field ) => [ field.id, field ] ) ),
		[ fields ]
	);
	const hasSort = Boolean( view?.sort?.field );
	const { entries, undated } = useMemo(
		() => calendarEntries( rows, dateField, { byTime: ! hasSort } ),
		[ rows, dateField, hasSort ]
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
		scale === 'week'
			? __( 'Previous week', 'cortext' )
			: __( 'Previous month', 'cortext' );
	const nextLabel =
		scale === 'week'
			? __( 'Next week', 'cortext' )
			: __( 'Next month', 'cortext' );
	const density = view?.layout?.density;

	return (
		<div
			className={
				'cortext-calendar' +
				` cortext-calendar--${ scale }` +
				( density ? ` cortext-calendar--${ density }` : '' )
			}
			style={ { '--cortext-calendar-columns': weekends ? 7 : 5 } }
		>
			<div className="cortext-calendar__header">
				<h2 className="cortext-calendar__title" aria-live="polite">
					{ titleFor( scale, weeks, anchor ) }
				</h2>
				<div className="cortext-calendar__nav">
					<Button
						size="compact"
						icon={ isRTL() ? chevronRight : chevronLeft }
						label={ previousLabel }
						onClick={ () =>
							setAnchor( stepAnchor( anchor, scale, -1 ) )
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
							setAnchor( stepAnchor( anchor, scale, 1 ) )
						}
					/>
				</div>
				<div
					className="cortext-calendar__scale"
					role="group"
					aria-label={ __( 'Show', 'cortext' ) }
				>
					{ CALENDAR_SCALES.map( ( value ) => (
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
				) : (
					<div className="cortext-calendar__grid">
						<div
							className="cortext-calendar__weekdays"
							aria-hidden="true"
						>
							{ shownDays( weeks[ 0 ], { weekends } ).map(
								( day ) => (
									<span key={ day }>
										{ formatDay( 'D', day ) }
									</span>
								)
							) }
						</div>
						{ weeks.map( ( week ) => (
							<CalendarWeek
								key={ week[ 0 ] }
								week={ shownDays( week, { weekends } ) }
								entries={ entries }
								scale={ scale }
								anchor={ anchor }
								today={ today }
								cardProps={ cardProps }
								components={ components }
							/>
						) ) }
					</div>
				) }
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
							<components.Card
								key={ row.id }
								dragId={ `undated:${ row.id }` }
								entry={ { row } }
								cardProps={ cardProps }
							/>
						) ) }
					</section>
				) : null }
			</div>
		</div>
	);
}
