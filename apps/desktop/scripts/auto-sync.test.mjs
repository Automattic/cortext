import assert from 'node:assert/strict';
import test from 'node:test';

import { createAutoSync } from '../lib/auto-sync.js';

function harness( markers ) {
	const calls = { syncs: 0, results: [] };
	let current = markers;
	const autoSync = createAutoSync( {
		isEnabled: () => true,
		readMarkers: async () => current,
		runSync: async () => {
			calls.syncs += 1;
			// A sync writes to both sites, which moves both markers.
			current = {
				local: `${ current.local }+`,
				remote: `${ current.remote }+`,
			};
			return { crdt_merges: 0 };
		},
		onResult: ( outcome ) => calls.results.push( outcome ),
	} );
	return {
		autoSync,
		calls,
		change: ( side ) => {
			current = { ...current, [ side ]: `${ current[ side ] }!` };
		},
	};
}

test( 'auto sync runs once, then only after either site changes', async () => {
	const { autoSync, calls, change } = harness( { local: 'a', remote: 'b' } );

	await autoSync.tick();
	await autoSync.tick();
	assert.equal( calls.syncs, 1 );

	change( 'remote' );
	await autoSync.tick();
	await autoSync.tick();
	assert.equal( calls.syncs, 2 );

	change( 'local' );
	await autoSync.tick();
	assert.equal( calls.syncs, 3 );
	assert.equal( calls.results.length, 3 );
} );

test( 'auto sync retries after a failure and reports it', async () => {
	let fail = true;
	const results = [];
	let syncs = 0;
	const autoSync = createAutoSync( {
		isEnabled: () => true,
		readMarkers: async () => ( { local: 'a', remote: 'b' } ),
		runSync: async () => {
			syncs += 1;
			if ( fail ) {
				throw new Error( 'Remote site is offline.' );
			}
			return {};
		},
		onResult: ( outcome ) => results.push( outcome ),
	} );

	await autoSync.tick();
	fail = false;
	await autoSync.tick();
	await autoSync.tick();

	assert.equal( syncs, 2 );
	assert.equal( results[ 0 ].error.message, 'Remote site is offline.' );
	assert.equal( results[ 1 ].error, undefined );
} );

test( 'auto sync waits while disabled, unpaired or already running', async () => {
	let enabled = false;
	let markers = null;
	let release;
	let syncs = 0;
	const autoSync = createAutoSync( {
		isEnabled: () => enabled,
		readMarkers: async () => markers,
		runSync: () => {
			syncs += 1;
			return new Promise( ( resolve ) => {
				release = resolve;
			} );
		},
		onResult: () => {},
	} );

	await autoSync.tick();
	enabled = true;
	await autoSync.tick();
	assert.equal( syncs, 0 );

	markers = { local: 'a', remote: 'b' };
	const first = autoSync.tick();
	await new Promise( ( resolve ) => setImmediate( resolve ) );
	await autoSync.tick();
	release( {} );
	await first;
	assert.equal( syncs, 1 );
} );
