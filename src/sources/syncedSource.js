import { isExperimentEnabled } from '../settings';

// Experiment that turns synced collections on. Mirrors `Sources::EXPERIMENT`.
export const SYNCED_COLLECTIONS_EXPERIMENT = 'synced-collections';

export function isSyncedCollectionsEnabled() {
	return isExperimentEnabled( SYNCED_COLLECTIONS_EXPERIMENT );
}

/**
 * Where a synced collection gets its rows, or null for any other collection,
 * or while the experiment is off.
 *
 * @param {?Object} collection Collection record with `cortext_source`.
 * @return {?Object} `{ type, name, label, url, synced_at, error, can_sync,
 *                   stale_after, is_owner }`, or null.
 */
export function getSyncedSource( collection ) {
	if ( ! isSyncedCollectionsEnabled() ) {
		return null;
	}
	return collection?.cortext_source ?? null;
}
