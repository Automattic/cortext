// The calendar's weeks and where each row sits in them. Rows are placed by
// the days of their date property on the site's clock: a date with an end
// covers every day of its range, and one that crosses into another week
// shows as a piece in each.
import { parseDateRange } from '../../utils/dateRange';
import {
	addDays,
	addMonths,
	daysBetween,
	firstOfMonth,
	siteParts,
	weekday,
} from '../../utils/siteDay';

// The date types a calendar can show rows by.
const DATE_TYPES = [ 'date', 'datetime' ];

export function isCalendarDateField( field ) {
	return DATE_TYPES.includes( field?.type );
}

// Whether a date property holds days or moments. Published pages give both
// kinds the DataViews type `datetime`, so the property's own type decides.
export function calendarDateType( field ) {
	return DATE_TYPES.includes( field?.cortextFieldType )
		? field.cortextFieldType
		: field?.type;
}

// The view's date property, or the first one that can be edited, or the
// first one at all (Created is always there).
export function resolveCalendarDateField( fields, dateFieldId ) {
	const dateFields = fields.filter( isCalendarDateField );
	return (
		dateFields.find( ( field ) => field.id === dateFieldId ) ??
		dateFields.find( ( field ) => field.editable !== false ) ??
		dateFields[ 0 ] ??
		null
	);
}

export function startOfWeek( day, weekStartsOn = 0 ) {
	return addDays( day, -( ( weekday( day ) - weekStartsOn + 7 ) % 7 ) );
}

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

// The day `step` months or weeks away from `anchor`.
export function stepAnchor( anchor, scale, step ) {
	return scale === 'week'
		? addDays( anchor, step * 7 )
		: addMonths( anchor, step );
}

// The days a row covers, `{ start, end, time }`, or null without a date.
// `time` is the start's time on the site's clock, for datetimes.
export function rowDays( row, field ) {
	const type = calendarDateType( field );
	const range = parseDateRange( field.getValue?.( { item: row } ) );
	const start = siteParts( range?.start, type );
	if ( ! start ) {
		return null;
	}
	let end = siteParts( range.end, type );
	// A range that ends at midnight ends on the day before.
	if ( end?.time === '00:00' && end.day > start.day ) {
		end = { day: addDays( end.day, -1 ), time: '24:00' };
	}
	return {
		start: start.day,
		end: end && end.day > start.day ? end.day : start.day,
		time: start.time,
	};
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

// For a calendar that shows `first` to `last` and none of `entries`: the day
// to go to for the nearest of them, the later one when two are as near, and
// whether they all start in its month.
export function matchesElsewhere( entries, first, last ) {
	let nearest = null;
	for ( const { start, end } of entries ) {
		const isLater = start > last;
		const distance = isLater
			? daysBetween( last, start )
			: daysBetween( end, first );
		if (
			! nearest ||
			distance < nearest.distance ||
			( distance === nearest.distance && isLater )
		) {
			nearest = { distance, day: isLater ? start : end };
		}
	}
	const month = nearest?.day.slice( 0, 7 );
	return {
		day: nearest?.day ?? null,
		isOneMonth: entries.every(
			( { start, end } ) =>
				start.slice( 0, 7 ) === month || end.slice( 0, 7 ) === month
		),
	};
}

// Lays out one week. Each entry that touches it becomes a segment from
// `column` over `span` days, on the lowest `lane` free on all of them.
// `continuesBefore` and `continuesAfter` say the range goes on in the
// week before or after.
//
// With `maxLanes`, a day keeps that many lanes, or one fewer and a "more"
// for the rest when it holds more. A segment shows only when every day it
// covers has room for it; otherwise it counts in each of those days' `more`.
// A day's `more` lists all its entries, for the list it opens.
export function layoutWeek( week, entries, { maxLanes = Infinity } = {} ) {
	const first = week[ 0 ];
	const last = week[ week.length - 1 ];
	const lanes = [];
	const segments = entries
		.filter( ( entry ) => entry.start <= last && entry.end >= first )
		.map( ( entry ) => {
			const from = entry.start < first ? first : entry.start;
			const to = entry.end > last ? last : entry.end;
			const column = daysBetween( first, from );
			const span = daysBetween( from, to ) + 1;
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
			return {
				entry,
				column,
				span,
				lane,
				continuesBefore: entry.start < first,
				continuesAfter: entry.end > last,
			};
		} );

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
