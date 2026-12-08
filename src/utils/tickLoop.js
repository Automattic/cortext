// Runs work the server does a tick at a time: an import, a synced collection's
// sync. The browser asks for the next tick until the work is done, waits as
// long as the server asks on a rate limit, and tries again after a server
// error or a dropped connection, since the server keeps where a tick
// stopped.

import apiFetch from '@wordpress/api-fetch';

// Consecutive ticks that made no progress while the server still claims
// there's more. One such tick is plausible; two in a row likely means an
// infinite loop and we'd rather fail loud.
export const MAX_STALLED_TICKS = 2;

// HTTP 429 (Too Many Requests): limit for Retry-After values.
const MAX_RETRY_AFTER_SECS = 60;

// Failures worth another try: the remote service or the network having a
// bad moment, or this site timing out. A missing status means the request
// never got an answer.
const TRANSIENT_STATUSES = [ undefined, 500, 502, 503, 504 ];

// Consecutive failed requests tolerated before giving up, waiting 2, 4, 8,
// 16 and 32 seconds in between.
const MAX_TRANSIENT_RETRIES = 5;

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

/**
 * Calls `attempt` until it resolves, waiting `retryWait` between failures.
 *
 * @param {Function}    attempt        Returns a promise for one try.
 * @param {Object}      [retry]        How to wait.
 * @param {AbortSignal} [retry.signal] Stops trying again once aborted;
 *                                     the last error is thrown.
 * @param {Function}    [retry.onWait] Told the seconds before the next
 *                                     try, and 0 when it starts.
 * @return {Promise<*>} What `attempt` resolved with.
 */
async function withRetries( attempt, { signal, onWait } = {} ) {
	let failures = 0;
	while ( true ) {
		try {
			return await attempt();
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
 * A request that writes nothing, or that the server can safely take again,
 * tried again when it fails with a rate limit or a server error.
 *
 * @param {Object}      options        `apiFetch` options.
 * @param {Object}      [retry]        How to wait.
 * @param {AbortSignal} [retry.signal] Stops trying again once aborted.
 * @param {Function}    [retry.onWait] Told the seconds before the next
 *                                     try, and 0 when it starts.
 * @return {Promise<Object>} The response.
 */
export function fetchRetrying( options, retry ) {
	return withRetries( () => apiFetch( options ), retry );
}

/**
 * Asks for ticks until the work is done.
 *
 * @param {Object}      start               State the work starts from.
 * @param {Object}      loop                How to tick.
 * @param {Function}    loop.tick           Runs one tick from a state,
 *                                          resolving with the next one.
 * @param {Function}    loop.isDone         Whether a state is the last one.
 * @param {Function}    [loop.check]        Throws when a tick's answer says
 *                                          the work stopped. Called with the
 *                                          next and the previous state.
 * @param {Function}    [loop.isStalled]    Whether a tick made no progress,
 *                                          from the next and the previous
 *                                          state.
 * @param {Function}    [loop.onTick]       Told every state after a tick.
 * @param {Function}    [loop.onWait]       Told the seconds before a retry
 *                                          and the state it retries from,
 *                                          and 0 when it starts.
 * @param {AbortSignal} [loop.signal]       Stops retrying once aborted.
 * @param {string}      [loop.stallMessage] What to throw on a stall.
 * @return {Promise<Object>} The last state.
 */
export async function tickUntilDone(
	start,
	{
		tick,
		isDone,
		check,
		isStalled,
		onTick,
		onWait,
		signal,
		stallMessage = 'Stalled: ticks stopped making progress.',
	}
) {
	let state = start;
	let stalledTicks = 0;
	while ( ! isDone( state ) ) {
		const previous = state;
		const next = await withRetries( () => tick( previous ), {
			signal,
			onWait: ( wait ) => onWait?.( wait, previous ),
		} );

		check?.( next, previous );

		if ( isStalled?.( next, previous ) ) {
			stalledTicks += 1;
			if ( stalledTicks >= MAX_STALLED_TICKS ) {
				throw new Error( stallMessage );
			}
		} else {
			stalledTicks = 0;
		}

		state = next;
		onTick?.( state );
	}
	return state;
}
