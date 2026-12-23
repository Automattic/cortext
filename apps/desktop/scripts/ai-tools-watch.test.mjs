import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import watch from '../lib/ai-tools-watch.js';

const wait = ( milliseconds ) =>
	new Promise( ( resolve ) => setTimeout( resolve, milliseconds ) );

test( 'tells about changes in the files of the AI tools, gathered', async ( t ) => {
	const siteRoot = fs.mkdtempSync( path.join( os.tmpdir(), 'cortext-ai-' ) );
	t.after( () => fs.rmSync( siteRoot, { recursive: true, force: true } ) );
	let changes = 0;
	const stop = watch.watchAiTools( {
		siteRoot,
		onChange: () => changes++,
		waitMs: 100,
	} );
	// The system can still tell about the folder's own creation.
	await wait( 500 );
	changes = 0;

	const file = path.join( siteRoot, '.ai-tools/activity.jsonl' );
	fs.writeFileSync( file, 'one' );
	fs.appendFileSync( file, 'two' );
	await wait( 600 );
	assert.ok( changes >= 1 && changes <= 2 );

	stop();
	const before = changes;
	fs.appendFileSync( file, 'three' );
	await wait( 400 );
	assert.equal( changes, before );
} );
