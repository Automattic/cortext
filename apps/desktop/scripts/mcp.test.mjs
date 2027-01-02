import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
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
// the tool `save` opens the database like SQLite does, says so with a `saving` file, and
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
				$tool    = $message['params']['name'] ?? '';
				$heard[] = $message['method'];
				echo 'A plugin prints this.';
				if ( 'crash' === $tool ) {
					exit( 255 );
				}
				if ( 'save' === $tool ) {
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
					'result' => array( 'heard' => $heard, 'server' => $this->server, 'process' => getmypid(), 'roots' => CORTEXT_DESKTOP_MCP_ROOTS, 'content' => $message['params']['arguments']['content'] ?? array() ),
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
	turn( siteRoot, true );
	return siteRoot;
}

// Turns AI access on or off, like the switch in Settings does.
function turn( siteRoot, on ) {
	fs.mkdirSync( path.join( siteRoot, '.ai-tools' ), { recursive: true } );
	const file = path.join( siteRoot, STATE_FILE );
	if ( ! fs.existsSync( file ) ) {
		fs.writeFileSync( file, '{}' );
	}
	changeState( siteRoot, ( state ) => {
		state.on = on;
	} );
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
// `through` starts it from another program.
function connect( t, siteRoot, through = null ) {
	const command = [
		phpExecutable( DESKTOP_DIR ),
		path.join( DESKTOP_DIR, 'runtime/mcp/relay.php' ),
		siteRoot,
	];
	const relay = through
		? spawn( through.command, [ ...through.args, ...command ], {
				cwd: through.cwd,
		  } )
		: spawn( command[ 0 ], command.slice( 1 ) );
	t.after( () => relay.kill() );
	let log = '';
	relay.stderr.on( 'data', ( chunk ) => {
		log += chunk;
	} );
	const answers = readline
		.createInterface( { input: relay.stdout } )
		[ Symbol.asyncIterator ]();
	const send = ( message ) =>
		relay.stdin.write(
			( typeof message === 'string'
				? message
				: JSON.stringify( message ) ) + '\n'
		);
	const answer = async () => JSON.parse( ( await answers.next() ).value );
	return {
		log: () => log,
		end: async ( signal ) => {
			const exited = new Promise( ( resolve ) =>
				relay.once( 'exit', resolve )
			);
			if ( signal ) {
				relay.kill( signal );
			} else {
				relay.stdin.end();
			}
			await exited;
		},
		send,
		answer,
		ask: ( message ) => {
			send( message );
			return answer();
		},
	};
}

const hello = ( name ) => ( {
	id: 1,
	method: 'initialize',
	params: { clientInfo: { name } },
} );
const call = ( id, name = 'cortext-document-get', args = { id: 7 } ) => ( {
	id,
	method: 'tools/call',
	params: { name, arguments: args },
} );

const STATE_FILE = '.ai-tools/state.json';

function readState( siteRoot ) {
	return JSON.parse(
		fs.readFileSync( path.join( siteRoot, STATE_FILE ), 'utf8' )
	);
}

// Answers for the person, like the app does.
function changeState( siteRoot, change ) {
	const state = readState( siteRoot );
	change( state );
	// In one step, so the relay never reads half a file.
	const file = path.join( siteRoot, STATE_FILE );
	fs.writeFileSync( `${ file }.test`, JSON.stringify( state ) );
	fs.renameSync( `${ file }.test`, file );
}

function allowAll( siteRoot, access = {} ) {
	changeState( siteRoot, ( { connections } ) =>
		Object.values( connections ).forEach( ( connection ) =>
			Object.assign( connection, { state: 'allowed', ...access } )
		)
	);
}

// Connects a tool that the person lets in.
async function connectAllowed( t, siteRoot, name = 'claude-code' ) {
	const tool = connect( t, siteRoot );
	await tool.ask( hello( name ) );
	allowAll( siteRoot );
	return tool;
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
	const client = await connectAllowed( t, siteRoot );
	const answered = async ( text ) => {
		client.send( call( 1, 'read', { content: [ { text } ] } ) );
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
	const client = await connectAllowed( t, makeSite( t ) );

	client.send( call( 2, 'crash' ) );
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
	const client = await connectAllowed( t, siteRoot );
	fs.rmSync( path.join( siteRoot, 'wordpress/index.php' ) );

	client.send( call( 1, 'save', { text: 'a'.repeat( 1000000 ) } ) );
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
	const client = await connectAllowed( t, siteRoot );
	const otherClient = await connectAllowed( t, siteRoot, 'codex' );

	client.send( call( 'before', 'save' ) );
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
			otherClient.send( call( 'during', 'save' ) );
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
	const client = await connectAllowed( t, siteRoot );

	client.send( call( 'slow', 'save' ) );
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

test( 'a tool reads once the person allows it, and stops when they say so', async ( t ) => {
	const siteRoot = makeSite( t );
	const tool = connect( t, siteRoot );
	await tool.ask( hello( 'claude-code' ) );

	const [ [ id, connection ] ] = Object.entries(
		readState( siteRoot ).connections
	);
	assert.equal( connection.state, 'waiting' );

	const waiting = tool.ask( call( 2 ) );
	changeState( siteRoot, ( state ) => {
		state.connections[ id ].state = 'allowed';
	} );
	assert.deepEqual( ( await waiting ).result.heard, [
		'initialize',
		'tools/call',
	] );
	const [ entry ] = fs
		.readFileSync(
			path.join( siteRoot, '.ai-tools/activity.jsonl' ),
			'utf8'
		)
		.trim()
		.split( '\n' )
		.map( ( line ) => JSON.parse( line ) );
	assert.equal( entry.opened, 7 );

	changeState( siteRoot, ( state ) => {
		Object.values( state.sessions )[ 0 ].stopped = true;
	} );
	const stopped = await tool.ask( call( 3 ) );
	assert.equal( stopped.result.isError, true );
	assert.match( stopped.result.content[ 0 ].text, /stopped this session/ );
} );

test( 'a tool that gives its name with each message has to ask too', async ( t ) => {
	const siteRoot = makeSite( t );
	const tool = connect( t, siteRoot );
	await tool.ask( {
		id: 1,
		method: 'tools/list',
		params: {
			_meta: {
				'io.modelcontextprotocol/clientInfo': { name: 'codex' },
			},
		},
	} );
	const [ connection ] = Object.values( readState( siteRoot ).connections );
	assert.equal( connection.client, 'codex' );
	assert.equal( connection.state, 'waiting' );
} );

test( 'while it is off, an app that was let in is refused without opening the site', async ( t ) => {
	const siteRoot = makeSite( t );
	const tool = await connectAllowed( t, siteRoot );
	// What the app left here before there was a switch.
	changeState( siteRoot, ( state ) => {
		delete state.on;
	} );
	const refuses = async ( id ) => {
		const { result } = await tool.ask( call( id, 'save' ) );
		assert.equal( result.isError, true );
		assert.match( result.content[ 0 ].text, /turned off in Cortext/ );
	};
	await refuses( 2 );
	turn( siteRoot, false );
	await refuses( 3 );
	assert.equal( fs.existsSync( path.join( siteRoot, 'saving' ) ), false );
	assert.equal(
		fs.existsSync( path.join( siteRoot, '.ai-tools/activity.jsonl' ) ),
		false
	);

	turn( siteRoot, true );
	assert.deepEqual( ( await tool.ask( call( 4 ) ) ).result.heard, [
		'initialize',
		'tools/call',
	] );
} );

test( 'while it is off, a new app is refused at once instead of waiting for an answer', async ( t ) => {
	const siteRoot = makeSite( t );
	turn( siteRoot, false );
	const tool = connect( t, siteRoot );
	await tool.ask( hello( 'claude-code' ) );
	const { result } = await tool.ask( call( 2 ) );
	assert.match( result.content[ 0 ].text, /turned off in Cortext/ );
} );

test( 'another program using an allowed name has to ask again', async ( t ) => {
	const siteRoot = makeSite( t );
	fs.writeFileSync(
		path.join( siteRoot, STATE_FILE ),
		JSON.stringify( {
			connections: {
				abc: {
					client: 'claude-code',
					state: 'allowed',
					known: true,
					roots: null,
				},
			},
			sessions: {},
		} )
	);
	await connect( t, siteRoot ).ask( hello( 'claude-code' ) );
	const states = Object.values( readState( siteRoot ).connections ).map(
		( { state } ) => state
	);
	assert.deepEqual( states, [ 'allowed', 'waiting' ] );
} );

test( 'before the person answers, nothing but the introduction goes through', async ( t ) => {
	const siteRoot = makeSite( t );
	const tool = connect( t, siteRoot );
	await tool.ask( hello( 'claude-code' ) );

	for ( const message of [
		{ id: 2, method: 'resources/read', params: { uri: 'x' } },
		{ id: 3, method: 'prompts/get', params: { name: 'x' } },
		[ call( 4 ) ],
	] ) {
		const answer = await tool.ask( message );
		assert.equal( answer.error.code, -32601 );
		assert.equal( answer.result, undefined );
	}
} );

test( 'an open message can not reach any document', async ( t ) => {
	const tool = connect( t, makeSite( t ) );
	assert.deepEqual(
		( await tool.ask( hello( 'claude-code' ) ) ).result.roots,
		[]
	);
} );

test( 'a tool reads everything, only what was chosen, or nothing', async ( t ) => {
	const siteRoot = makeSite( t );
	const tool = await connectAllowed( t, siteRoot );
	assert.equal( ( await tool.ask( call( 2 ) ) ).result.roots, null );

	allowAll( siteRoot, { roots: [ 7, 9 ] } );
	assert.deepEqual( ( await tool.ask( call( 3 ) ) ).result.roots, [ 7, 9 ] );

	allowAll( siteRoot, { roots: [] } );
	assert.deepEqual( ( await tool.ask( call( 4 ) ) ).result.roots, [] );

	changeState( siteRoot, ( state ) => {
		state.connections = {};
	} );
	assert.equal( ( await tool.ask( call( 5 ) ) ).result.isError, true );
} );

test( 'an answer being prepared does not leave once the person changes their mind', async ( t ) => {
	const siteRoot = makeSite( t );
	const answerAfter = async ( change ) => {
		[ 'saving', 'finish' ].forEach( ( file ) =>
			fs.rmSync( path.join( siteRoot, file ), { force: true } )
		);
		const tool = await connectAllowed( t, siteRoot );
		const reading = tool.ask( call( 2, 'save' ) );
		await waitForFile( path.join( siteRoot, 'saving' ) );
		changeState( siteRoot, change );
		fs.writeFileSync( path.join( siteRoot, 'finish' ), '' );
		return ( await reading ).result;
	};
	const everyConnection = ( change ) => ( state ) =>
		Object.values( state.connections ).forEach( ( connection ) =>
			Object.assign( connection, change )
		);

	const stopped = await answerAfter( ( { sessions } ) => {
		Object.values( sessions ).forEach( ( session ) => {
			session.stopped = true;
		} );
	} );
	assert.match( stopped.content[ 0 ].text, /stopped this session/ );
	const off = await answerAfter( ( state ) => {
		state.on = false;
	} );
	assert.match( off.content[ 0 ].text, /turned off in Cortext/ );
	assert.equal(
		fs.existsSync( path.join( siteRoot, '.ai-tools/activity.jsonl' ) ),
		false
	);
	turn( siteRoot, true );
	const paused = await answerAfter( everyConnection( { state: 'paused' } ) );
	assert.match( paused.content[ 0 ].text, /paused this connection/ );
	// Prepared again, with what it can read now.
	const limited = await answerAfter( everyConnection( { roots: [ 9 ] } ) );
	assert.deepEqual( limited.roots, [ 9 ] );
	const times = () => readDatabase( siteRoot ).split( '\n' ).length;
	const before = times();
	await answerAfter( ( state ) => {
		state.hides = 1;
	} );
	assert.equal( times() - before, 2 );
} );

test( 'the processes that answer the app take turns to save', async ( t ) => {
	const siteRoot = makeSite( t );
	const tool = await connectAllowed( t, siteRoot );
	const app = `require $argv[1];
$ledger = new Cortext_AI_Ledger( $argv[2] );
for ( $i = 0; $i < 200; $i++ ) {
	$ledger->note_hidden();
	$ledger->record( array( 'session' => $argv[3], 'opened' => $i ) );
	if ( 1 !== count( $ledger->read()['connections'] ) || count( $ledger->activity() ) <= $i ) {
		exit( 1 );
	}
}`;
	const answers = Array.from( { length: 5 }, ( _, id ) =>
		tool.ask( call( id ) )
	);
	const codes = await Promise.all(
		[ 'a', 'b', 'c' ].map(
			( name ) =>
				new Promise( ( resolve ) =>
					spawn( phpExecutable( DESKTOP_DIR ), [
						'-r',
						app,
						path.join( DESKTOP_DIR, 'runtime/mcp/ledger.php' ),
						siteRoot,
						name,
					] ).once( 'exit', resolve )
				)
		)
	);
	assert.deepEqual( codes, [ 0, 0, 0 ] );
	await Promise.all( answers );

	assert.equal( readState( siteRoot ).hides, 600 );
	const entries = fs
		.readFileSync(
			path.join( siteRoot, '.ai-tools/activity.jsonl' ),
			'utf8'
		)
		.trim()
		.split( '\n' )
		.map( ( line ) => JSON.parse( line ).session );
	assert.equal( entries.length, 605 );
} );

// Which sessions the app shows as running.
function runningSessions( siteRoot ) {
	return JSON.parse(
		execFileSync( phpExecutable( DESKTOP_DIR ), [
			'-r',
			'require $argv[1]; $ledger = new Cortext_AI_Ledger( $argv[2] ); $running = array(); foreach ( $ledger->read()["sessions"] as $id => $session ) { $running[] = $ledger->is_running( $session, $id ); } echo json_encode( $running );',
			path.join( DESKTOP_DIR, 'runtime/mcp/ledger.php' ),
			siteRoot,
		] )
	);
}

test( 'several tools at once keep their own sessions and activity', async ( t ) => {
	const siteRoot = makeSite( t );
	const tools = Array.from( { length: 5 }, () => connect( t, siteRoot ) );
	await Promise.all(
		tools.map( ( tool, index ) => tool.ask( hello( `tool-${ index }` ) ) )
	);
	const { connections, sessions } = readState( siteRoot );
	assert.equal( Object.keys( connections ).length, 5 );
	assert.equal( Object.keys( sessions ).length, 5 );
	assert.deepEqual( runningSessions( siteRoot ), Array( 5 ).fill( true ) );

	allowAll( siteRoot );
	await Promise.all(
		tools.flatMap( ( tool ) =>
			[ 2, 3, 4 ].map( ( id ) => tool.ask( call( id ) ) )
		)
	);
	const entries = fs
		.readFileSync(
			path.join( siteRoot, '.ai-tools/activity.jsonl' ),
			'utf8'
		)
		.trim()
		.split( '\n' )
		.map( ( line ) => JSON.parse( line ).session );
	assert.equal( entries.length, 15 );
	assert.equal( new Set( entries ).size, 5 );
} );

test( 'a session ends with its process, however that ends', async ( t ) => {
	const siteRoot = makeSite( t );
	const relays = [ connect( t, siteRoot ), connect( t, siteRoot ) ];
	await relays[ 0 ].ask( hello( 'one' ) );
	await relays[ 1 ].ask( hello( 'two' ) );
	assert.deepEqual( runningSessions( siteRoot ), [ true, true ] );

	await relays[ 0 ].end( 'SIGKILL' );
	assert.deepEqual( runningSessions( siteRoot ), [ false, true ] );
	await relays[ 1 ].end();
	assert.deepEqual( runningSessions( siteRoot ), [ false, false ] );
} );

test( 'activity older than a month leaves the computer', async ( t ) => {
	const siteRoot = makeSite( t );
	const now = Math.floor( Date.now() / 1000 );
	const old = now - 31 * 86400;
	const file = path.join( siteRoot, '.ai-tools/activity.jsonl' );
	fs.writeFileSync(
		file,
		[ old, now ]
			.map( ( at ) => JSON.stringify( { session: 'x', opened: 7, at } ) )
			.join( '\n' ) + '\n'
	);
	const connection = { client: 'claude-code', known: true, roots: null };
	fs.writeFileSync(
		path.join( siteRoot, STATE_FILE ),
		JSON.stringify( {
			connections: {
				kept: { ...connection, state: 'allowed' },
				unanswered: { ...connection, state: 'waiting' },
			},
			sessions: {
				past: { connection: 'unanswered', folder: '/', since: old },
				recent: { connection: 'kept', folder: '/', since: now },
			},
		} )
	);

	await connect( t, siteRoot ).ask( hello( 'codex' ) );

	assert.equal(
		fs.readFileSync( file, 'utf8' ).trim().split( '\n' ).length,
		1
	);
	const { connections, sessions } = readState( siteRoot );
	assert.ok( connections.kept && sessions.recent );
	assert.ok( ! connections.unanswered && ! sessions.past );
} );

test(
	'a script is only recognized by the file it is',
	{ skip: process.platform === 'win32' },
	async ( t ) => {
		const siteRoot = makeSite( t );
		const source =
			"require( 'node:child_process' ).spawn( process.argv.at( -3 ), process.argv.slice( -2 ), { stdio: 'inherit' } );";
		const folders = [ 'one', 'two' ].map( ( name ) => {
			const folder = path.join( siteRoot, name );
			fs.mkdirSync( folder );
			fs.writeFileSync( path.join( folder, 'tool.cjs' ), source );
			return folder;
		} );
		const introduce = async ( cwd, ...script ) => {
			const tool = connect( t, siteRoot, {
				command: process.execPath,
				args: script,
				cwd,
			} );
			await tool.ask( hello( 'tool' ) );
			await tool.end();
			return Object.keys( readState( siteRoot ).connections ).length;
		};

		assert.equal( await introduce( folders[ 0 ], 'tool.cjs' ), 1 );
		assert.equal(
			await introduce( siteRoot, path.join( folders[ 0 ], 'tool.cjs' ) ),
			1
		);
		assert.equal( await introduce( folders[ 1 ], 'tool.cjs' ), 2 );
		// Code without a file could be anyone's, so it's new each time.
		assert.equal( await introduce( folders[ 0 ], '-e', source ), 3 );
		assert.equal( await introduce( folders[ 0 ], '-e', source ), 4 );
		assert.deepEqual(
			Object.values( readState( siteRoot ).connections ).map(
				( { known } ) => known
			),
			[ true, true, false, false ]
		);
	}
);
