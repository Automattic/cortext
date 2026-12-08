import { isExperimentEnabled } from '../settings';

// Experiment that turns live collections on. Mirrors `Sources::EXPERIMENT`.
export const LIVE_COLLECTIONS_EXPERIMENT = 'live-collections';

export function isLiveCollectionsEnabled() {
	return isExperimentEnabled( LIVE_COLLECTIONS_EXPERIMENT );
}

/**
 * Where a live collection gets its rows, or null for any other collection,
 * or while the experiment is off.
 *
 * @param {?Object} collection Collection record with `cortext_source`.
 * @return {?Object} `{ type, name, label, url, synced_at, error, can_sync,
 *                   stale_after, is_owner }`, or null.
 */
export function getLiveSource( collection ) {
	if ( ! isLiveCollectionsEnabled() ) {
		return null;
	}
	return collection?.cortext_source ?? null;
}
