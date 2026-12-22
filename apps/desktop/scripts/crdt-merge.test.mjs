import assert from 'node:assert/strict';
import test from 'node:test';

import {
	Y,
	mergeCrdtBlobs,
	docFromBlob,
	blobWithContent,
} from '../lib/crdt-merge.js';

// Serializes a Y.Doc the way Gutenberg's `_crdt_document` meta does.
function serialize( doc ) {
	return JSON.stringify( {
		document: Buffer.from( Y.encodeStateAsUpdateV2( doc ) ).toString(
			'base64'
		),
		updateId: 0,
	} );
}

// Mirrors Gutenberg's shape: a root `document` Y.Map with a `blocks` Y.Array.
function pushBlock( doc, name ) {
	const blocks = doc.getMap( 'document' ).get( 'blocks' );
	const block = new Y.Map();
	block.set( 'name', name );
	blocks.push( [ block ] );
}

function newBaseDoc() {
	const doc = new Y.Doc();
	const record = doc.getMap( 'document' );
	record.set( 'blocks', new Y.Array() );
	return doc;
}

function blockNames( blob ) {
	return docFromBlob( blob )
		.getMap( 'document' )
		.get( 'blocks' )
		.toJSON()
		.map( ( block ) => block.name );
}

test( 'merges two edits that descend from a shared base without duplication', () => {
	const base = newBaseDoc();
	pushBlock( base, 'intro' );
	const baseUpdate = Y.encodeStateAsUpdateV2( base );

	// Two peers branch from the same base and each append a block.
	const peerA = new Y.Doc();
	Y.applyUpdateV2( peerA, baseUpdate );
	pushBlock( peerA, 'from-a' );

	const peerB = new Y.Doc();
	Y.applyUpdateV2( peerB, baseUpdate );
	pushBlock( peerB, 'from-b' );

	const merged = mergeCrdtBlobs( [ serialize( peerA ), serialize( peerB ) ] );
	const names = blockNames( merged );

	assert.equal( names.length, 3 );
	assert.ok( names.includes( 'intro' ) );
	assert.ok( names.includes( 'from-a' ) );
	assert.ok( names.includes( 'from-b' ) );
	// The shared base block is not duplicated.
	assert.equal( names.filter( ( n ) => n === 'intro' ).length, 1 );
} );

test( 'merge is order-independent', () => {
	const base = newBaseDoc();
	const baseUpdate = Y.encodeStateAsUpdateV2( base );

	const peerA = new Y.Doc();
	Y.applyUpdateV2( peerA, baseUpdate );
	pushBlock( peerA, 'a' );
	const peerB = new Y.Doc();
	Y.applyUpdateV2( peerB, baseUpdate );
	pushBlock( peerB, 'b' );

	const ab = blockNames(
		mergeCrdtBlobs( [ serialize( peerA ), serialize( peerB ) ] )
	).sort();
	const ba = blockNames(
		mergeCrdtBlobs( [ serialize( peerB ), serialize( peerA ) ] )
	).sort();
	assert.deepEqual( ab, ba );
} );

test( 'independently initialized docs lose one side without shared ancestry', () => {
	// Each doc was created from scratch, so each sets its own `blocks` Y.Array
	// under the root `document` map. With no shared CRDT ancestry the two arrays
	// collide on the same map key and the merge keeps only one (last-writer
	// wins), silently dropping the other side's blocks. The sync runner therefore
	// falls back to a conflict copy unless both instances already share ancestry.
	const a = newBaseDoc();
	pushBlock( a, 'from-a' );
	const b = newBaseDoc();
	pushBlock( b, 'from-b' );

	const names = blockNames(
		mergeCrdtBlobs( [ serialize( a ), serialize( b ) ] )
	);
	assert.equal( names.length, 1 );
	assert.ok( names[ 0 ] === 'from-a' || names[ 0 ] === 'from-b' );
} );

test( 'a single blob passes through and empty input is null', () => {
	const doc = newBaseDoc();
	pushBlock( doc, 'only' );
	const blob = serialize( doc );

	assert.deepEqual( blockNames( mergeCrdtBlobs( [ blob ] ) ), [ 'only' ] );
	assert.equal( mergeCrdtBlobs( [] ), null );
	assert.equal( mergeCrdtBlobs( [ null, undefined ] ), null );
} );

test( 'keeping the same content returns the original blob without growth', () => {
	const doc = newBaseDoc();
	doc.getMap( 'document' ).set( 'content', new Y.Text( 'same content' ) );
	const serialized = JSON.parse( serialize( doc ) );
	const blob = JSON.stringify( { ...serialized, updateId: 42 } );

	let unchanged = blob;
	for ( let attempt = 0; attempt < 10; attempt += 1 ) {
		unchanged = blobWithContent( unchanged, 'same content' );
	}

	assert.equal( unchanged, blob );
	assert.equal( unchanged.length, blob.length );
} );
