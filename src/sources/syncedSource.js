import apiFetch from '@wordpress/api-fetch';
import { addQueryArgs } from '@wordpress/url';

import { isExperimentEnabled } from '../settings';

// Experiment that turns synced collections on. Mirrors `Sources::EXPERIMENT`.
export const SYNCED_COLLECTIONS_EXPERIMENT = 'synced-collections';

export function isSyncedCollectionsEnabled() {
	return isExperimentEnabled( SYNCED_COLLECTIONS_EXPERIMENT );
}

/**
 * The synced document a web address opens in its source, like the document of
 * a GitHub issue. Null when there's none, and while the experiment is off.
 *
 * @param {string} url A web address.
 * @return {Promise<?number>} Document ID.
 */
export async function findSyncedDocument( url ) {
	if ( ! isSyncedCollectionsEnabled() ) {
		return null;
	}
	const found = await apiFetch( {
		path: addQueryArgs( '/cortext/v1/sources/document', { url } ),
	} ).catch( () => null );
	return found?.id || null;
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
