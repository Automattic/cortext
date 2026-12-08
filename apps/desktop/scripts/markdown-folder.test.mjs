import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test, { mock } from 'node:test';

import markdownFolderModule from '../lib/markdown-folder.js';

const { createMarkdownFolder, isWatchedPath } = markdownFolderModule;
const ORIGIN = 'http://127.0.0.1:43123';

function fakeWatch() {
	const watchers = [];
	const watch = ( root, options, listener ) => {
		const watcher = new EventEmitter();
		watcher.root = root;
		watcher.options = options;
		watcher.closed = false;
		watcher.close = () => {
			watcher.closed = true;
		};
		watcher.emitPath = ( filename ) => listener( 'change', filename );
		watchers.push( watcher );
		return watcher;
	};
	return { watch, watchers };
}

function fakeFetch( respond = () => ( {} ) ) {
	const calls = [];
	const fetch = async ( url, init ) => {
		const body = init.body ? JSON.parse( init.body ) : undefined;
		const call = { url, init, body };
		calls.push( call );
		const result = await respond( call );
		const status = result?.status ?? 200;
		return {
			ok: status < 400,
			status,
			json: async () => result?.data ?? { enabled: true, conflicts: [] },
		};
	};
	return { fetch, calls };
}

async function flushPromises() {
	for ( let i = 0; i < 10; i++ ) {
		await Promise.resolve();
	}
}

function setup( respond ) {
	const { fetch, calls } = fakeFetch( respond );
	const { watch, watchers } = fakeWatch();
	const changes = [];
	const folder = createMarkdownFolder( {
		origin: ORIGIN,
		authHeader: 'X-Cortext-Desktop-Token',
		authToken: 'secret',
		onChanged: ( detail ) => changes.push( detail ),
		fetch,
		watch,
	} );
	return { folder, calls, watchers, changes };
}

test( 'only visible Markdown files are watched', () => {
	assert.equal( isWatchedPath( 'notes.md' ), true );
	assert.equal( isWatchedPath( 'Projects/Plan.MD' ), true );
	assert.equal( isWatchedPath( 'Projects\\Plan.md' ), true );
	assert.equal( isWatchedPath( 'notes.txt' ), false );
	assert.equal( isWatchedPath( 'Projects' ), false );
	assert.equal( isWatchedPath( '.trash/notes.md' ), false );
	assert.equal( isWatchedPath( 'Projects/.notes.md.a1b2.tmp' ), false );
	assert.equal( isWatchedPath( '.git/notes.md' ), false );
	assert.equal( isWatchedPath( 'a/.hidden/b.md' ), false );
	assert.equal( isWatchedPath( '' ), false );
} );

test( 'requests carry the runtime token and JSON bodies', async () => {
	const { folder, calls } = setup( () => ( {
		data: { path: '/docs', enabled: true, conflicts: [] },
	} ) );

	await folder.choose( '/docs' );

	assert.equal( calls[ 0 ].url, `${ ORIGIN }/wp-json/cortext/v1/folder` );
	assert.equal( calls[ 0 ].init.method, 'POST' );
	assert.equal(
		calls[ 0 ].init.headers[ 'X-Cortext-Desktop-Token' ],
		'secret'
	);
	assert.equal(
		calls[ 0 ].init.headers[ 'Content-Type' ],
		'application/json'
	);
	assert.deepEqual( calls[ 0 ].body, { path: '/docs' } );
	assert.equal( folder.isEnabled(), true );
	folder.close();
} );

test( 'choosing starts watching recursively and stopping closes it', async () => {
	const { folder, watchers } = setup( ( { init } ) => ( {
		data: {
			path: '/docs',
			enabled: init.method !== 'DELETE',
			conflicts: [],
		},
	} ) );

	await folder.choose( '/docs' );
	assert.equal( watchers.length, 1 );
	assert.equal( watchers[ 0 ].root, '/docs' );
	assert.deepEqual( watchers[ 0 ].options, { recursive: true } );

	await folder.stop();
	assert.equal( watchers[ 0 ].closed, true );
	assert.equal( folder.isWatching(), false );
	assert.equal( folder.isEnabled(), false );
} );

test( 'a failed choice throws the server message', async () => {
	const { folder, watchers } = setup( () => ( {
		status: 400,
		data: {
			code: 'cortext_folder_unwritable',
			message: "Cortext can't write to that folder. Pick another one.",
		},
	} ) );

	await assert.rejects( folder.choose( '/nope' ), {
		message: "Cortext can't write to that folder. Pick another one.",
	} );
	assert.equal( watchers.length, 0 );
} );

test( 'resuming catches up once, then reports debounced changes', async () => {
	mock.timers.enable( { apis: [ 'setTimeout' ] } );
	try {
		const { folder, calls, watchers, changes } = setup( ( { url } ) =>
			url.endsWith( '/sync' )
				? {
						data: {
							log: { unchanged: 3 },
							documents: [],
							conflicts: [],
							enabled: true,
						},
				  }
				: {
						data: {
							log: { 'a.md': 'applied', 'b/c.md': 'unchanged' },
							documents: [ 12 ],
							conflicts: [],
							enabled: true,
						},
				  }
		);

		await folder.resume( '/docs' );
		assert.equal( calls.length, 1 );
		assert.ok( calls[ 0 ].url.endsWith( '/folder/sync' ) );
		assert.equal( changes.length, 0 );

		const [ watcher ] = watchers;
		watcher.emitPath( 'a.md' );
		mock.timers.tick( 200 );
		watcher.emitPath( 'b\\c.md' );
		watcher.emitPath( '.trash/old.md' );
		watcher.emitPath( 'a.md' );
		mock.timers.tick( 299 );
		assert.equal( calls.length, 1 );

		mock.timers.tick( 1 );
		await flushPromises();
		assert.equal( calls.length, 2 );
		assert.ok( calls[ 1 ].url.endsWith( '/folder/changes' ) );
		assert.deepEqual( calls[ 1 ].body, { paths: [ 'a.md', 'b/c.md' ] } );
		assert.deepEqual( changes, [
			{
				log: { 'a.md': 'applied', 'b/c.md': 'unchanged' },
				documents: [ 12 ],
				conflicts: [],
			},
		] );
		folder.close();
	} finally {
		mock.timers.reset();
	}
} );

test( 'paths that arrive mid-request wait for the next request', async () => {
	mock.timers.enable( { apis: [ 'setTimeout' ] } );
	try {
		let release;
		const { folder, calls, watchers } = setup( ( { url } ) => {
			if ( url.endsWith( '/folder' ) ) {
				return {
					data: { path: '/docs', enabled: true, conflicts: [] },
				};
			}
			return new Promise( ( resolve ) => {
				release = () =>
					resolve( {
						data: {
							log: {},
							documents: [],
							conflicts: [],
							enabled: true,
						},
					} );
			} );
		} );
		await folder.choose( '/docs' );
		const [ watcher ] = watchers;

		watcher.emitPath( 'one.md' );
		mock.timers.tick( 300 );
		await flushPromises();
		assert.equal( calls.length, 2 );

		watcher.emitPath( 'two.md' );
		watcher.emitPath( 'three.md' );
		mock.timers.tick( 300 );
		await flushPromises();
		assert.equal( calls.length, 2, 'waits for the request in flight' );

		release();
		await flushPromises();
		assert.equal( calls.length, 3 );
		assert.deepEqual( calls[ 2 ].body, {
			paths: [ 'two.md', 'three.md' ],
		} );

		release();
		await flushPromises();
		folder.close();
	} finally {
		mock.timers.reset();
	}
} );

test( 'unchanged files stay quiet; new conflicts are reported', async () => {
	mock.timers.enable( { apis: [ 'setTimeout' ] } );
	try {
		const conflict = { id: 7, title: 'Plan', path: 'plan.md' };
		let round = 0;
		const { folder, watchers, changes } = setup( ( { url } ) => {
			if ( url.endsWith( '/folder' ) ) {
				return {
					data: { path: '/docs', enabled: true, conflicts: [] },
				};
			}
			round++;
			return {
				data: {
					log: { 'plan.md': round === 1 ? 'unchanged' : 'conflict' },
					documents: [],
					conflicts: round === 1 ? [] : [ conflict ],
					enabled: true,
				},
			};
		} );
		await folder.choose( '/docs' );
		const [ watcher ] = watchers;

		watcher.emitPath( 'plan.md' );
		mock.timers.tick( 300 );
		await flushPromises();
		assert.equal( changes.length, 0 );

		watcher.emitPath( 'plan.md' );
		mock.timers.tick( 300 );
		await flushPromises();
		assert.equal( changes.length, 1 );
		assert.deepEqual( changes[ 0 ].conflicts, [ conflict ] );
		folder.close();
	} finally {
		mock.timers.reset();
	}
} );

test( 'errors are logged and turning the folder off elsewhere stops watching', async () => {
	mock.timers.enable( { apis: [ 'setTimeout' ] } );
	const consoleError = mock.method( console, 'error', () => {} );
	try {
		const { folder, watchers } = setup( ( { url } ) =>
			url.endsWith( '/folder' )
				? { data: { path: '/docs', enabled: true, conflicts: [] } }
				: {
						status: 409,
						data: {
							code: 'cortext_folder_off',
							message: "Documents aren't kept in a folder.",
						},
				  }
		);
		await folder.choose( '/docs' );

		watchers[ 0 ].emitPath( 'a.md' );
		mock.timers.tick( 300 );
		await flushPromises();

		assert.equal( consoleError.mock.callCount(), 1 );
		assert.equal( watchers[ 0 ].closed, true );
		assert.equal( folder.isEnabled(), false );
	} finally {
		consoleError.mock.restore();
		mock.timers.reset();
	}
} );

test( 'falls back to a flat watch where recursion is unsupported', () => {
	const roots = [];
	const watch = ( root, options, listener ) => {
		if ( typeof options === 'object' && options.recursive ) {
			const error = new Error( 'no recursion' );
			error.code = 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM';
			throw error;
		}
		roots.push( root );
		assert.equal( typeof ( listener ?? options ), 'function' );
		return { close() {}, on() {} };
	};
	const folder = createMarkdownFolder( {
		origin: ORIGIN,
		authHeader: 'X',
		authToken: 't',
		fetch: async () => ( { ok: true, json: async () => ( {} ) } ),
		watch,
	} );

	folder.start( '/docs' );
	assert.deepEqual( roots, [ '/docs' ] );
	assert.equal( folder.isWatching(), true );
	folder.close();
} );
