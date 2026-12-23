// Thin client for the Cortext-side Notion REST routes. The client never
// speaks Notion's protocol directly: the controller handles search,
// schema fetch, and row fetch server-side. We only orchestrate the
// import lifecycle here (start → tick → done).

import apiFetch from '@wordpress/api-fetch';
import { addQueryArgs } from '@wordpress/url';

import {
	MAX_STALLED_TICKS,
	fetchRetrying,
	retryWait,
	sleep,
	tickUntilDone,
} from '../utils/tickLoop';

// How long to keep telling the server a failed job stopped while a tick
// still holds it: just past the server's 60 s tick lock, which is how long
// a tick that died without letting go keeps the job.
const MAX_ABANDON_WAIT_SECS = 70;

// The Notion token is saved per user on the server. These calls read,
// save and remove it; responses report `{ connected, workspace_name,
// connected_at }` and never carry the token back.
const CONNECTION_PATH = '/cortext/v1/notion/connection';

export function getConnection() {
	return apiFetch( { path: CONNECTION_PATH } );
}

export function connect( token ) {
	return apiFetch( {
		path: CONNECTION_PATH,
		method: 'PUT',
		data: { token },
	} );
}

export function disconnect() {
	return apiFetch( { path: CONNECTION_PATH, method: 'DELETE' } );
}

/**
 * GET /cortext/v1/notion/collections: every data source the saved
 * connection can reach, as `{ id, title, parent_id, relation_targets }`,
 * plus `document_id` and `document_slug` when it was imported before.
 *
 * @return {Promise<{collections: Array}>} The list of collections.
 */
export function extractCollections() {
	return fetchRetrying( { path: '/cortext/v1/notion/collections' } );
}

/**
 * Every standalone Notion page the saved connection can reach, as
 * `{ id, title, parent_id }`, plus `document_id` and `document_slug` when
 * it was imported before. The server answers in batches; this asks for
 * the next one until there are none left.
 *
 * @param {Function=} onBatch Called with `{ pages }` found so far after
 *                            every batch but the last.
 * @return {Promise<{pages: Array}>} The list of pages.
 */
export async function extractPages( onBatch ) {
	const pages = [];
	let cursor = null;
	while ( true ) {
		const batch = await fetchRetrying( {
			path: cursor
				? addQueryArgs( '/cortext/v1/notion/pages', { cursor } )
				: '/cortext/v1/notion/pages',
		} );
		pages.push( ...batch.pages );
		cursor = batch.next_cursor;
		if ( ! cursor ) {
			return { pages };
		}
		onBatch?.( { pages: [ ...pages ] } );
	}
}

// POST /cortext/v1/notion/import/start — creates the Cortext collection,
// or the document for a page.
function startImport( source ) {
	return apiFetch( {
		path: '/cortext/v1/notion/import/start',
		method: 'POST',
		data: source,
	} );
}

// POST /cortext/v1/notion/import/{jobId}/tick — writes one batch of rows.
function tickImport( jobId ) {
	return apiFetch( {
		path: `/cortext/v1/notion/import/${ encodeURIComponent( jobId ) }/tick`,
		method: 'POST',
	} );
}

// POST /cortext/v1/notion/import/{jobId}/finish — drops the persisted
// job record once the client is done with it. With a `message`, a job the
// server still runs is stopped as an error first, so it shows in the
// recent imports.
function finishImport( jobId, message ) {
	return apiFetch( {
		path: `/cortext/v1/notion/import/${ encodeURIComponent(
			jobId
		) }/finish`,
		method: 'POST',
		data: message ? { message } : undefined,
	} );
}

// Tells the server the client gave up on a job, waiting out a tick that
// still holds it, even one that died. Best effort: the import has failed
// either way.
async function abandonImport( jobId, message ) {
	let waited = 0;
	while ( waited <= MAX_ABANDON_WAIT_SECS ) {
		try {
			await finishImport( jobId, message );
			return;
		} catch ( err ) {
			if ( err?.data?.status !== 429 ) {
				return;
			}
			const wait = Math.max( 1, Number( err.data.retry_after ) || 1 );
			waited += wait;
			await sleep( wait * 1000 );
		}
	}
}

/**
 * Run an import end-to-end: start, then tick until done. `onProgress`
 * is invoked after every tick with the latest `{ processed, total, updating,
 * created, updated, trashed, left, phase, content_total, content_done, skipped,
 * status, has_more, document_id }`. Resolves with the final state, or
 * rejects with the first error encountered. What came in so far stays in
 * Cortext, and importing the database or the page again updates it.
 *
 * When it rejects after the job started, it also tells the server the job
 * stopped, so it's listed in the recent imports. That can take up to a
 * minute while a tick still holds the job, so it doesn't hold the rejection
 * back; `onStopped` is called once the server has it.
 *
 * @param {Object}   source     What to import: `{ data_source_ids }`,
 *                              several collections in one job, or
 *                              `{ page_id }`.
 * @param {Function} onProgress Optional progress callback.
 * @param {Function} onStopped  Optional callback for when a failed job is
 *                              recorded as stopped.
 * @return {Promise<Object>}    Terminal job state.
 */
export async function runImport( source, onProgress, onStopped ) {
	// A start Notion rate-limits stops before writing anything, so it's
	// tried again after the wait Notion asks for. Other failures may come
	// after collections were made, so they aren't.
	let started;
	while ( ! started ) {
		try {
			started = await startImport( source );
		} catch ( err ) {
			if ( err?.data?.status !== 429 ) {
				throw err;
			}
			const wait = retryWait( err, 0 );
			onProgress?.( { retryAfter: wait } );
			await sleep( wait * 1000 );
			onProgress?.( { retryAfter: 0 } );
		}
	}
	onProgress?.( started );

	try {
		return await runTicks( started, onProgress );
	} catch ( err ) {
		abandonImport( started.job_id, err?.message ).then( onStopped );
		throw err;
	}
}

// The tick loop of `runImport`, from the started job to its last state.
async function runTicks( started, onProgress ) {
	const state = await tickUntilDone( started, {
		tick: ( current ) => tickImport( current.job_id ),
		isDone: ( current ) => ! current.has_more,
		// The server stops a job with `status: 'error'` and a message, for
		// example when its collection is archived or trashed mid-import.
		check: ( next ) => {
			if ( next.status === 'error' ) {
				throw new Error( next.message );
			}
		},
		// A rows tick that left `processed` unchanged while still claiming
		// `has_more` is a stall signal: either the server didn't fetch new
		// rows from Notion, or `import_rows` inserted zero. Content ticks
		// can spend several ticks on one long page, so they don't count.
		isStalled: ( next, previous ) =>
			next.phase === 'rows' &&
			next.has_more &&
			next.processed === previous.processed,
		stallMessage:
			`Import stalled: ${ MAX_STALLED_TICKS } consecutive ticks ` +
			'left the processed count unchanged while the ' +
			'server still reports more rows. Aborting.',
		onTick: onProgress,
		onWait: ( wait, current ) =>
			onProgress?.( { ...current, retryAfter: wait } ),
	} );

	// Best-effort cleanup: failure here doesn't change the import
	// outcome, we still resolve with the terminal state.
	finishImport( state.job_id ).catch( () => {} );

	return state;
}
