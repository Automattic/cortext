import { getDate } from '@wordpress/date';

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
