// The values a calendar or a timeline writes when a row moves to other days,
// one end of its range moves, or a row is created on a day.
import { joinDateRange, parseDateRange } from '../../utils/dateRange';
import {
	addDays,
	daysBetween,
	partsToValue,
	siteParts,
} from '../../utils/siteDay';

// A row moves on a calendar or a timeline by changing its date, so the date
// has to be one people can edit: not Created or Last edited, a formula or a
// rollup.
export function canMoveOnCalendar( field ) {
	return Boolean( field ) && field.editable !== false;
}

// `value` moved by `days`. A range moves whole and keeps its length; a
// datetime keeps its time on the site's clock.
export function shiftDateValue( value, type, days ) {
	const range = parseDateRange( value );
	const shift = ( end ) => {
		const parts = siteParts( end, type );
		return parts
			? partsToValue( addDays( parts.day, days ), parts.time, type )
			: end;
	};
	if ( ! range ) {
		return value;
	}
	return joinDateRange(
		shift( range.start ),
		range.end ? shift( range.end ) : null
	);
}

// `value` with its start or its end (`edge`) moved by `days`, never past the
// other end. A single date becomes a range when its end moves.
export function shiftDateEdge( value, type, edge, days ) {
	const range = parseDateRange( value );
	const start = siteParts( range?.start, type );
	if ( ! start ) {
		return value;
	}
	const end = siteParts( range.end, type ) ?? start;
	const moving = edge === 'start' ? start : end;
	let day = addDays( moving.day, days );
	if ( edge === 'start' && day > end.day ) {
		day = end.day;
	}
	if ( edge === 'end' && day < start.day ) {
		day = start.day;
	}
	const moved = partsToValue( day, moving.time, type );
	return edge === 'start'
		? joinDateRange( moved, partsToValue( end.day, end.time, type ) )
		: joinDateRange( partsToValue( start.day, start.time, type ), moved );
}

// The values of a range kept in two properties, `{ start, end }`, after it
// moves (`mode` 'move') or one of its ends does by `days`. `entry` holds
// the days the range covers now. An end that's empty is the start's day,
// and moving it gives it one.
export function shiftDatePair(
	{ start, end },
	{ startType, endType },
	entry,
	mode,
	days
) {
	if ( mode === 'move' ) {
		return {
			start: shiftDateValue( start, startType, days ),
			end: end ? shiftDateValue( end, endType, days ) : end,
		};
	}
	const length = daysBetween( entry.start, entry.end );
	if ( mode === 'start' ) {
		return {
			start: shiftDateValue( start, startType, Math.min( days, length ) ),
			// An empty end stays on the day the bar was, so it stretches.
			end:
				end || days >= 0
					? end
					: dateValueForDay( entry.start, endType ),
		};
	}
	const moved = Math.max( days, -length );
	return {
		start,
		end: end
			? shiftDateValue( end, endType, moved )
			: dateValueForDay(
					addDays( entry.start, Math.max( days, 0 ) ),
					endType
			  ),
	};
}

// The value a row without a date takes when it lands on `day`, or that a
// row created on `day` starts with. A datetime starts at midnight on the
// site's clock.
export function dateValueForDay( day, type ) {
	return partsToValue( day, null, type );
}
