/**
 * Dates that move with today, kept in a filter as text like
 * `relative:this_week`. `includes/FieldValues/RelativeDate.php` lists them
 * and reads the same text on the server.
 *
 * Kept free of editor imports: the public bundle uses it too.
 */
import { getSettings } from '@wordpress/date';

import {
	addDays,
	addMonths,
	daysBetween,
	firstOfMonth,
	siteToday,
	weekday,
} from './siteDay';

const PREFIX = 'relative:';
const PAST_OR_NEXT = /^(past|next)_(\d{1,4})_(days|weeks|months|years)$/;
const AGO_OR_FROM_NOW = /^(\d{1,4})_(days|weeks|months|years)_(ago|from_now)$/;

export function isRelativeDate( value ) {
	return typeof value === 'string' && value.startsWith( PREFIX );
}

export function hasRelativeDates( filters ) {
	return ( Array.isArray( filters ) ? filters : [] ).some(
		( filter ) =>
			isRelativeDate( filter?.value ) ||
			hasRelativeDates( filter?.filters )
	);
}

/**
 * A relative date in parts, for the inputs that edit it.
 *
 * @param {string} value Text like `relative:past_7_days`.
 * @return {{kind:string,count:?number,unit:?string}} `kind` is the whole name,
 *         or `past`, `next`, `ago` or `from_now` with a count and a unit.
 */
export function relativeDateParts( value ) {
	const name = value.slice( PREFIX.length );
	const span = PAST_OR_NEXT.exec( name );
	if ( span ) {
		return { kind: span[ 1 ], count: Number( span[ 2 ] ), unit: span[ 3 ] };
	}
	const day = AGO_OR_FROM_NOW.exec( name );
	if ( day ) {
		return { kind: day[ 3 ], count: Number( day[ 1 ] ), unit: day[ 2 ] };
	}
	return { kind: name, count: null, unit: null };
}

export function relativeDate( { kind, count, unit } ) {
	if ( kind === 'past' || kind === 'next' ) {
		return `${ PREFIX }${ kind }_${ count }_${ unit }`;
	}
	if ( kind === 'ago' || kind === 'from_now' ) {
		return `${ PREFIX }${ count }_${ unit }_${ kind }`;
	}
	return `${ PREFIX }${ kind }`;
}

// A month from January 31 is the last day of February.
function moved( day, count, unit ) {
	if ( unit === 'days' || unit === 'weeks' ) {
		return addDays( day, unit === 'weeks' ? count * 7 : count );
	}
	const first = addMonths( day, unit === 'years' ? count * 12 : count );
	const length = daysBetween( first, addMonths( first, 1 ) );
	return addDays( first, Math.min( Number( day.slice( 8 ) ), length ) - 1 );
}

/**
 * The first and last day a relative date means.
 *
 * @param {string} value   Text like `relative:today`.
 * @param {string} [today] Today, as `YYYY-MM-DD`.
 * @return {?string[]} Both days, or null for text that isn't one.
 */
export function relativeDays( value, today = siteToday() ) {
	const { kind, count, unit } = relativeDateParts( value );
	switch ( kind ) {
		case 'today':
			return [ today, today ];
		case 'yesterday':
		case 'tomorrow': {
			const day = addDays( today, kind === 'tomorrow' ? 1 : -1 );
			return [ day, day ];
		}
		case 'this_week': {
			const start = Number( getSettings()?.l10n?.startOfWeek ) || 0;
			const first = addDays(
				today,
				-( ( weekday( today ) - start + 7 ) % 7 )
			);
			return [ first, addDays( first, 6 ) ];
		}
		case 'this_month':
			return [
				firstOfMonth( today ),
				addDays( addMonths( today, 1 ), -1 ),
			];
		case 'this_year': {
			const year = today.slice( 0, 4 );
			return [ `${ year }-01-01`, `${ year }-12-31` ];
		}
		case 'past':
			return [ moved( today, -count, unit ), today ];
		case 'next':
			return [ today, moved( today, count, unit ) ];
		case 'ago':
		case 'from_now': {
			const day = moved( today, kind === 'ago' ? -count : count, unit );
			return [ day, day ];
		}
		default:
			return null;
	}
}
