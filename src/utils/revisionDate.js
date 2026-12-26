import { getDate } from '@wordpress/date';
import { __, sprintf } from '@wordpress/i18n';

import { formatInSiteTimeZone } from './siteDate';

const year = ( moment ) => formatInSiteTimeZone( moment, { year: 'numeric' } );

/**
 * A version's date as the History list and the revision bar show it:
 * "Dec 12, 8:23 PM" on the site's clock, with the year only when it isn't
 * the current one. Versions saved minutes apart stay distinguishable, which
 * relative times ("an hour ago") are not.
 *
 * @param {?string} value Revision or document date.
 * @param {Date}    now   Moment the year compares against.
 * @return {string} The date, or '' without one.
 */
export function shortRevisionDate( value, now = new Date() ) {
	if ( ! value ) {
		return '';
	}
	const moment = getDate( value );
	return formatInSiteTimeZone( moment, {
		month: 'short',
		day: 'numeric',
		...( year( moment ) === year( now ) ? {} : { year: 'numeric' } ),
		hour: 'numeric',
		minute: '2-digit',
	} );
}

/**
 * The full date, for a tooltip.
 *
 * @param {?string} value Revision or document date.
 * @return {string} The date, or '' without one.
 */
export function fullRevisionDate( value ) {
	return value
		? formatInSiteTimeZone( getDate( value ), {
				dateStyle: 'long',
				timeStyle: 'short',
		  } )
		: '';
}

const DAY_IN_MS = 24 * 60 * 60 * 1000;

// The day a moment falls on, on the site's clock, as `YYYY-MM-DD`.
function siteDay( moment ) {
	return formatInSiteTimeZone(
		moment,
		{ year: 'numeric', month: '2-digit', day: '2-digit' },
		'en-CA'
	);
}

/**
 * A version's time of day, for a row under its day in the History list.
 *
 * @param {?string} value Revision or document date.
 * @return {string} The time, or '' without one.
 */
export function revisionTime( value ) {
	return value
		? formatInSiteTimeZone( getDate( value ), {
				hour: 'numeric',
				minute: '2-digit',
		  } )
		: '';
}

/**
 * Which day a version belongs to in the History list: a key to group by, and
 * its label ("Today", "Yesterday", "Dec 13", with the year only when it isn't
 * the current one).
 *
 * @param {?string} value Revision or document date.
 * @param {Date}    now   Moment "today" means.
 * @return {{key: string, label: string}} The day, both empty without a date.
 */
export function revisionDay( value, now = new Date() ) {
	if ( ! value ) {
		return { key: '', label: '' };
	}
	const moment = getDate( value );
	const key = siteDay( moment );
	let label;
	if ( key === siteDay( now ) ) {
		label = __( 'Today', 'cortext' );
	} else if ( key === siteDay( new Date( now.getTime() - DAY_IN_MS ) ) ) {
		label = __( 'Yesterday', 'cortext' );
	} else {
		label = formatInSiteTimeZone( moment, {
			month: 'short',
			day: 'numeric',
			...( year( moment ) === year( now ) ? {} : { year: 'numeric' } ),
		} );
	}
	return { key, label };
}

/**
 * When a version was saved, by its day in the History list and its time:
 * "Yesterday, 11:08 PM".
 *
 * @param {?string} value Revision or document date.
 * @return {string} The date, or '' without one.
 */
export function revisionDayAndTime( value ) {
	return value
		? sprintf(
				/* translators: 1: a day, e.g. "Yesterday" or "Dec 13". 2: a time, e.g. "11:08 PM". */
				__( '%1$s, %2$s', 'cortext' ),
				revisionDay( value ).label,
				revisionTime( value )
		  )
		: '';
}
