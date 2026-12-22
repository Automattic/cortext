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

export const sleep = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );

/**
 * Seconds to wait before trying a failed request again, or null when it
 * would fail again. Rate limits wait as long as the server asks.
 *
 * @param {Error}  err      What the request failed with.
 * @param {number} failures Failures other than rate limits in a row
 *                          before this one.
 * @return {number|null} Seconds to wait.
 */
export function retryWait( err, failures ) {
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
 * A request that reads from Notion and writes nothing, tried again the way
 * import ticks are when it fails with a rate limit or a server error.
 * Listing can fail either way: it walks up Notion's blocks to place items
 * that sit in a column or a toggle.
 *
 * @param {Object}      options        `apiFetch` options.
 * @param {Object}      [retry]        How to wait.
 * @param {AbortSignal} [retry.signal] Stops trying again once aborted;
 *                                     the last error is thrown.
 * @param {Function}    [retry.onWait] Told the seconds before the next
 *                                     try, and 0 when it starts.
 * @return {Promise<Object>} The response.
 */
export async function fetchRetrying( options, { signal, onWait } = {} ) {
	let failures = 0;
	while ( true ) {
		try {
			return await apiFetch( options );
		} catch ( err ) {
			const wait = retryWait( err, failures );
			if ( wait === null || signal?.aborted ) {
				throw err;
			}
			if ( err?.data?.status !== 429 ) {
				failures += 1;
			}
			onWait?.( wait );
			await sleep( wait * 1000 );
			if ( signal?.aborted ) {
				throw err;
			}
			onWait?.( 0 );
		}
	}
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

// Where a Notion import's job lives. Other sources run their jobs the same
// way under their own path.
const NOTION_IMPORT_PATH = '/cortext/v1/notion/import';

// POST /cortext/v1/notion/import/start — creates the Cortext collection,
// or the document for a page.
function startImport( source, base ) {
	return apiFetch( {
		path: `${ base }/start`,
		method: 'POST',
		data: source,
	} );
}

// POST /cortext/v1/notion/import/{jobId}/tick — writes one batch of rows.
function tickImport( jobId, base ) {
	return apiFetch( {
		path: `${ base }/${ encodeURIComponent( jobId ) }/tick`,
		method: 'POST',
	} );
}

// POST /cortext/v1/notion/import/{jobId}/finish — drops the persisted
// job record once the client is done with it. With a `message`, a job the
// server still runs is stopped as an error first, so it shows in the
// recent imports.
function finishImport( jobId, message, base ) {
	return apiFetch( {
		path: `${ base }/${ encodeURIComponent( jobId ) }/finish`,
		method: 'POST',
		data: message ? { message } : undefined,
	} );
}

// Tells the server the client gave up on a job, waiting out a tick that
// still holds it, even one that died. Best effort: the import has failed
// either way.
async function abandonImport( jobId, message, base ) {
	let waited = 0;
	while ( waited <= MAX_ABANDON_WAIT_SECS ) {
		try {
			await finishImport( jobId, message, base );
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
 * @param {string}   base       Path of the source's import routes.
 * @return {Promise<Object>}    Terminal job state.
 */
export async function runImport(
	source,
	onProgress,
	onStopped,
	base = NOTION_IMPORT_PATH
) {
	// A start Notion rate-limits stops before writing anything, so it's
	// tried again after the wait Notion asks for. Other failures may come
	// after collections were made, so they aren't.
	let started;
	while ( ! started ) {
		try {
			started = await startImport( source, base );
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
		return await tickUntilDone( started, onProgress, base );
	} catch ( err ) {
		abandonImport( started.job_id, err?.message, base ).then( onStopped );
		throw err;
	}
}

// The tick loop of `runImport`, from the started job to its last state.
async function tickUntilDone( started, onProgress, base ) {
	let state = started;
	let stalledTicks = 0;
	let failedTicks = 0;
	while ( state.has_more ) {
		let next;
		try {
			next = await tickImport( state.job_id, base );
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
	finishImport( state.job_id, undefined, base ).catch( () => {} );

	return state;
}
