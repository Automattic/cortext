import assert from 'node:assert/strict';
import test from 'node:test';

import { createSingleFlight } from '../lib/single-flight.js';

function deferred() {
	let resolve;
	let reject;
	const promise = new Promise( ( resolvePromise, rejectPromise ) => {
		resolve = resolvePromise;
		reject = rejectPromise;
	} );
	return { promise, resolve, reject };
}

test( 'concurrent calls share one in-flight task', async () => {
	const pending = deferred();
	let calls = 0;
	const run = createSingleFlight( () => {
		calls += 1;
		return pending.promise;
	} );

	const first = run();
	const second = run();
	assert.equal( first, second );
	await Promise.resolve();
	assert.equal( calls, 1 );

	pending.resolve( 'done' );
	assert.equal( await first, 'done' );
} );

test( 'a completed task allows the next run to start', async () => {
	let calls = 0;
	const run = createSingleFlight( async () => {
		calls += 1;
		return calls;
	} );

	assert.equal( await run(), 1 );
	assert.equal( await run(), 2 );
} );

test( 'a failed task also releases the next run', async () => {
	let calls = 0;
	const run = createSingleFlight( async () => {
		calls += 1;
		if ( calls === 1 ) {
			throw new Error( 'failed' );
		}
		return 'recovered';
	} );

	await assert.rejects( run(), /failed/ );
	assert.equal( await run(), 'recovered' );
} );
