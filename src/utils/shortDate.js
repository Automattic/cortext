import { humanTimeDiff } from '@wordpress/date';

import { formatInSiteTimeZone } from './siteDate';

const RELATIVE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * "2 hours ago" for the last week, then a short date on the site's clock. The
 * year only shows when it isn't the current one.
 *
 * @param {Date} moment When it happened.
 * @param {Date} now    Moment the relative date counts from.
 * @return {string} Short date.
 */
export function shortDate( moment, now ) {
	if ( now.getTime() - moment.getTime() < RELATIVE_WINDOW_MS ) {
		return humanTimeDiff( moment, now );
	}
	const year = ( date ) => formatInSiteTimeZone( date, { year: 'numeric' } );
	return formatInSiteTimeZone( moment, {
		month: 'short',
		day: 'numeric',
		...( year( moment ) === year( now ) ? {} : { year: 'numeric' } ),
	} );
}

/**
 * Date and time on the site's clock, for a tooltip.
 *
 * @param {Date} moment When it happened.
 * @return {string} Full date.
 */
export function fullDate( moment ) {
	return formatInSiteTimeZone( moment, {
		dateStyle: 'long',
		timeStyle: 'short',
	} );
}
