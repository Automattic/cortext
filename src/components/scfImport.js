// Client for the Secure Custom Fields import routes. The job runs like a
// Notion one (start, tick until done, finish), so it reuses `runImport`.

import apiFetch from '@wordpress/api-fetch';

import { runImport } from './notionImport';

/**
 * GET /cortext/v1/scf/sources: whether SCF is active, and the post types
 * with fields the current user can import, as `{ post_type, label, count,
 * document_id }`.
 *
 * @return {Promise<{active: boolean, post_types: Array}>} The sources.
 */
export function getSources() {
	return apiFetch( { path: '/cortext/v1/scf/sources' } );
}

/**
 * Imports post types together, so relations between them come along.
 *
 * @param {string[]} postTypes  Post types to import.
 * @param {Function} onProgress Progress callback, as for `runImport`.
 * @param {Function} onStopped  Called once a failed job is recorded.
 * @return {Promise<Object>} Terminal job state.
 */
export function importPostTypes( postTypes, onProgress, onStopped ) {
	return runImport(
		{ post_types: postTypes },
		onProgress,
		onStopped,
		'/cortext/v1/scf/import'
	);
}
