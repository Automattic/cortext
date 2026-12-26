import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { findProblems } from '../../scripts/demo-samples.mjs';

const LIBRARY = path.resolve(
	path.dirname( fileURLToPath( import.meta.url ) ),
	'../../playground/samples/library.zip'
);

it( 'ships only samples in the demo library', () => {
	const library = JSON.parse(
		execFileSync( 'unzip', [ '-p', LIBRARY, 'library.json' ], {
			encoding: 'utf8',
			maxBuffer: 50e6,
		} )
	);

	assert.deepEqual( findProblems( library ), [] );
	assert.deepEqual( Object.keys( library.usermeta ).sort(), [
		'cortext_favorites',
		'cortext_workspace_home',
	] );
	assert.ok( library.posts.every( ( post ) => ! ( 'post_author' in post ) ) );
} );

it( 'finds what a library must not have', () => {
	const problems = findProblems( {
		posts: [ { guid: 'http://127.0.0.1:9400/?p=1' } ],
	} );

	assert.equal( problems.length, 1 );
} );
