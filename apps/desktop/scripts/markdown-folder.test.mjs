import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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

function setup( respond, options = {} ) {
	const { fetch, calls } = fakeFetch( respond );
	const { watch, watchers } = fakeWatch();
	const changes = [];
	const progress = [];
	const folder = createMarkdownFolder( {
		origin: ORIGIN,
		authHeader: 'X-Cortext-Desktop-Token',
		authToken: 'secret',
		onChanged: ( detail ) => changes.push( detail ),
		onProgress: ( done ) => progress.push( done ),
		fetch,
		watch,
		...options,
	} );
	return { folder, calls, watchers, changes, progress };
}

test( 'only visible Markdown files are watched', () => {
	assert.equal( isWatchedPath( 'plan.md' ), true );
	assert.equal( isWatchedPath( 'Projects/Plan.MD' ), true );
	assert.equal( isWatchedPath( 'Projects\\Plan.md' ), true );
	assert.equal( isWatchedPath( 'plan.txt' ), false );
	assert.equal( isWatchedPath( 'Projects' ), false );
	assert.equal( isWatchedPath( '.trash/plan.md' ), false );
	assert.equal( isWatchedPath( 'Projects/.plan.md.a1b2.tmp' ), false );
	assert.equal( isWatchedPath( '.git/plan.md' ), false );
	assert.equal( isWatchedPath( 'a/.hidden/b.md' ), false );
	assert.equal( isWatchedPath( '' ), false );
} );

test( 'requests carry the runtime token and JSON bodies', async () => {
	const { folder, calls } = setup( () => ( {
		data: { path: '/docs', enabled: true, conflicts: [] },
	} ) );

	await folder.choose( '/docs' );

	assert.equal(
		calls[ 0 ].url,
		`${ ORIGIN }/index.php?rest_route=/cortext/v1/folder`
	);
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
							log: { applied: 1, unchanged: 1 },
							documents: [ 12 ],
							images: [ 30 ],
							looks: [ 14 ],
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
				log: { applied: 1, unchanged: 1 },
				documents: [ 12 ],
				images: [ 30 ],
				looks: [ 14 ],
				conflicts: [],
			},
		] );
		folder.close();
	} finally {
		mock.timers.reset();
	}
} );

test( 'a folder that moved is reported, other files are not', async () => {
	const { folder, calls, watchers } = setup( undefined, {
		debounceMs: 1,
		isFile: ( changed ) => changed.endsWith( 'photo.png' ),
	} );
	await folder.resume( '/docs' );
	for ( const changed of [
		'Projects',
		'Old\\Projects',
		'photo.png',
		'.obsidian',
		'.obsidian/workspace.json',
	] ) {
		watchers[ 0 ].emitPath( changed );
	}
	await new Promise( ( resolve ) => setTimeout( resolve, 20 ) );
	assert.deepEqual( calls.at( -1 ).body, {
		paths: [ 'Projects', 'Old/Projects' ],
	} );
	folder.close();
} );

test( 'the files the server names are watched though they are hidden', async () => {
	const { folder, calls, watchers } = setup(
		() => ( {
			data: {
				path: '/docs',
				enabled: true,
				conflicts: [],
				own: [ '.order', '.templates' ],
			},
		} ),
		{ debounceMs: 1, isFile: () => true }
	);
	await folder.getState();
	await folder.resume( '/docs' );
	for ( const changed of [
		'.order',
		'Books\\.order',
		'Books/.templates/Novel.md',
		'Books/.templates/.order',
		'.templates',
		'.order.a1b2c3d4.tmp',
		'Books/.templates/.Novel.md.a1b2c3d4.tmp',
		'.trash/Books/.order',
		'.git/.order',
	] ) {
		watchers[ 0 ].emitPath( changed );
	}
	await new Promise( ( resolve ) => setTimeout( resolve, 20 ) );
	assert.deepEqual( calls.at( -1 ).body, {
		paths: [
			'.order',
			'Books/.order',
			'Books/.templates/Novel.md',
			'Books/.templates/.order',
			'.templates',
		],
	} );
	folder.close();
} );

test( 'images of the kinds the server names are reported', async () => {
	const { folder, calls, watchers } = setup(
		() => ( {
			data: {
				path: '/docs',
				enabled: true,
				conflicts: [],
				types: [ 'png', 'jpg' ],
			},
		} ),
		{ debounceMs: 1, isFile: () => true }
	);
	await folder.getState();
	await folder.resume( '/docs' );
	for ( const changed of [
		'Pasted image 1.png',
		'Books\\Photo.JPG',
		'movie.mp4',
		'png',
		'.trash/old.png',
		'attachments/.tram.png.a1b2c3d4.tmp',
	] ) {
		watchers[ 0 ].emitPath( changed );
	}
	await new Promise( ( resolve ) => setTimeout( resolve, 20 ) );
	assert.deepEqual( calls.at( -1 ).body, {
		paths: [ 'Pasted image 1.png', 'Books/Photo.JPG' ],
	} );
	folder.close();
} );

test( 'a file still being saved is asked about again until it settles', async () => {
	let asks = 0;
	const { folder, calls, watchers } = setup(
		( { url } ) => ( {
			data: {
				enabled: true,
				conflicts: [],
				types: [ 'mp3' ],
				unsettled:
					url.endsWith( '/changes' ) && ++asks < 3
						? [ 'song.mp3' ]
						: [],
			},
		} ),
		{ debounceMs: 1, settleMs: 5, isFile: () => true }
	);
	await folder.resume( '/docs' );
	watchers[ 0 ].emitPath( 'song.mp3' );
	await new Promise( ( resolve ) => setTimeout( resolve, 80 ) );
	const changes = calls.filter( ( { url } ) => url.endsWith( '/changes' ) );
	assert.equal( changes.length, 3 );
	assert.deepEqual( changes.at( -1 ).body, { paths: [ 'song.mp3' ] } );
	folder.close();
} );

test( 'a new look alone is told to the page', async () => {
	const { folder, watchers, changes } = setup(
		( { url } ) => ( {
			data: {
				enabled: true,
				conflicts: [],
				types: [ 'png' ],
				log: {},
				documents: [],
				images: url.endsWith( '/changes' ) ? [ 30 ] : [],
				looks: [],
			},
		} ),
		{ debounceMs: 1, isFile: () => true }
	);
	await folder.resume( '/docs' );
	watchers[ 0 ].emitPath( 'tram.png' );
	await new Promise( ( resolve ) => setTimeout( resolve, 20 ) );
	assert.deepEqual(
		changes.map( ( { images } ) => images ),
		[ [ 30 ] ]
	);
	folder.close();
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
		mock.timers.tick( 50 );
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
					log: { [ round === 1 ? 'unchanged' : 'conflict' ]: 1 },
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

test( 'long work goes on a bit at a time, with progress', async () => {
	mock.timers.enable( { apis: [ 'setTimeout' ] } );
	try {
		const left = [ 8, 6, 2, 0 ];
		let clock = 10000;
		const { folder, calls, changes, progress, watchers } = setup(
			() => ( {
				data: {
					path: '/docs',
					enabled: true,
					conflicts: [],
					log: { applied: 1 },
					documents: [ left.length ],
					doing: left.length > 1 ? 'writing' : 'reading',
					left: left.shift(),
				},
			} ),
			{ now: () => clock }
		);

		await folder.choose( '/docs' );
		assert.deepEqual( progress, [
			{ doing: 'writing', done: 0, left: 8 },
		] );
		assert.equal( changes.length, 1 );

		// What Cortext writes comes back from the watcher: it goes along with
		// the next request instead of putting it off.
		watchers[ 0 ].emitPath( 'one.md' );
		mock.timers.tick( 50 );
		await flushPromises();
		assert.deepEqual( calls[ 1 ].body, { paths: [ 'one.md' ] } );
		mock.timers.tick( 50 );
		await flushPromises();
		assert.ok( calls[ 2 ].url.endsWith( '/folder/work' ) );
		assert.equal( changes.length, 1, 'the page is told now and then' );

		clock += 100;
		mock.timers.tick( 50 );
		await flushPromises();
		assert.deepEqual( progress, [
			{ doing: 'writing', done: 0, left: 8 },
			{ doing: 'writing', done: 0.25, left: 6 },
			{ doing: 'writing', done: 0.75, left: 2 },
			null,
		] );
		assert.deepEqual( changes[ 1 ].documents, [ 3, 2, 1 ] );

		mock.timers.tick( 5000 );
		await flushPromises();
		assert.equal( calls.length, 4, 'nothing left, nothing asked' );
		folder.close();
	} finally {
		mock.timers.reset();
	}
} );

test( 'a page instead of an answer is an error, not a folder', async () => {
	const { folder } = setup();
	const { folder: broken } = setup( undefined, {
		fetch: async () => ( {
			ok: true,
			status: 200,
			json: async () => {
				throw new SyntaxError( 'Unexpected token <' );
			},
		} ),
	} );

	await assert.rejects( broken.choose( '/docs' ), /no answer/ );
	assert.equal( broken.isWatching(), false );
	await folder.choose( '/docs' );
	assert.equal( folder.isEnabled(), true );
	folder.close();
} );

test( 'files a save left to write are asked for', async () => {
	mock.timers.enable( { apis: [ 'setTimeout' ] } );
	try {
		const { folder, calls, watchers } = setup();
		await folder.resume( '/docs' );

		watchers[ 0 ].emitPath( '.cortext' );
		mock.timers.tick( 300 );
		await flushPromises();
		assert.equal( calls.length, 2 );
		assert.ok( calls[ 1 ].url.endsWith( '/folder/work' ) );
		folder.close();
	} finally {
		mock.timers.reset();
	}
} );

test( 'a request that fails is tried again with its files, not forever', async () => {
	mock.timers.enable( { apis: [ 'setTimeout' ] } );
	const consoleError = mock.method( console, 'error', () => {} );
	try {
		const { folder, calls, watchers } = setup( ( { url } ) =>
			url.endsWith( '/changes' ) ? { status: 500, data: null } : undefined
		);
		await folder.resume( '/docs' );
		watchers[ 0 ].emitPath( 'a.md' );
		mock.timers.tick( 300 );
		await flushPromises();
		for ( let i = 0; i < 20; i++ ) {
			mock.timers.tick( 1000 );
			await flushPromises();
		}
		const tries = calls.filter( ( { url } ) => url.endsWith( '/changes' ) );
		assert.equal( tries.length, 5 );
		assert.deepEqual( tries[ 4 ].body, { paths: [ 'a.md' ] } );
		folder.close();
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

test( 'finds files of the folder and nothing else', async () => {
	const root = fs.mkdtempSync( path.join( os.tmpdir(), 'cortext-find-' ) );
	try {
		const docs = path.join( root, 'docs' );
		fs.mkdirSync( path.join( docs, 'Photos' ), { recursive: true } );
		fs.writeFileSync( path.join( docs, 'Photos', 'castle.png' ), '' );
		fs.writeFileSync( path.join( docs, '.secret.png' ), '' );
		fs.writeFileSync( path.join( root, 'outside.png' ), '' );
		const { folder } = setup();
		assert.equal( folder.find( 'Photos/castle.png' ), null );
		folder.start( docs );
		assert.equal(
			folder.find( 'Photos/castle.png' ),
			path.join( docs, 'Photos', 'castle.png' )
		);
		for ( const other of [
			'../outside.png',
			'Photos/../../outside.png',
			'.secret.png',
			'gone.png',
			'Photos',
			'',
			null,
		] ) {
			assert.equal( folder.find( other ), null );
		}
		await folder.stop();
		assert.equal( folder.find( 'Photos/castle.png' ), null );
	} finally {
		fs.rmSync( root, { recursive: true } );
	}
} );
