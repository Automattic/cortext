import { useLayoutEffect, useRef } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { dateI18n } from '@wordpress/date';

import { formatDay } from '../../utils/siteDay';
import {
	HOUR_HEIGHT,
	dayEvents,
	layoutDayEvents,
	minutesOf,
	timeOf,
} from './hours';

// The hour the hours open on when nothing earlier has a time, so a working
// day is in view.
const FIRST_HOUR_IN_VIEW = 8;

// A row on the hours, read-only: its card with its times.
export function TimedEvent( { event, cardProps, Card } ) {
	return (
		<Card
			entry={ event.entry }
			cardProps={ cardProps }
			dragId={ `hours:${ event.entry.row.id }` }
		/>
	);
}

function HourColumn( { day, today, events, cardProps, components } ) {
	const { Event = TimedEvent, Slot, Card } = components;
	const now =
		day === today ? minutesOf( dateI18n( 'H:i', new Date() ) ) : null;
	const column = (
		<>
			{ layoutDayEvents( events ).map( ( event ) => (
				<div
					key={ event.entry.row.id }
					className="cortext-calendar__event"
					style={ {
						top: ( event.start / 60 ) * HOUR_HEIGHT,
						height: Math.max(
							( ( event.end - event.start ) / 60 ) * HOUR_HEIGHT,
							18
						),
						insetInlineStart: `${
							( event.column / event.columns ) * 100
						}%`,
						width: `${ 100 / event.columns }%`,
					} }
				>
					<Event
						event={ event }
						day={ day }
						cardProps={ cardProps }
						Card={ Card }
					/>
				</div>
			) ) }
			{ now !== null ? (
				<span
					className="cortext-calendar__now"
					style={ { top: ( now / 60 ) * HOUR_HEIGHT } }
					aria-hidden="true"
				/>
			) : null }
		</>
	);
	const label = sprintf(
		/* translators: %s: a day */
		__( 'Hours of %s', 'cortext' ),
		/* translators: PHP date format for a day in the calendar */
		formatDay( __( 'l, F j', 'cortext' ), day )
	);
	return Slot ? (
		<Slot day={ day } label={ label }>
			{ column }
		</Slot>
	) : (
		<div
			className="cortext-calendar__hour-column"
			role="group"
			aria-label={ label }
			data-day={ day }
		>
			{ column }
		</div>
	);
}

// The week or day on the hours of the day. Rows with a time go on their
// hours, side by side where they overlap; dates and ranges over several
// days go in the row above, `allDay`, which is the calendar's own week.
export default function CalendarHours( {
	days,
	timedEntries,
	allDay,
	today,
	cardProps,
	components,
} ) {
	const bodyRef = useRef();
	// Opens on the first row with a time in these days, a little before it,
	// or on the start of a working day. Waits until the hours have a size:
	// a scroll before that is lost.
	const firstHour = Math.min(
		FIRST_HOUR_IN_VIEW,
		...days.flatMap( ( day ) =>
			dayEvents( timedEntries, day ).map( ( event ) =>
				Math.max( 0, Math.floor( event.start / 60 ) - 1 )
			)
		)
	);
	const scrolledFor = useRef( null );
	useLayoutEffect( () => {
		const body = bodyRef.current;
		const key = days.join();
		if (
			! body ||
			scrolledFor.current === key ||
			body.scrollHeight <= body.clientHeight
		) {
			return;
		}
		scrolledFor.current = key;
		body.scrollTop = firstHour * HOUR_HEIGHT;
	} );

	return (
		<div className="cortext-calendar__hours">
			<div className="cortext-calendar__hours-top">
				<div className="cortext-calendar__hours-gutter">
					<span className="cortext-calendar__hours-label">
						{ __( 'All day', 'cortext' ) }
					</span>
				</div>
				<div className="cortext-calendar__hours-all-day">
					{ allDay }
				</div>
			</div>
			<div className="cortext-calendar__hours-body" ref={ bodyRef }>
				<div
					className="cortext-calendar__hours-grid"
					style={ { height: 24 * HOUR_HEIGHT } }
				>
					<div
						className="cortext-calendar__hours-gutter"
						aria-hidden="true"
					>
						{ Array.from( { length: 23 }, ( _, index ) => (
							<span
								key={ index }
								className="cortext-calendar__hour-label"
								style={ { top: ( index + 1 ) * HOUR_HEIGHT } }
							>
								{ dateI18n(
									/* translators: PHP time format for an hour in the calendar */
									__( 'g A', 'cortext' ),
									`2000-01-01T${ timeOf(
										( index + 1 ) * 60
									) }:00Z`,
									'UTC'
								) }
							</span>
						) ) }
					</div>
					<div className="cortext-calendar__hour-columns">
						{ days.map( ( day ) => (
							<HourColumn
								key={ day }
								day={ day }
								today={ today }
								events={ dayEvents( timedEntries, day ) }
								cardProps={ cardProps }
								components={ components }
							/>
						) ) }
					</div>
				</div>
			</div>
		</div>
	);
}
