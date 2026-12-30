/**
 * Date and date-range values for date and datetime properties.
 *
 * A value is a single ISO date or datetime, or a start and an end joined by
 * a slash (`2026-03-01/2026-06-30`). A property that used to be text can hold
 * anything else until it's edited.
 *
 * Kept free of editor imports: the public bundle uses it too.
 */

const SEPARATOR = '/';
const ISO_START_PATTERN = /^\d{4}-\d{2}-\d{2}/;
// Browsers can't read the ending in `5th May 2026`.
const ORDINAL_PATTERN = /(\d)(?:st|nd|rd|th)\b/i;

// Browsers read a date in almost any text (`-3` is a day in 2001), so it has to
// look like one: digits with a year, or a month's name with a year. Keep these
// in step with what `DateValue` reads on the server.
const NUMERIC_DATE_PATTERN =
	/^\d{4}-\d{2}$|\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4}|^\d{1,2}\/\d{1,2}\/\d{2}$/;
const NAMED_MONTH_PATTERN =
	/^(?=.*\b\d{4}\b|\d{1,2}\D+\d{2}$).*\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i;

// Returns `{ start, end }` with `end` null for a single date, or null when
// the value is empty or isn't a date.
export function parseDateRange( value ) {
	if (
		typeof value !== 'string' ||
		! (
			NUMERIC_DATE_PATTERN.test( value ) ||
			NAMED_MONTH_PATTERN.test( value )
		)
	) {
		return null;
	}
	const parts = value.split( SEPARATOR );
	const [ start, end ] =
		parts.length === 2 && ISO_START_PATTERN.test( value )
			? parts
			: [ value.replace( ORDINAL_PATTERN, '$1' ) ];
	return Number.isNaN( Date.parse( start ) )
		? null
		: { start, end: end || null };
}

export function joinDateRange( start, end ) {
	if ( ! start ) {
		return end || '';
	}
	return end && end !== start ? `${ start }${ SEPARATOR }${ end }` : start;
}

export function dateRangeStart( value ) {
	return parseDateRange( value )?.start ?? value;
}

export function dateRangeEnd( value ) {
	const parts = parseDateRange( value );
	return parts?.end ?? parts?.start ?? value;
}

// DataViews' date sort with ranges ordered by their start.
export function sortByDateRangeStart( a, b, direction ) {
	const timeA = new Date( dateRangeStart( a ) ).getTime();
	const timeB = new Date( dateRangeStart( b ) ).getTime();
	return direction === 'asc' ? timeA - timeB : timeB - timeA;
}
