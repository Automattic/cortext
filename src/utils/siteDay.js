/**
 * Days on the site's clock, as `YYYY-MM-DD` strings.
 *
 * A date property holds a day. A datetime holds a moment in UTC, shown on
 * the site's clock, so its day is the site's day at that moment. Day
 * arithmetic runs on the strings in UTC, where every day has 24 hours.
 *
 * Kept free of editor imports: the public bundle uses it too.
 */
import { dateI18n, getDate } from '@wordpress/date';

import { siteLocale } from './siteDate';

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const OFFSET_PATTERN = /(?:z|[+-]\d{2}:?\d{2})$/i;
const NAIVE_DATETIME_PATTERN = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/;
const DAY_IN_MS = 24 * 60 * 60 * 1000;

// A value's day (`YYYY-MM-DD`) and, for datetimes, its time (`HH:mm`) on the
// site's clock. Stored datetimes are moments in UTC; a just-picked one has no
// offset yet and is already on the site's clock.
export function siteParts( value, type ) {
	if ( ! value ) {
		return null;
	}
	// A day alone is a day for either type: a date formula on a published
	// page comes as a datetime property holding a day.
	if ( DATE_ONLY_PATTERN.test( value ) ) {
		return { day: value, time: null };
	}
	if ( type === 'date' ) {
		return null;
	}
	if ( ! OFFSET_PATTERN.test( value ) ) {
		const match = NAIVE_DATETIME_PATTERN.exec( value );
		return match
			? { day: match[ 1 ], time: `${ match[ 2 ] }:${ match[ 3 ] }` }
			: null;
	}
	const moment = getDate( value );
	if ( Number.isNaN( moment.getTime() ) ) {
		return null;
	}
	return {
		day: dateI18n( 'Y-m-d', value ),
		time: dateI18n( 'H:i', value ),
	};
}

// A date is saved as its day; a datetime as a time on the site's clock with
// no offset, which the server stores as a moment in UTC.
export function partsToValue( day, time, type ) {
	return type === 'date' ? day : `${ day }T${ time ?? '00:00' }:00`;
}

// Today on the site's clock.
export function siteToday() {
	return dateI18n( 'Y-m-d', new Date() );
}

function dayToUtc( day ) {
	const [ year, month, date ] = day.split( '-' ).map( Number );
	return Date.UTC( year, month - 1, date );
}

function utcToDay( time ) {
	return new Date( time ).toISOString().slice( 0, 10 );
}

export function addDays( day, count ) {
	return utcToDay( dayToUtc( day ) + count * DAY_IN_MS );
}

// Whole days from `from` to `to`, negative when `to` comes first.
export function daysBetween( from, to ) {
	return Math.round( ( dayToUtc( to ) - dayToUtc( from ) ) / DAY_IN_MS );
}

// 0 for Sunday through 6 for Saturday.
export function weekday( day ) {
	return new Date( dayToUtc( day ) ).getUTCDay();
}

// The first day of the week `day` is in, for a week that starts on
// `weekStartsOn` (0 for Sunday).
export function startOfWeek( day, weekStartsOn = 0 ) {
	return addDays( day, -( ( weekday( day ) - weekStartsOn + 7 ) % 7 ) );
}

export function firstOfMonth( day ) {
	return `${ day.slice( 0, 7 ) }-01`;
}

// The first day of the month `count` months after the one `day` is in.
export function addMonths( day, count ) {
	const [ year, month ] = day.split( '-' ).map( Number );
	return utcToDay( Date.UTC( year, month - 1 + count, 1 ) );
}

// Formats a time on the site's clock (`HH:mm`), short enough for a card:
// 9 AM, 9:30 AM, or 09:00 on a 24-hour clock.
export function formatClock( time, { hour12 = true } = {} ) {
	const [ hours, minutes ] = time.split( ':' ).map( Number );
	return new Intl.DateTimeFormat( siteLocale(), {
		hour: hour12 ? 'numeric' : '2-digit',
		minute: hour12 && minutes === 0 ? undefined : '2-digit',
		hour12,
		timeZone: 'UTC',
	} ).format( new Date( Date.UTC( 2000, 0, 1, hours, minutes ) ) );
}

// Formats a day with a PHP date format, in UTC so the day stays the same.
export function formatDay( format, day ) {
	return dateI18n( format, `${ day }T00:00:00Z`, 'UTC' );
}
