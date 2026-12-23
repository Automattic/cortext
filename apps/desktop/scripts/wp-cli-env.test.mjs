import assert from 'node:assert/strict';
import test from 'node:test';

import { wpCliEnv } from './wp-cli-env.mjs';

test( 'wp-cli gets no secrets, PHP settings or personal config', () => {
	assert.deepEqual(
		wpCliEnv( '/build/home', {
			PATH: '/bin',
			SystemRoot: 'C:\\Windows',
			TMPDIR: '/tmp',
			HOME: '/Users/someone',
			GITHUB_TOKEN: 'secret',
			MATCH_PASSWORD: 'secret',
			PHPRC: '/elsewhere',
			WP_CLI_PACKAGES_DIR: '/elsewhere',
		} ),
		{
			PATH: '/bin',
			SystemRoot: 'C:\\Windows',
			TMPDIR: '/tmp',
			HOME: '/build/home',
			CORTEXT_DESKTOP_RUNTIME_ORIGIN: 'http://127.0.0.1:1',
		}
	);
} );
