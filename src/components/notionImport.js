// Thin client for the Cortext-side Notion REST routes. The client never
// speaks Notion's protocol directly: the controller handles search,
// schema fetch, and row fetch server-side. We only orchestrate the
// import lifecycle here (start → tick → done).

import apiFetch from '@wordpress/api-fetch';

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

// Consecutive failed ticks tolerated before giving up, waiting 2, 4, 8, 16
// and 32 seconds in between.
const MAX_TRANSIENT_RETRIES = 5;

// Tries at telling the server a failed job stopped, while a tick of it
// still holds the job.
const MAX_ABANDON_ATTEMPTS = 3;

const sleep = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );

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

// POST /cortext/v1/notion/import/start — creates the Cortext collection.
function startImport( key, dataSourceId ) {
	return apiFetch( {
		path: '/cortext/v1/notion/import/start',
		method: 'POST',
		headers: { 'X-Notion-Key': key },
		data: { data_source_id: dataSourceId },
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

// Tells the server the client gave up on a job, waiting out a tick that's
// still running on the server. Best effort: the import has failed either
// way.
async function abandonImport( key, jobId, message ) {
	for ( let attempt = 0; attempt < MAX_ABANDON_ATTEMPTS; attempt++ ) {
		try {
			await finishImport( key, jobId, message );
			return;
		} catch ( err ) {
			if ( err?.data?.status !== 429 ) {
				return;
			}
			await sleep(
				Math.max( 1, Number( err.data.retry_after ) || 1 ) * 1000
			);
		}
	}
}

/**
 * Run an import end-to-end: start, then tick until done. `onProgress`
 * is invoked after every tick with the latest `{ processed, phase,
 * content_done, skipped, status, has_more, collection_id }`. Resolves with the final state, or
 * rejects with the first error encountered (the partial collection
 * stays behind in Cortext — per the v1 "always new copy" decision the
 * user can re-run from scratch).
 *
 * @param {string}   key          Notion integration key.
 * @param {string}   dataSourceId The data source to import.
 * @param {Function} onProgress   Optional progress callback.
 * @return {Promise<Object>}      Terminal job state.
 */
export async function runImport( key, dataSourceId, onProgress ) {
	const started = await startImport( key, dataSourceId );
	onProgress?.( started );

	try {
		return await tickUntilDone( key, started, onProgress );
	} catch ( err ) {
		await abandonImport( key, started.job_id, err?.message );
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
			const status = err?.data?.status;
			let wait;
			if ( status === 429 ) {
				// HTTP 429 (Too Many Requests)
				wait = Math.min(
					MAX_RETRY_AFTER_SECS,
					Math.max( 1, Number( err.data.retry_after ) || 1 )
				);
			} else if (
				TRANSIENT_STATUSES.includes( status ) &&
				failedTicks < MAX_TRANSIENT_RETRIES
			) {
				failedTicks += 1;
				wait = 2 ** failedTicks;
			} else {
				throw err;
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
