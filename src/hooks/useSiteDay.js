import { useEffect, useState } from '@wordpress/element';

import { siteToday } from '../utils/siteDay';

const CHECK_EVERY_MS = 60 * 1000;

/**
 * Today on the site's clock, kept up to date while the page stays open, for
 * views whose filters or groups move with it.
 *
 * @param {boolean} isNeeded Whether the caller depends on the day.
 * @return {?string} Today as `YYYY-MM-DD`, or null when it isn't needed.
 */
export default function useSiteDay( isNeeded ) {
	const [ day, setDay ] = useState( siteToday );

	useEffect( () => {
		if ( ! isNeeded ) {
			return undefined;
		}
		const check = () => setDay( siteToday() );
		check();
		// A computer that slept through midnight catches up on waking.
		const timer = setInterval( check, CHECK_EVERY_MS );
		document.addEventListener( 'visibilitychange', check );
		return () => {
			clearInterval( timer );
			document.removeEventListener( 'visibilitychange', check );
		};
	}, [ isNeeded ] );

	return isNeeded ? day : null;
}
