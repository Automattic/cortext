// Thin client for the Cortext-side Notion REST routes. The client never
// speaks Notion's protocol directly: the controller handles search,
// schema fetch, and row fetch server-side. We only orchestrate the
// import lifecycle here (start → tick → done).

import apiFetch from '@wordpress/api-fetch';
import { addQueryArgs } from '@wordpress/url';

// Consecutive ticks during which `processed` stays flat while the
// server still claims `has_more`. One such page is plausible (e.g. a
// Notion view that returns zero results on a page); two in a row likely
// means an infinite loop and we'd rather fail loud.
const MAX_STALLED_TICKS = 2;

// HTTP 429 (Too Many Requests): limit for Retry-After values. In practice,
// Notion should never emit a value close to this.
const MAX_RETRY_AFTER_SECS = 60;

// Failures worth another try: Notion or the network having a bad moment,
// or this site timing out. A missing status means the request never got an
// answer. Tick state is saved on the server, so a retried tick carries on
// where the failed one stopped.
const TRANSIENT_STATUSES = [ undefined, 500, 502, 503, 504 ];

// Consecutive failed requests tolerated before giving up, waiting 2, 4, 8,
// 16 and 32 seconds in between.
const MAX_TRANSIENT_RETRIES = 5;

// How long to keep telling the server a failed job stopped while a tick
// still holds it: just past the server's 60 s tick lock, which is how long
// a tick that died without letting go keeps the job.
const MAX_ABANDON_WAIT_SECS = 70;

const sleep = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );

/**
 * Seconds to wait before trying a failed request again, or null when it
 * would fail again. Rate limits wait as long as the server asks.
 *
 * @param {Error}  err      What the request failed with.
 * @param {number} failures Failures other than rate limits in a row
 *                          before this one.
 * @return {number|null} Seconds to wait.
 */
function retryWait( err, failures ) {
	const status = err?.data?.status;
	if ( status === 429 ) {
		// HTTP 429 (Too Many Requests)
		return Math.min(
			MAX_RETRY_AFTER_SECS,
			Math.max( 1, Number( err.data.retry_after ) || 1 )
		);
	}
	if (
		TRANSIENT_STATUSES.includes( status ) &&
		failures < MAX_TRANSIENT_RETRIES
	) {
		return 2 ** ( failures + 1 );
	}
	return null;
}

/**
 * GET /cortext/v1/notion/collections — every data source reachable
 * with the given key, as `{ id, title }`. Used to populate the Import
 * screen's list.
 *
 * @param {string} key Notion integration key.
 * @return {Promise<{collections: Array}>} The list of collections.
 */
export function extractCollections( key ) {
	return apiFetch( {
		path: '/cortext/v1/notion/collections',
		headers: { 'X-Notion-Key': key },
	} );
}

/**
 * Every standalone Notion page reachable with the given key, as
 * `{ id, title, parent_id }`. The server answers in batches; this asks for
 * the next one until there are none left, trying a failed batch again the
 * way import ticks do.
 *
 * @param {string} key Notion integration key.
 * @return {Promise<{pages: Array}>} The list of pages.
 */
export async function extractPages( key ) {
	const pages = [];
	let cursor = null;
	let failures = 0;
	// A retry goes round again with the same cursor, which can be null for
	// the first batch, so the loop ends only once a batch says it's the last.
	while ( true ) {
		let batch;
		try {
			batch = await apiFetch( {
				path: cursor
					? addQueryArgs( '/cortext/v1/notion/pages', { cursor } )
					: '/cortext/v1/notion/pages',
				headers: { 'X-Notion-Key': key },
			} );
		} catch ( err ) {
			const wait = retryWait( err, failures );
			if ( wait === null ) {
				throw err;
			}
			if ( err?.data?.status !== 429 ) {
				failures += 1;
			}
			await sleep( wait * 1000 );
			continue;
		}
		failures = 0;
		pages.push( ...batch.pages );
		cursor = batch.next_cursor;
		if ( ! cursor ) {
			return { pages };
		}
	}
}

// POST /cortext/v1/notion/import/start — creates the Cortext collection,
// or the document for a page.
function startImport( key, source ) {
	return apiFetch( {
		path: '/cortext/v1/notion/import/start',
		method: 'POST',
		headers: { 'X-Notion-Key': key },
		data: source,
	} );
}

// POST /cortext/v1/notion/import/{jobId}/tick — writes one batch of rows.
function tickImport( key, jobId ) {
	return apiFetch( {
		path: `/cortext/v1/notion/import/${ encodeURIComponent( jobId ) }/tick`,
		method: 'POST',
		headers: { 'X-Notion-Key': key },
	} );
}

// POST /cortext/v1/notion/import/{jobId}/finish — drops the persisted
// job record once the client is done with it. With a `message`, a job the
// server still runs is stopped as an error first, so it shows in the
// recent imports.
function finishImport( key, jobId, message ) {
	return apiFetch( {
		path: `/cortext/v1/notion/import/${ encodeURIComponent(
			jobId
		) }/finish`,
		method: 'POST',
		headers: { 'X-Notion-Key': key },
		data: message ? { message } : undefined,
	} );
}

// Tells the server the client gave up on a job, waiting out a tick that
// still holds it, even one that died. Best effort: the import has failed
// either way.
async function abandonImport( key, jobId, message ) {
	let waited = 0;
	while ( waited <= MAX_ABANDON_WAIT_SECS ) {
		try {
			await finishImport( key, jobId, message );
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
 * is invoked after every tick with the latest `{ processed, updating,
 * created, updated, trashed, phase, content_total, content_done, skipped,
 * status, has_more, document_id }`. Resolves with the final state, or
 * rejects with the first error encountered. What came in so far stays in
 * Cortext; importing the database again updates it, and importing the page
 * again makes a new copy.
 *
 * When it rejects after the job started, it also tells the server the job
 * stopped, so it's listed in the recent imports. That can take up to a
 * minute while a tick still holds the job, so it doesn't hold the rejection
 * back; `onStopped` is called once the server has it.
 *
 * @param {string}   key        Notion integration key.
 * @param {Object}   source     What to import: `{ data_source_id }` or
 *                              `{ page_id }`.
 * @param {Function} onProgress Optional progress callback.
 * @param {Function} onStopped  Optional callback for when a failed job is
 *                              recorded as stopped.
 * @return {Promise<Object>}    Terminal job state.
 */
export async function runImport( key, source, onProgress, onStopped ) {
	const started = await startImport( key, source );
	onProgress?.( started );

	try {
		return await tickUntilDone( key, started, onProgress );
	} catch ( err ) {
		abandonImport( key, started.job_id, err?.message ).then( onStopped );
		throw err;
	}
}

// The tick loop of `runImport`, from the started job to its last state.
async function tickUntilDone( key, started, onProgress ) {
	let state = started;
	let stalledTicks = 0;
	let failedTicks = 0;
	while ( state.has_more ) {
		let next;
		try {
			next = await tickImport( key, state.job_id );
			failedTicks = 0;
		} catch ( err ) {
			const wait = retryWait( err, failedTicks );
			if ( wait === null ) {
				throw err;
			}
			if ( err?.data?.status !== 429 ) {
				failedTicks += 1;
			}

			onProgress?.( { ...state, retryAfter: wait } );
			await sleep( wait * 1000 );
			onProgress?.( { ...state, retryAfter: 0 } );
			continue;
		}

		// The server stops a job with `status: 'error'` and a message, for
		// example when its collection is archived or trashed mid-import.
		if ( next.status === 'error' ) {
			throw new Error( next.message );
		}

		// A rows tick that left `processed` unchanged while still claiming
		// `has_more` is a stall signal: either the server didn't fetch
		// new rows from Notion, or `import_rows` inserted zero. One
		// such page can happen; consecutive stalls almost certainly
		// mean a runaway loop, so we bail. Content ticks can spend
		// several ticks on one long page, so they don't count.
		if (
			next.phase === 'rows' &&
			next.has_more &&
			next.processed === state.processed
		) {
			stalledTicks += 1;
			if ( stalledTicks >= MAX_STALLED_TICKS ) {
				throw new Error(
					`Import stalled: ${ stalledTicks } consecutive ticks ` +
						'left the processed count unchanged while the ' +
						'server still reports more rows. Aborting.'
				);
			}
		} else {
			stalledTicks = 0;
		}

		state = next;
		onProgress?.( state );
	}

	// Best-effort cleanup: failure here doesn't change the import
	// outcome — we still resolve with the terminal state.
	finishImport( key, state.job_id ).catch( () => {} );

	return state;
}
