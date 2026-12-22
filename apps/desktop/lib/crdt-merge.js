const Y = require( 'yjs' );

// Headless merge of Gutenberg CRDT content documents. Gutenberg stores a post's
// CRDT doc in the `_crdt_document` post meta as JSON:
//   { "document": base64( Y.encodeStateAsUpdateV2( doc ) ), "updateId": <debug> }
// (see packages/sync/src/utils.ts). We decode, merge at the raw V2-update level,
// and re-wrap. No browser, no @wordpress/sync needed: merging bytes avoids the
// dual-Yjs-instance problem (yjs/yjs#438), which only affects live objects.
//
// IMPORTANT: the merge is a true CRDT merge. Two docs that descend from the same
// integrated `blocks` array merge cleanly; independently initialized arrays
// compete for the same map key and can silently drop one side. Callers must
// verify the shared container before merging.

function decodeBlob( blob ) {
	const { document } = JSON.parse( blob );
	if ( typeof document !== 'string' ) {
		throw new Error( 'CRDT blob is missing its document field.' );
	}
	return new Uint8Array( Buffer.from( document, 'base64' ) );
}

function encodeUpdate( update ) {
	return JSON.stringify( {
		document: Buffer.from( update ).toString( 'base64' ),
		updateId: 0,
	} );
}

// Merges CRDT blobs (the JSON-wrapped `_crdt_document` strings) into one blob.
// Falsy entries are ignored; returns null when nothing mergeable is given, and
// the single blob unchanged when only one is present.
function mergeCrdtBlobs( blobs ) {
	const updates = ( Array.isArray( blobs ) ? blobs : [ blobs ] )
		.filter( Boolean )
		.map( decodeBlob );

	if ( updates.length === 0 ) {
		return null;
	}
	if ( updates.length === 1 ) {
		return encodeUpdate( updates[ 0 ] );
	}

	const doc = new Y.Doc();
	for ( const update of updates ) {
		Y.applyUpdateV2( doc, update );
	}
	return encodeUpdate( Y.encodeStateAsUpdateV2( doc ) );
}

// Decodes a blob into a live Y.Doc (mainly for inspection/tests).
function docFromBlob( blob ) {
	const doc = new Y.Doc();
	Y.applyUpdateV2( doc, decodeBlob( blob ) );
	return doc;
}

// Materialized post content must stay in the same CRDT state that is persisted
// and published to live editors. Mutating the existing Y.Text makes the new
// value causally follow every update already present in the merged document.
function blobWithContent( blob, content ) {
	const doc = docFromBlob( blob );
	const record = doc.getMap( 'document' );
	const current = record.get( 'content' );
	if ( current instanceof Y.Text && current.toString() === content ) {
		return blob;
	}

	doc.transact( () => {
		if ( current instanceof Y.Text ) {
			current.delete( 0, current.length );
			if ( content ) {
				current.insert( 0, content );
			}
			return;
		}

		record.set( 'content', new Y.Text( content ) );
	} );

	return encodeUpdate( Y.encodeStateAsUpdateV2( doc ) );
}

// Copies a value out of one Y.Doc as a fresh value for another.
function cloneYValue( value ) {
	if ( value instanceof Y.Text ) {
		return new Y.Text( value.toString() );
	}
	if ( value instanceof Y.Map ) {
		const map = new Y.Map();
		for ( const [ key, entry ] of value.entries() ) {
			map.set( key, cloneYValue( entry ) );
		}
		return map;
	}
	if ( value instanceof Y.Array ) {
		const array = new Y.Array();
		array.insert( 0, value.toArray().map( cloneYValue ) );
		return array;
	}
	return value;
}

function plainValue( value ) {
	return value instanceof Y.AbstractType ? value.toJSON() : value;
}

// Keeps the blocks and content of `blob` and takes every other record field
// (author, dates, terms, meta, title) from `siteBlob`. Those fields hold
// site-local IDs. Live editors apply whatever a published state carries, so
// each site must receive its own values next to the merged blocks.
function blobWithRecordFrom( blob, siteBlob ) {
	const doc = docFromBlob( blob );
	const record = doc.getMap( 'document' );
	const siteRecord = docFromBlob( siteBlob ).getMap( 'document' );
	const keys = new Set( [ ...record.keys(), ...siteRecord.keys() ] );
	keys.delete( 'blocks' );
	keys.delete( 'content' );

	let changed = false;
	doc.transact( () => {
		for ( const key of keys ) {
			const siteValue = siteRecord.get( key );
			if (
				JSON.stringify( plainValue( record.get( key ) ) ) ===
				JSON.stringify( plainValue( siteValue ) )
			) {
				continue;
			}
			changed = true;
			if ( siteValue === undefined ) {
				record.delete( key );
			} else {
				record.set( key, cloneYValue( siteValue ) );
			}
		}
	} );

	return changed ? encodeUpdate( Y.encodeStateAsUpdateV2( doc ) ) : blob;
}

// Re-export our single Yjs instance so callers never import a second copy
// (yjs/yjs#438: two instances break constructor checks).
module.exports = {
	Y,
	mergeCrdtBlobs,
	docFromBlob,
	blobWithContent,
	blobWithRecordFrom,
	decodeBlob,
	encodeUpdate,
};
