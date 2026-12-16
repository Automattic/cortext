import apiFetch from '@wordpress/api-fetch';

import { getUsageStats } from './settings';

// Starts with what the server already counted today, so a page load doesn't
// report those again.
const sent = new Set( window.cortextSettings?.usageStats?.featuresToday );

/**
 * Tells the server someone used a feature, which counts it once a day. Sent
 * once per page load per feature, and never when sharing is off.
 *
 * @param {string} feature One of the server's `UsageStats::FEATURES`.
 */
export function countFeature( feature ) {
	if ( sent.has( feature ) || ! getUsageStats().enabled ) {
		return;
	}
	sent.add( feature );
	apiFetch( {
		path: '/cortext/v1/usage-stats/count',
		method: 'POST',
		data: { feature },
		keepalive: true,
	} ).catch( () => {} );
}
