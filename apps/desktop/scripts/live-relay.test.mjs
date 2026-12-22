import assert from 'node:assert/strict';
import test from 'node:test';

import { Y } from '../lib/crdt-merge.js';
import { createLiveRelay } from '../lib/live-relay.js';

const toBase64 = ( bytes ) => Buffer.from( bytes ).toString( 'base64' );

// A collaboration room server with Gutenberg's polling protocol: one cursor
// for the whole site, and each client gets everyone's updates but its own.
function roomServer() {
	let cursor = 0;
	const rooms = new Map();
	return {
		handle( body ) {
			return {
				rooms: body.rooms.map( ( request ) => {
					const room = rooms.get( request.room ) ?? [];
					rooms.set( request.room, room );
					for ( const update of request.updates ) {
						cursor += 1;
						room.push( {
							...update,
							cursor,
							client: request.client_id,
						} );
					}
					return {
						room: request.room,
						end_cursor: cursor,
						should_compact: false,
						updates: room
							.filter(
								( update ) =>
									update.cursor > request.after &&
									( update.client !== request.client_id ||
										update.type === 'compaction' )
							)
							.map( ( { type, data } ) => ( { type, data } ) ),
					};
				} ),
			};
		},
	};
}

// An editor on one site. Like Gutenberg's, it puts the document's saved state
// in the room when it opens, then sends every edit.
function editor( server, room, state ) {
	let after = 0;
	const outbox = [];
	const doc = new Y.Doc();
	doc.on( 'updateV2', ( update, origin ) => {
		if ( origin !== 'room' ) {
			outbox.push( { type: 'update', data: toBase64( update ) } );
		}
	} );
	Y.applyUpdateV2( doc, state );
	return {
		doc,
		sync() {
			const response = server.handle( {
				rooms: [
					{
						room,
						client_id: doc.clientID,
						after,
						awareness: {},
						updates: outbox.splice( 0 ),
					},
				],
			} ).rooms[ 0 ];
			after = response.end_cursor;
			for ( const { type, data } of response.updates ) {
				if ( type === 'update' || type === 'compaction' ) {
					Y.applyUpdateV2(
						doc,
						Buffer.from( data, 'base64' ),
						'room'
					);
				}
			}
		},
	};
}

function sharedDocument() {
	const doc = new Y.Doc();
	const record = doc.getMap( 'document' );
	const blocks = new Y.Array();
	record.set( 'blocks', blocks );
	record.set( 'author', 1 );
	const paragraph = new Y.Map();
	paragraph.set( 'name', 'core/paragraph' );
	paragraph.set( 'content', new Y.Text( 'Hello' ) );
	blocks.push( [ paragraph ] );
	return Y.encodeStateAsUpdateV2( doc );
}

function copyOf( state ) {
	const doc = new Y.Doc();
	Y.applyUpdateV2( doc, state, 'room' );
	return doc;
}

const text = ( doc ) =>
	doc
		.getMap( 'document' )
		.get( 'blocks' )
		.get( 0 )
		.get( 'content' )
		.toString();

async function setUp( { isPortable, beforeRelay = () => {} } = {} ) {
	const state = sharedDocument();
	const servers = { local: roomServer(), remote: roomServer() };
	const editors = {
		local: editor( servers.local, 'postType/crtxt_document:10', state ),
		remote: editor( servers.remote, 'postType/crtxt_document:20', state ),
	};
	// Each editor puts the document's state in its room on load.
	for ( const side of Object.values( editors ) ) {
		side.doc.transact( () => {
			side.doc.getMap( 'state' ).set( 'savedAt', side.doc.clientID );
		} );
		side.sync();
	}
	beforeRelay( { state, servers } );
	const reasons = [];
	const relay = createLiveRelay( {
		local: { baseUrl: 'local' },
		remote: { baseUrl: 'remote' },
		localPostId: 10,
		remotePostId: 20,
		request: async ( baseUrl, path, options ) =>
			servers[ baseUrl ].handle( options.body ),
		isPortable,
		onStop: ( reason ) => reasons.push( reason ),
	} );
	for ( let round = 0; round < 5; round++ ) {
		await relay.pollOnce();
	}
	const exchange = async () => {
		editors.local.sync();
		editors.remote.sync();
		// What the relay forwards goes out with its next poll.
		await relay.pollOnce();
		await relay.pollOnce();
		editors.local.sync();
		editors.remote.sync();
	};
	return { editors, relay, reasons, exchange };
}

test( 'an edit on one site appears in the other site’s editor', async () => {
	const { editors, relay, reasons, exchange } = await setUp();
	assert.equal( relay.isLive(), true );

	editors.local.doc
		.getMap( 'document' )
		.get( 'blocks' )
		.get( 0 )
		.get( 'content' )
		.insert( 5, ' from the desktop' );
	await exchange();
	assert.equal( text( editors.remote.doc ), 'Hello from the desktop' );

	editors.remote.doc
		.getMap( 'document' )
		.get( 'blocks' )
		.get( 0 )
		.get( 'content' )
		.insert( 0, 'Oh. ' );
	await exchange();
	assert.equal( text( editors.local.doc ), 'Oh. Hello from the desktop' );
	assert.deepEqual( reasons, [] );
	relay.stop();
} );

test( 'a site-local field never crosses and ends live editing', async () => {
	const { editors, relay, reasons, exchange } = await setUp();

	editors.local.doc.getMap( 'document' ).set( 'author', 42 );
	await exchange();

	assert.equal( editors.remote.doc.getMap( 'document' ).get( 'author' ), 1 );
	assert.match( reasons[ 0 ], /author/ );
	relay.stop();
} );

test( 'an edit waits for the history it builds on, then crosses with it', async () => {
	const { editors, relay, reasons, exchange } = await setUp();
	const writer = copyOf( Y.encodeStateAsUpdateV2( editors.local.doc ) );
	const content = writer
		.getMap( 'document' )
		.get( 'blocks' )
		.get( 0 )
		.get( 'content' );
	const start = Y.encodeStateVector( writer );
	content.insert( 5, ' there' );
	const first = Y.encodeStateAsUpdateV2( writer, start );
	const middle = Y.encodeStateVector( writer );
	content.insert( 11, ' friend' );
	const second = Y.encodeStateAsUpdateV2( writer, middle );

	// The second insert reaches the room before the first one.
	Y.applyUpdateV2( editors.local.doc, second );
	await exchange();
	assert.equal( text( editors.remote.doc ), 'Hello' );

	Y.applyUpdateV2( editors.local.doc, first );
	await exchange();
	assert.equal( text( editors.remote.doc ), 'Hello there friend' );
	assert.deepEqual( reasons, [] );
	relay.stop();
} );

test( 'a block that points at something on one site ends live editing', async () => {
	const { editors, relay, reasons, exchange } = await setUp( {
		isPortable: ( blocks ) =>
			blocks.every( ( block ) => block.name !== 'core/image' ),
	} );

	const image = new Y.Map();
	image.set( 'name', 'core/image' );
	editors.local.doc.getMap( 'document' ).get( 'blocks' ).push( [ image ] );
	await exchange();

	assert.equal(
		editors.remote.doc.getMap( 'document' ).get( 'blocks' ).length,
		1
	);
	assert.match( reasons[ 0 ], /one site only/ );
	relay.stop();
} );

test( 'an edit the other site could apply only in part ends live editing', async () => {
	const { editors, relay, reasons, exchange } = await setUp( {
		// The local room holds an edit built on history no one sent it, as
		// when two sites' editing histories for a document drifted apart.
		beforeRelay: ( { state, servers } ) => {
			const writer = copyOf( state );
			const content = writer
				.getMap( 'document' )
				.get( 'blocks' )
				.get( 0 )
				.get( 'content' );
			content.insert( 5, ' there' );
			const missing = Y.encodeStateVector( writer );
			content.insert( 11, ' friend' );
			servers.local.handle( {
				rooms: [
					{
						room: 'postType/crtxt_document:10',
						client_id: writer.clientID,
						after: 0,
						awareness: {},
						updates: [
							{
								type: 'update',
								data: toBase64(
									Y.encodeStateAsUpdateV2( writer, missing )
								),
							},
						],
					},
				],
			} );
		},
	} );
	await exchange();

	assert.equal( relay.isLive(), false );
	assert.equal( text( editors.remote.doc ), 'Hello' );
	assert.match( reasons[ 0 ], /histories/ );
} );
