import {
	Fragment,
	forwardRef,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import {
	Button,
	Dropdown,
	Spinner,
	VisuallyHidden,
} from '@wordpress/components';
import { useInstanceId } from '@wordpress/compose';
import { __, _n, isRTL, sprintf } from '@wordpress/i18n';
import { chevronLeft, chevronRight } from '@wordpress/icons';

import '../board/board.scss';
import './calendar.scss';
import BoardCard from '../board/BoardCard';
import LoadMore from '../LoadMore';
import CalendarMatches from './CalendarMatches';
import { TITLE_FIELD_ID } from '../dataViewColumns';
import { CALENDAR_SCALES } from '../dataViewAdapter';
import { UNDATED } from '../../hooks/placedRows';
import { formatClock, formatDay, siteToday } from '../../utils/siteDay';
import {
	calendarEntries,
	layoutWeek,
	layoutWeekWithDrop,
	resolveCalendarDateField,
	stepAnchor,
} from './calendarGrid';
import useCalendarScreen from './useCalendarScreen';
import useDelayedFlag from '../../hooks/useDelayedFlag';

// A month shows this many rows on a day before the rest go behind "more".
const MONTH_MAX_LANES = 3;
// Most months load before this, so nothing blinks.
const SPINNER_DELAY = 400;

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
	{ entry, cardProps, ...props },
	ref
) {
	return (
		<BoardCard
			ref={ ref }
			item={ entry.row }
			className="cortext-calendar__card"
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
function DayMore( { day, more, held, cardProps, components, renderRest } ) {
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
					{ more.rest > 0 ? renderRest( day ) : null }
				</div>
			) }
		/>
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
	rest,
	renderRest,
} ) {
	const { Card, Day } = components;
	const { segments, more, lanes } = useMemo( () => {
		const options = {
			maxLanes: scale === 'month' ? MONTH_MAX_LANES : Infinity,
			rest,
		};
		return drag
			? layoutWeekWithDrop( week, entries, drag.row, options )
			: layoutWeek( week, entries, options );
	}, [ week, entries, scale, drag, rest ] );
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
								position: isHeld ? 'absolute' : undefined,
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
						{ scale === 'week' ? (
							renderRest( week[ column ] )
						) : (
							<DayMore
								day={ week[ column ] }
								more={ dayMore }
								held={ heldHere }
								cardProps={ cardProps }
								components={ components }
								renderRest={ renderRest }
							/>
						) }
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
// `screen` comes from `useCalendarScreen`, and `parts` is what the rows hook
// says is loaded: the days on screen, a part of the ones that are very full,
// and the rows without a date as they're asked for. Without `parts`, `rows` are
// all there is to show.
// `components` swaps in cards and days that drag and drop. `drag` is the drag
// going on, if any: `row` as it would be after the drop, which the calendar
// lays out as a placeholder of `height`, and where the card came from.
// `renderHint` draws a line over the days. It gets a function to call before
// the line goes away, which keeps the focus in the calendar.
// `showMatches` says where the rows are when the days on screen have none.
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
	renderHint,
	showMatches = false,
	screen,
	parts = null,
} ) {
	const today = siteToday();
	const ownScreen = useCalendarScreen( layout );
	const { anchor, setAnchor, scale, weeks, first, last } =
		screen ?? ownScreen;
	const [ showUndated, setShowUndated ] = useState( false );
	const titleRef = useRef( null );
	const dateField = resolveCalendarDateField( fields, layout?.dateField );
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
	// Reading the days on screen again keeps what they show.
	const isLoading = Boolean(
		parts?.isLoading &&
			( parts.days?.from !== first || parts.days?.to !== last )
	);
	const showSpinner = useDelayedFlag( isLoading, SPINNER_DELAY );
	const undatedRest = parts?.days?.undatedRest ?? 0;
	const undatedCount = undated.length + undatedRest;
	const elsewhere = isLoading ? null : parts?.days?.elsewhere;
	const hasEntries = entries.some(
		( entry ) => entry.start <= last && entry.end >= first
	);
	const cardProps = {
		titleField: fieldsById.get( TITLE_FIELD_ID ),
		cardFields: ( view?.fields ?? [] )
			.map( ( id ) => fieldsById.get( id ) )
			.filter( Boolean ),
		onOpen: onOpenRow,
		// Card times follow the property's 12 or 24 hour setting, as cells do.
		hour12: dateField.cortextFormat?.hour12 ?? true,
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
	const renderRest = ( key, label ) => (
		<LoadMore
			label={ label }
			isLoading={ parts.partsLoading.includes( key ) }
			hasFailed={ parts.partsFailed.includes( key ) }
			after={ parts.days }
			onLoad={ () => parts.loadMore( key ) }
		/>
	);

	return (
		<div
			ref={ calendarRef }
			className={
				'cortext-calendar' +
				` cortext-calendar--${ scale }` +
				( density ? ` cortext-calendar--${ density }` : '' )
			}
			aria-busy={ isLoading || undefined }
		>
			<div className="cortext-calendar__header">
				<h2
					ref={ titleRef }
					className="cortext-calendar__title"
					aria-live="polite"
					tabIndex={ -1 }
				>
					{ titleFor( scale, weeks, anchor ) }
				</h2>
				{ showSpinner ? <Spinner /> : null }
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
							{ value === 'week'
								? __( 'Week', 'cortext' )
								: __( 'Month', 'cortext' ) }
						</Button>
					) ) }
				</div>
				{ undatedCount > 0 ? (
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
								undatedCount,
								'cortext'
							),
							undatedCount
						) }
					</Button>
				) : null }
			</div>
			{ renderHint?.( () => titleRef.current?.focus() ) }
			{ showMatches && ! hasEntries && elsewhere ? (
				<CalendarMatches
					elsewhere={ elsewhere }
					undatedCount={ undatedCount }
					onGo={ ( day ) => {
						// The button goes away with the days it was over.
						titleRef.current?.focus();
						setAnchor( day );
					} }
					onShowUndated={ () => setShowUndated( true ) }
				/>
			) : null }
			<div className="cortext-calendar__body">
				<div className="cortext-calendar__grid">
					<div
						className="cortext-calendar__weekdays"
						aria-hidden="true"
					>
						{ weeks[ 0 ].map( ( day ) => (
							<span key={ day }>{ formatDay( 'D', day ) }</span>
						) ) }
					</div>
					{ weeks.map( ( week ) => (
						<CalendarWeek
							key={ week[ 0 ] }
							week={ week }
							entries={ shownEntries }
							scale={ scale }
							anchor={ anchor }
							today={ today }
							cardProps={ cardProps }
							components={ components }
							drag={ drag }
							rest={ parts?.days?.more }
							renderRest={ ( day ) =>
								renderRest(
									day,
									sprintf(
										/* translators: %s: a day */
										__(
											'Load more documents on %s',
											'cortext'
										),
										dayLabel( day )
									)
								)
							}
						/>
					) ) }
				</div>
				{ showUndated && undatedCount > 0 ? (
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
						{ undatedRest > 0
							? renderRest(
									UNDATED,
									__(
										'Load more documents without a date',
										'cortext'
									)
							  )
							: null }
					</section>
				) : null }
			</div>
		</div>
	);
}
