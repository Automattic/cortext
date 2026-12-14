// The calendar's weeks and where each row sits in them. Rows are placed by
// the days of their date property on the site's clock: a date with an end
// covers every day of its range, and one that crosses into another week
// shows as a piece in each.
import {
	addDays,
	addMonths,
	firstOfMonth,
	startOfWeek,
	weekday,
} from '../../utils/siteDay';
import { rowDays } from '../dateLayouts/dateRows';

// The weeks on screen: every week that holds a day of `anchor`'s month, or
// the one week `anchor` is in. Each week is its seven days.
export function calendarWeeks( anchor, scale, weekStartsOn = 0 ) {
	const first = startOfWeek(
		scale === 'week' ? anchor : firstOfMonth( anchor ),
		weekStartsOn
	);
	const last =
		scale === 'week' ? first : addDays( addMonths( anchor, 1 ), -1 );
	const weeks = [];
	for ( let start = first; start <= last; start = addDays( start, 7 ) ) {
		weeks.push(
			Array.from( { length: 7 }, ( _, index ) => addDays( start, index ) )
		);
	}
	return weeks;
}

// The days of `week` a calendar shows: all of them, or Monday to Friday
// when it hides the weekend.
export function shownDays( week, { weekends = true } = {} ) {
	return weekends
		? week
		: week.filter( ( day ) => ! [ 0, 6 ].includes( weekday( day ) ) );
}

// The days of `anchor`'s month that have entries, each with the entries
// that cover it, for the agenda. A range shows on every day it covers.
export function agendaDays( entries, anchor, { weekends = true } = {} ) {
	const first = firstOfMonth( anchor );
	const last = addDays( addMonths( anchor, 1 ), -1 );
	const days = [];
	for ( let day = first; day <= last; day = addDays( day, 1 ) ) {
		if ( shownDays( [ day ], { weekends } ).length === 0 ) {
			continue;
		}
		const covering = entries.filter(
			( entry ) => entry.start <= day && entry.end >= day
		);
		if ( covering.length > 0 ) {
			days.push( { day, entries: covering } );
		}
	}
	return days;
}

// The day `step` months, weeks or days away from `anchor`.
// A day without weekends steps over them; `step` 0 gives the first day
// shown from `anchor` on.
export function stepAnchor( anchor, scale, step, { weekends = true } = {} ) {
	if ( scale === 'day' ) {
		let day = addDays( anchor, step );
		while ( shownDays( [ day ], { weekends } ).length === 0 ) {
			day = addDays( day, step < 0 ? -1 : 1 );
		}
		return day;
	}
	return scale === 'week'
		? addDays( anchor, step * 7 )
		: addMonths( anchor, step );
}

// Rows with a date, as entries in the order they stack on a day, and rows
// without one. Rows that cover several days go first, the longest first;
// rows on one day keep the order they came in, which is the view's sort.
// With `byTime`, a day's rows go by time instead, or by the latest first
// with `latestFirst`.
export function calendarEntries(
	rows,
	field,
	{ byTime = false, latestFirst = false } = {}
) {
	const entries = [];
	const undated = [];
	rows.forEach( ( row, index ) => {
		const days = field ? rowDays( row, field ) : null;
		if ( days ) {
			entries.push( { row, ...days, index } );
		} else {
			undated.push( row );
		}
	} );
	entries.sort( ( first, second ) => {
		const firstLong = first.end > first.start;
		const secondLong = second.end > second.start;
		if ( firstLong !== secondLong ) {
			return firstLong ? -1 : 1;
		}
		if ( firstLong ) {
			return (
				first.start.localeCompare( second.start ) ||
				second.end.localeCompare( first.end ) ||
				first.index - second.index
			);
		}
		if ( byTime ) {
			return (
				( first.time ?? '' ).localeCompare( second.time ?? '' ) *
					( latestFirst ? -1 : 1 ) || first.index - second.index
			);
		}
		return first.index - second.index;
	} );
	return { entries, undated };
}

// Lays out one week, given as the days it shows: seven, or five without
// the weekend. Each entry that covers a shown day becomes a segment from
// `column` over `span` shown days, on the lowest `lane` free on all of
// them. `continuesBefore` and `continuesAfter` say the range goes on past
// the first or the last day of the segment.
//
// With `maxLanes`, a day keeps that many lanes, or one fewer and a "more"
// for the rest when it holds more. A segment shows only when every day it
// covers has room for it; otherwise it counts in each of those days' `more`.
// A day's `more` lists all its entries, for the list it opens.
export function layoutWeek( week, entries, { maxLanes = Infinity } = {} ) {
	const lanes = [];
	const segments = [];
	for ( const entry of entries ) {
		const columns = week
			.map( ( day, column ) =>
				day >= entry.start && day <= entry.end ? column : null
			)
			.filter( ( column ) => column !== null );
		if ( columns.length === 0 ) {
			continue;
		}
		const column = columns[ 0 ];
		const span = columns[ columns.length - 1 ] - column + 1;
		let lane = 0;
		while (
			lanes[ lane ]?.some(
				( taken ) => taken >= column && taken < column + span
			)
		) {
			lane += 1;
		}
		lanes[ lane ] = [
			...( lanes[ lane ] ?? [] ),
			...Array.from( { length: span }, ( _, i ) => column + i ),
		];
		segments.push( {
			entry,
			column,
			span,
			lane,
			continuesBefore: entry.start < week[ column ],
			continuesAfter: entry.end > week[ column + span - 1 ],
		} );
	}

	const perDay = week.map( ( _, column ) =>
		segments.filter(
			( segment ) =>
				segment.column <= column &&
				segment.column + segment.span > column
		)
	);
	const dayLimit = perDay.map( ( daySegments ) => {
		const needed =
			daySegments.reduce(
				( highest, segment ) => Math.max( highest, segment.lane ),
				-1
			) + 1;
		return needed > maxLanes ? maxLanes - 1 : maxLanes;
	} );
	const isShown = ( segment ) => {
		for ( let i = 0; i < segment.span; i++ ) {
			if ( segment.lane >= dayLimit[ segment.column + i ] ) {
				return false;
			}
		}
		return true;
	};
	const shown = segments.filter( isShown );
	const more = perDay.map( ( daySegments, column ) => {
		const hidden = daySegments.filter(
			( segment ) => ! isShown( segment )
		);
		return {
			entries: daySegments.map( ( segment ) => segment.entry ),
			hidden: hidden.length,
			// The "more" takes the slot of the first piece it hides, or the
			// day's last one when that piece sits past it.
			lane: hidden.length
				? Math.min(
						dayLimit[ column ],
						...hidden.map( ( segment ) => segment.lane )
				  )
				: null,
		};
	} );

	return {
		segments: shown,
		more,
		lanes: Math.max(
			0,
			...shown.map( ( segment ) => segment.lane + 1 ),
			...more
				.filter( ( day ) => day.hidden )
				.map( ( day ) => day.lane + 1 )
		),
	};
}

// Lays out a week while `row` is dragged over it. The row gets a place of its
// own, in its order among the entries on screen: it hides none of them, and
// where its order falls among the ones under a day's "more", it goes right
// above the "more".
export function layoutWeekWithDrop( week, entries, row, options ) {
	const base = layoutWeek(
		week,
		entries.filter( ( entry ) => entry.row !== row ),
		options
	);
	const onScreen = new Set( base.segments.map( ( { entry } ) => entry ) );
	const { segments, lanes } = layoutWeek(
		week,
		entries.filter(
			( entry ) => entry.row === row || onScreen.has( entry )
		)
	);
	if ( segments.length === base.segments.length ) {
		return base;
	}
	const more = base.more.map( ( day, column ) =>
		day.hidden
			? {
					...day,
					lane: Math.max(
						0,
						...segments
							.filter(
								( segment ) =>
									segment.column <= column &&
									segment.column + segment.span > column
							)
							.map( ( segment ) => segment.lane + 1 )
					),
			  }
			: day
	);
	return {
		segments,
		more,
		lanes: Math.max(
			lanes,
			...more
				.filter( ( day ) => day.hidden )
				.map( ( day ) => day.lane + 1 )
		),
	};
}
