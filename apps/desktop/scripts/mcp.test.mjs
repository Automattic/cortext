import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import runtime from '../lib/runtime.js';
import siteHold from '../lib/site-hold.js';
import {
	readMarker,
	refreshSiteIfOutdated,
	writeMarker,
} from '../lib/site-refresh.js';
import zipHelpers from './zip.js';

const { mcpCommand, phpExecutable } = runtime;
const { holdSite } = siteHold;
const { zipDirectory } = zipHelpers;
const DESKTOP_DIR = path.resolve(
	path.dirname( fileURLToPath( import.meta.url ) ),
	'..'
);

// Stands in for WordPress and the MCP Adapter. Answers with what it heard, and
// `save` opens the database like SQLite does, says so with a `saving` file, and
// adds its line once there's a `finish` file.
const WP_LOAD = `<?php
namespace WP\\MCP\\Core {
	class McpAdapter {
		public static function instance() {
			return new self();
		}
		public function get_server( $id ) {
			return $id;
		}
	}
}
namespace WP\\MCP\\Cli {
	class StdioServerBridge {
		private $server;
		public function __construct( $server ) {
			$this->server = $server;
		}
		public function serve() {
			$heard = array();
			while ( false !== ( $line = fgets( STDIN ) ) ) {
				$message = json_decode( $line, true );
				$heard[] = $message['method'];
				echo 'A plugin prints this.';
				if ( 'crash' === $message['method'] ) {
					exit( 255 );
				}
				if ( 'save' === $message['method'] ) {
					$database = fopen( __DIR__ . '/wp-content/database/.ht.sqlite', 'a' );
					$site     = dirname( __DIR__ );
					touch( $site . '/saving' );
					while ( is_dir( $site ) && ! file_exists( $site . '/finish' ) ) {
						usleep( 10000 );
						clearstatcache();
					}
					fwrite( $database, $message['id'] . "\\n" );
				}
				fwrite( STDOUT, json_encode( array(
					'id'     => $message['id'],
					'result' => array( 'heard' => $heard, 'server' => $this->server, 'process' => getmypid(), 'content' => $message['content'] ?? array() ),
				) ) . "\\n" );
			}
		}
	}
}
namespace {
	function rest_get_server() {}
}
`;

function makeWordPress( wordpressDir, database = '' ) {
	const databaseDir = path.join( wordpressDir, 'wp-content/database' );
	fs.mkdirSync( databaseDir, { recursive: true } );
	fs.writeFileSync( path.join( databaseDir, '.ht.sqlite' ), database );
	fs.writeFileSync( path.join( wordpressDir, 'index.php' ), '<?php' );
	fs.writeFileSync( path.join( wordpressDir, 'wp-load.php' ), WP_LOAD );
}

function makeSite( t ) {
	const siteRoot = fs.mkdtempSync( path.join( os.tmpdir(), 'cortext-mcp-' ) );
	t.after( () => fs.rmSync( siteRoot, { recursive: true, force: true } ) );
	makeWordPress( path.join( siteRoot, 'wordpress' ) );
	writeMarker( siteRoot, '1.0.0' );
	return siteRoot;
}

async function makeSnapshot( t ) {
	const source = fs.mkdtempSync( path.join( os.tmpdir(), 'cortext-mcp-' ) );
	t.after( () => fs.rmSync( source, { recursive: true, force: true } ) );
	makeWordPress( path.join( source, 'wordpress' ), 'sample\n' );
	const snapshotZip = path.join( source, 'snapshot.zip' );
	await zipDirectory(
		path.join( source, 'wordpress' ),
		snapshotZip,
		'wordpress'
	);
	return snapshotZip;
}

// Talks to the relay like an AI tool does: one line per message.
function connect( t, siteRoot ) {
	const relay = spawn( phpExecutable( DESKTOP_DIR ), [
		path.join( DESKTOP_DIR, 'runtime/mcp/relay.php' ),
		siteRoot,
	] );
	t.after( () => relay.kill() );
	let log = '';
	relay.stderr.on( 'data', ( chunk ) => {
		log += chunk;
	} );
	const answers = readline
		.createInterface( { input: relay.stdout } )
		[ Symbol.asyncIterator ]();
	return {
		log: () => log,
		send: ( message ) =>
			relay.stdin.write(
				( typeof message === 'string'
					? message
					: JSON.stringify( message ) ) + '\n'
			),
		answer: async () => JSON.parse( ( await answers.next() ).value ),
	};
}

function wait( milliseconds ) {
	return new Promise( ( resolve ) => setTimeout( resolve, milliseconds ) );
}

async function waitForFile( file ) {
	while ( ! fs.existsSync( file ) ) {
		await wait( 10 );
	}
}

function readDatabase( siteRoot ) {
	return fs.readFileSync(
		path.join( siteRoot, 'wordpress/wp-content/database/.ht.sqlite' ),
		'utf8'
	);
}

test( 'each message gets its own process, which hears who is asking first', async ( t ) => {
	const client = connect( t, makeSite( t ) );

	client.send( { id: 1, method: 'initialize' } );
	const first = await client.answer();
	assert.deepEqual( first.result.heard, [ 'initialize' ] );
	assert.equal( first.result.server, 'mcp-adapter-default-server' );

	client.send( { method: 'notifications/initialized' } );
	client.send( { id: 'two', method: 'tools/list' } );
	const second = await client.answer();
	assert.equal( second.id, 'two' );
	assert.deepEqual( second.result.heard, [ 'initialize', 'tools/list' ] );
	assert.notEqual( second.result.process, first.result.process );
	assert.match( client.log(), /A plugin prints this/ );
} );

test( 'links to files become their place on disk, and the rest lose the made-up address', async ( t ) => {
	const siteRoot = makeSite( t );
	const uploads = path.join( siteRoot, 'wordpress/wp-content/uploads' );
	fs.mkdirSync( uploads );
	fs.writeFileSync( path.join( uploads, 'día 1.png' ), '' );
	const file = fs.realpathSync
		.native( path.join( uploads, 'día 1.png' ) )
		.replaceAll( '\\', '/' );
	const client = connect( t, siteRoot );
	const answered = async ( text ) => {
		client.send( { id: 1, method: 'read', content: [ { text } ] } );
		return ( await client.answer() ).result.content[ 0 ].text;
	};
	const image = '/wp-content/uploads/d%C3%ADa%201.png';

	assert.deepEqual(
		JSON.parse(
			await answered(
				JSON.stringify( {
					cover: `http://127.0.0.1:1${ image }`,
					content: `![](http://127.0.0.1:43123${ image }) "http://127.0.0.1:8888/wp-content/uploads/other.png"`,
					link: 'http://127.0.0.1:1/?crtxt_document=plan',
					properties: {},
					rating: 4.5,
				} )
			)
		),
		{
			cover: file,
			content: `![](${ file }) "http://127.0.0.1:8888/wp-content/uploads/other.png"`,
			link: '/?crtxt_document=plan',
			properties: {},
			rating: 4.5,
		}
	);
	assert.equal(
		await answered( `See http://127.0.0.1:1${ image }` ),
		`See ${ file }`
	);

	// An address can't lead out of the folder for files.
	fs.writeFileSync( path.join( siteRoot, 'private.txt' ), '' );
	const outside = '/wp-content/uploads/..%2F..%2F..%2Fprivate.txt';
	assert.equal(
		await answered( `See http://127.0.0.1:1${ outside }` ),
		`See ${ outside }`
	);
} );

test( 'the command in Settings starts the connection', () => {
	assert.equal(
		mcpCommand( DESKTOP_DIR, path.join( '/tmp/My site', 'wordpress' ) ),
		`"${ phpExecutable( DESKTOP_DIR ) }" "${ path.join(
			DESKTOP_DIR,
			'runtime/mcp/relay.php'
		) }" "${ path.normalize( '/tmp/My site' ) }"`
	);
} );

test( 'a message that fails gets an error, and the next one still works', async ( t ) => {
	const client = connect( t, makeSite( t ) );
	client.send( { id: 1, method: 'initialize' } );
	await client.answer();

	client.send( { id: 2, method: 'crash' } );
	const failed = await client.answer();
	assert.equal( failed.id, 2 );
	assert.match( failed.error.message, /Couldn't get an answer/ );

	client.send( { id: 3, method: 'tools/list' } );
	assert.equal( ( await client.answer() ).id, 3 );
} );

test( 'without a complete site, messages get an error', async ( t ) => {
	const siteRoot = makeSite( t );
	const client = connect( t, siteRoot );
	fs.rmSync( path.join( siteRoot, 'wordpress/index.php' ) );

	client.send( { id: 1, method: 'initialize' } );
	assert.match(
		( await client.answer() ).error.message,
		/Couldn't get an answer/
	);
	assert.match( client.log(), /is not ready/ );
} );

test( 'a message too long for a site that is not ready still gets an answer', async ( t ) => {
	const siteRoot = makeSite( t );
	const client = connect( t, siteRoot );
	fs.rmSync( path.join( siteRoot, 'wordpress/index.php' ) );

	client.send( { id: 1, method: 'save', text: 'a'.repeat( 1000000 ) } );
	assert.equal( ( await client.answer() ).id, 1 );
} );

test( 'an update leaves the site as it was when it cannot be held', async ( t ) => {
	const siteRoot = makeSite( t );
	// Nothing can open a folder as a file, so PHP warns and gives up.
	fs.mkdirSync( path.join( siteRoot, '.cortext-mcp.lock' ) );

	assert.equal(
		await refreshSiteIfOutdated( {
			snapshotZip: await makeSnapshot( t ),
			siteRoot,
			version: '1.1.0',
			holdSite: () => holdSite( { appDir: DESKTOP_DIR, siteRoot } ),
		} ),
		false
	);
	assert.equal( readMarker( siteRoot ), '1.0.0' );
} );

test( 'an update keeps what an AI tool saves while it runs', async ( t ) => {
	const siteRoot = makeSite( t );
	const snapshotZip = await makeSnapshot( t );
	const client = connect( t, siteRoot );
	const otherClient = connect( t, siteRoot );

	client.send( { id: 'before', method: 'save' } );
	await waitForFile( path.join( siteRoot, 'saving' ) );
	const refreshed = refreshSiteIfOutdated( {
		snapshotZip,
		siteRoot,
		version: '1.1.0',
		holdSite: async () => {
			const release = await holdSite( {
				appDir: DESKTOP_DIR,
				siteRoot,
			} );
			// Sent with the site held, so it has to wait for the new files.
			otherClient.send( { id: 'during', method: 'save' } );
			await wait( 300 );
			return release;
		},
	} );
	// Enough for an update that didn't wait to finish first.
	await wait( 800 );
	fs.writeFileSync( path.join( siteRoot, 'finish' ), '' );

	assert.equal( await refreshed, true );
	assert.equal( ( await client.answer() ).id, 'before' );
	assert.equal( ( await otherClient.answer() ).id, 'during' );
	assert.equal( readDatabase( siteRoot ), 'before\nduring\n' );
} );

test( 'an update leaves the site as it was when a message takes too long', async ( t ) => {
	const siteRoot = makeSite( t );
	const snapshotZip = await makeSnapshot( t );
	const client = connect( t, siteRoot );

	client.send( { id: 'slow', method: 'save' } );
	await waitForFile( path.join( siteRoot, 'saving' ) );
	assert.equal(
		await refreshSiteIfOutdated( {
			snapshotZip,
			siteRoot,
			version: '1.1.0',
			holdSite: () =>
				holdSite( { appDir: DESKTOP_DIR, siteRoot, timeoutMs: 50 } ),
		} ),
		false
	);

	fs.writeFileSync( path.join( siteRoot, 'finish' ), '' );
	assert.equal( ( await client.answer() ).id, 'slow' );
	assert.equal( readDatabase( siteRoot ), 'slow\n' );
	assert.equal( readMarker( siteRoot ), '1.0.0' );
} );
