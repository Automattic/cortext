import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

import { Y, blobWithRecordFrom, docFromBlob } from '../lib/crdt-merge.js';
import {
	runManualSync,
	readChangeMarkers,
	acknowledgeRevisions,
	planCrdtMerges,
	planCrdtSeeds,
	mergeableCrdtUuids,
	contentOnlyCrdtUuids,
	manifestSupportsCrdt,
	manifestSupportsRevisionAck,
	payloadWithoutCrdt,
	revisionAcknowledgements,
} from '../lib/sync-runner.js';

function serializeDoc( doc ) {
	return JSON.stringify( {
		document: Buffer.from( Y.encodeStateAsUpdateV2( doc ) ).toString(
			'base64'
		),
		updateId: 0,
	} );
}

function baseDocWithBlock() {
	const doc = new Y.Doc();
	const record = doc.getMap( 'document' );
	record.set( 'author', 1 );
	record.set( 'blocks', new Y.Array() );
	record.set( 'content', new Y.Text() );
	record.set( 'comment_status', 'closed' );
	record.set( 'date', null );
	record.set( 'excerpt', new Y.Text() );
	record.set( 'featured_media', 0 );
	record.set( 'format', 'standard' );
	record.set( 'meta', new Y.Map() );
	record.set( 'ping_status', 'closed' );
	record.set( 'slug', 'shared-document' );
	record.set( 'status', 'private' );
	record.set( 'sticky', false );
	record.set( 'template', '' );
	record.set( 'title', new Y.Text( 'Shared document' ) );
	const state = doc.getMap( 'state' );
	state.set( 'version', 1 );
	state.set( 'savedAt', 0 );
	state.set( 'savedBy', doc.clientID );
	return doc;
}

function yBlock( name, innerBlocks = [], attributes = {} ) {
	const block = new Y.Map();
	block.set( 'name', name );
	block.set( 'clientId', `test-${ name }` );
	const blockAttributes = new Y.Map();
	for ( const [ key, value ] of Object.entries( attributes ) ) {
		blockAttributes.set( key, value );
	}
	block.set( 'attributes', blockAttributes );
	const inner = new Y.Array();
	if ( innerBlocks.length > 0 ) {
		inner.push( innerBlocks );
	}
	block.set( 'innerBlocks', inner );
	return block;
}

function pushBlock( doc, name, innerBlocks = [], attributes = {} ) {
	doc.getMap( 'document' )
		.get( 'blocks' )
		.push( [ yBlock( name, innerBlocks, attributes ) ] );
}

function branchWithBlock( baseUpdate, name, options = {} ) {
	const doc = new Y.Doc();
	Y.applyUpdateV2( doc, baseUpdate );
	pushBlock( doc, name, options.innerBlocks, options.attributes );
	if ( options.content !== undefined ) {
		const content = doc.getMap( 'document' ).get( 'content' );
		content.delete( 0, content.length );
		content.insert( 0, options.content );
	}
	return doc;
}

function planForDocs( remote, local, siteOrigins = [] ) {
	return planCrdtMerges( {
		remotePayload: {
			entities: {
				documents: [ { uuid: 'u1', crdt: serializeDoc( remote ) } ],
			},
		},
		localPayload: {
			entities: {
				documents: [ { uuid: 'u1', crdt: serializeDoc( local ) } ],
			},
		},
		candidateUuids: [ 'u1' ],
		siteOrigins,
	} );
}

function mergedBlockNames( blob ) {
	return docFromBlob( blob )
		.getMap( 'document' )
		.get( 'blocks' )
		.toJSON()
		.map( ( block ) => block.name );
}

function serializeBlockNames( blocks ) {
	return `<!-- ${ blocks
		.map( ( block ) => block.name )
		.sort()
		.join( ',' ) } -->`;
}

function jsonResponse( body ) {
	return {
		ok: true,
		status: 200,
		statusText: 'OK',
		text: async () => JSON.stringify( body ),
	};
}

function sha256( value ) {
	return createHash( 'sha256' ).update( value ).digest( 'hex' );
}

// Returns a fetch stub that records calls and answers each snapshot endpoint
// with a predictable id, plus the recorded calls for assertions.
function stubFetch() {
	const calls = [];
	let captureCount = 0;

	const fetchStub = async ( url, options = {} ) => {
		calls.push( { url, options } );

		if ( url.endsWith( '/sync/snapshots/capture' ) ) {
			captureCount += 1;
			return jsonResponse( { snapshot_id: `cap-${ captureCount }` } );
		}
		if ( url.endsWith( '/sync/manifest' ) ) {
			return jsonResponse( {
				capabilities: [ 'snapshots', 'revision-ack' ],
			} );
		}
		if ( url.endsWith( '/sync/snapshots' ) ) {
			return jsonResponse( { snapshot_id: 'stored', counts: {} } );
		}
		if ( url.endsWith( '/apply' ) ) {
			return jsonResponse( { result: { applied: 1 } } );
		}
		// Download: /sync/snapshots/<id>
		return jsonResponse( { payload: { schema_version: 2 } } );
	};

	return { fetchStub, calls };
}

test( 'runManualSync exchanges snapshots in both directions', async () => {
	const { fetchStub, calls } = stubFetch();
	const original = globalThis.fetch;
	globalThis.fetch = fetchStub;

	try {
		await runManualSync( {
			localUrl: 'http://127.0.0.1:9402',
			remoteUrl: 'https://cloud.example/',
			remoteCredentials: {
				username: 'editor',
				applicationPassword: 'secret pass',
			},
		} );
	} finally {
		globalThis.fetch = original;
	}

	const paths = calls.map( ( call ) => call.url );

	// Both peers are checked before exchange, then the pull begins.
	assert.match( paths[ 0 ], /127\.0\.0\.1.*\/sync\/manifest$/ );
	assert.match( paths[ 1 ], /cloud\.example.*\/sync\/manifest$/ );

	// Both peers are captured and downloaded before either one is mutated.
	assert.equal(
		paths[ 2 ],
		'https://cloud.example/wp-json/cortext/v1/sync/snapshots/capture'
	);
	assert.equal(
		paths[ 3 ],
		'http://127.0.0.1:9402/wp-json/cortext/v1/sync/snapshots/capture'
	);
	assert.match( paths[ 4 ], /cloud\.example.*\/sync\/snapshots\/cap-1$/ );
	assert.match( paths[ 5 ], /127\.0\.0\.1.*\/sync\/snapshots\/cap-2$/ );

	// The frozen snapshots can now be applied in both directions.
	assert.equal(
		paths[ 6 ],
		'http://127.0.0.1:9402/wp-json/cortext/v1/sync/snapshots'
	);
	assert.match(
		paths[ 7 ],
		/127\.0\.0\.1.*\/sync\/snapshots\/stored\/apply$/
	);
	assert.match( paths[ 8 ], /cloud\.example.*\/sync\/snapshots$/ );
	assert.match(
		paths[ 9 ],
		/cloud\.example.*\/sync\/snapshots\/stored\/apply$/
	);

	assert.equal( calls.length, 10 );
} );

test( 'runManualSync sends the runtime token only to the local site', async () => {
	const { fetchStub, calls } = stubFetch();
	const original = globalThis.fetch;
	globalThis.fetch = fetchStub;

	try {
		await runManualSync( {
			localUrl: 'http://127.0.0.1:9402',
			localHeaders: { 'X-Cortext-Desktop-Token': 'local-token' },
			remoteUrl: 'https://cloud.example/',
			remoteCredentials: {
				username: 'editor',
				applicationPassword: 'secret pass',
			},
		} );
	} finally {
		globalThis.fetch = original;
	}

	for ( const { url, options } of calls ) {
		const token = options.headers[ 'X-Cortext-Desktop-Token' ];
		if ( url.startsWith( 'http://127.0.0.1:9402/' ) ) {
			assert.equal( token, 'local-token', url );
		} else {
			assert.equal( token, undefined, url );
		}
	}
} );

test( 'runManualSync reports a non-JSON error page in plain words', async () => {
	const original = globalThis.fetch;
	globalThis.fetch = async () => ( {
		ok: false,
		status: 502,
		statusText: 'Bad Gateway',
		text: async () => '<html><body>Bad Gateway</body></html>',
	} );

	try {
		await assert.rejects(
			() =>
				runManualSync( {
					localUrl: 'http://127.0.0.1:9402',
					remoteUrl: 'https://cloud.example',
					remoteCredentials: {
						username: 'editor',
						applicationPassword: 'secret',
					},
				} ),
			( error ) =>
				error.status === 502 &&
				/502 Bad Gateway/.test( error.message ) &&
				! ( error instanceof SyntaxError )
		);
	} finally {
		globalThis.fetch = original;
	}
} );

test( 'runManualSync explains a 200 page that is not Cortext data', async () => {
	const original = globalThis.fetch;
	globalThis.fetch = async () => ( {
		ok: true,
		status: 200,
		statusText: 'OK',
		text: async () => '<html><body>Sign in to this network</body></html>',
	} );

	try {
		await assert.rejects(
			() =>
				runManualSync( {
					localUrl: 'http://127.0.0.1:9402',
					remoteUrl: 'https://cloud.example',
					remoteCredentials: {
						username: 'editor',
						applicationPassword: 'secret',
					},
				} ),
			{ message: "The site didn't answer with Cortext data." }
		);
	} finally {
		globalThis.fetch = original;
	}
} );

test( 'runManualSync gives snapshot requests a longer timeout', async () => {
	const { fetchStub } = stubFetch();
	const timeouts = [];
	let lastDelay;
	const originalFetch = globalThis.fetch;
	const originalSetTimeout = globalThis.setTimeout;
	globalThis.setTimeout = ( callback, delay, ...args ) => {
		lastDelay = delay;
		return originalSetTimeout( callback, delay, ...args );
	};
	globalThis.fetch = ( url, options ) => {
		timeouts.push( { path: new URL( url ).pathname, delay: lastDelay } );
		return fetchStub( url, options );
	};

	try {
		await runManualSync( {
			localUrl: 'http://127.0.0.1:9402',
			remoteUrl: 'https://cloud.example/',
			remoteCredentials: {
				username: 'editor',
				applicationPassword: 'secret pass',
			},
		} );
	} finally {
		globalThis.fetch = originalFetch;
		globalThis.setTimeout = originalSetTimeout;
	}

	for ( const { path, delay } of timeouts ) {
		const expected = /\/sync\/snapshots/.test( path ) ? 300_000 : 30_000;
		assert.equal( delay, expected, path );
	}
	assert.ok( timeouts.some( ( { path } ) => path.endsWith( '/apply' ) ) );
} );

test( 'runManualSync copies only the media the other site lacks', async () => {
	const rev = 'c'.repeat( 64 );
	const calls = [];
	const media = ( uuid, sha256, extra = {} ) => ( {
		uuid,
		type: 'media',
		sha256,
		base_rev: '',
		rev,
		...extra,
	} );
	const payloads = {
		remote: [
			media( 'new-photo', 'a'.repeat( 64 ) ),
			media( 'same-photo', 'b'.repeat( 64 ) ),
			media( 'huge-video', 'd'.repeat( 64 ), { oversized: true } ),
		],
		local: [ media( 'same-photo', 'b'.repeat( 64 ) ) ],
	};
	const original = globalThis.fetch;
	globalThis.fetch = async ( url, options = {} ) => {
		calls.push( { url, options } );
		const site = url.startsWith( 'http://127.0.0.1' ) ? 'local' : 'remote';
		if ( url.endsWith( '/sync/manifest' ) ) {
			return jsonResponse( {
				capabilities: [ 'snapshots', 'revision-ack' ],
			} );
		}
		if ( url.endsWith( '/sync/snapshots/capture' ) ) {
			return jsonResponse( { snapshot_id: site } );
		}
		if ( url.endsWith( '/sync/media/status' ) ) {
			// The local site holds same-photo with the same bytes.
			const held = new Map(
				payloads[ site ].map( ( item ) => [ item.uuid, item.sha256 ] )
			);
			return jsonResponse( {
				needed: JSON.parse( options.body )
					.media.filter(
						( item ) => held.get( item.uuid ) !== item.sha256
					)
					.map( ( item ) => item.uuid ),
			} );
		}
		if ( url.includes( '/sync/media/' ) ) {
			return jsonResponse( {
				media: { ...payloads[ site ][ 0 ], data: 'Ynl0ZXM=' },
			} );
		}
		if ( url.endsWith( '/sync/media' ) ) {
			return jsonResponse( {
				result: {
					accepted: [ { uuid: 'new-photo', type: 'media', rev } ],
				},
			} );
		}
		if ( url.endsWith( '/sync/snapshots' ) ) {
			return jsonResponse( { snapshot_id: 'stored' } );
		}
		if ( url.endsWith( '/apply' ) ) {
			return jsonResponse( { result: {} } );
		}
		if ( url.endsWith( '/sync/revisions/ack' ) ) {
			return jsonResponse( { acknowledged: [], stale: [], errors: [] } );
		}
		return jsonResponse( {
			payload: { entities: { fields: [], media: payloads[ site ] } },
		} );
	};

	try {
		await runManualSync( {
			localUrl: 'http://127.0.0.1:9402',
			remoteUrl: 'https://cloud.example',
			remoteCredentials: {
				username: 'editor',
				applicationPassword: 'secret',
			},
		} );
	} finally {
		globalThis.fetch = original;
	}

	const mediaCalls = calls
		.filter( ( { url } ) => url.includes( '/sync/media' ) )
		.map( ( { url } ) => url );
	assert.deepEqual( mediaCalls, [
		'http://127.0.0.1:9402/wp-json/cortext/v1/sync/media/status',
		'https://cloud.example/wp-json/cortext/v1/sync/media/new-photo',
		'http://127.0.0.1:9402/wp-json/cortext/v1/sync/media',
		// The remote already holds the local site's file, so nothing copies back.
		'https://cloud.example/wp-json/cortext/v1/sync/media/status',
	] );
	const asked = JSON.parse(
		calls[
			calls.findIndex( ( { url } ) =>
				url.endsWith( '/sync/media/status' )
			)
		].options.body
	).media;
	assert.deepEqual(
		asked.map( ( item ) => item.uuid ),
		[ 'new-photo', 'same-photo' ]
	);
	const sent = JSON.parse(
		calls.find( ( { url } ) => url.endsWith( '/sync/media' ) ).options.body
	);
	assert.equal( sent.media.data, 'Ynl0ZXM=' );
	const ack = calls.find(
		( { url } ) =>
			url.startsWith( 'https://cloud.example' ) &&
			url.endsWith( '/sync/revisions/ack' )
	);
	assert.deepEqual( JSON.parse( ack.options.body ).revisions, [
		{
			uuid: 'new-photo',
			type: 'media',
			expected_base_rev: '',
			accepted_rev: rev,
		},
	] );
} );

test( 'runManualSync keeps syncing when one media file fails to copy', async () => {
	const calls = [];
	const original = globalThis.fetch;
	globalThis.fetch = async ( url, options = {} ) => {
		calls.push( url );
		const site = url.startsWith( 'http://127.0.0.1' ) ? 'local' : 'remote';
		if ( url.endsWith( '/sync/manifest' ) ) {
			return jsonResponse( {
				capabilities: [ 'snapshots', 'revision-ack' ],
			} );
		}
		if ( url.endsWith( '/sync/snapshots/capture' ) ) {
			return jsonResponse( { snapshot_id: site } );
		}
		if ( url.endsWith( '/sync/media/status' ) ) {
			return jsonResponse( { needed: [ 'photo' ] } );
		}
		if ( url.includes( '/sync/media/' ) ) {
			return {
				ok: false,
				status: 413,
				statusText: 'Payload Too Large',
				text: async () => '{"message":"Too large."}',
			};
		}
		if ( url.endsWith( '/sync/snapshots' ) ) {
			return jsonResponse( { snapshot_id: 'stored' } );
		}
		if ( url.endsWith( '/apply' ) ) {
			return jsonResponse( { result: {} } );
		}
		if ( url.endsWith( '/sync/revisions/ack' ) ) {
			return jsonResponse( { acknowledged: [], stale: [], errors: [] } );
		}
		return jsonResponse( {
			payload: {
				entities: {
					fields: [],
					media:
						site === 'remote'
							? [
									{
										uuid: 'photo',
										type: 'media',
										sha256: 'a'.repeat( 64 ),
									},
							  ]
							: [],
				},
			},
		} );
	};

	try {
		await assert.rejects(
			() =>
				runManualSync( {
					localUrl: 'http://127.0.0.1:9402',
					remoteUrl: 'https://cloud.example',
					remoteCredentials: {
						username: 'editor',
						applicationPassword: 'secret',
					},
				} ),
			/Some changes couldn't be synced/
		);
	} finally {
		globalThis.fetch = original;
	}

	assert.equal(
		calls.filter( ( url ) => url.endsWith( '/apply' ) ).length,
		2
	);
} );

test( 'runManualSync seeds the CRDT state of a document new to one site', async () => {
	const blob = serializeDoc( baseDocWithBlock() );
	const calls = [];
	const original = globalThis.fetch;
	globalThis.fetch = async ( url, options = {} ) => {
		calls.push( { url, options } );
		const site = url.startsWith( 'http://127.0.0.1' ) ? 'local' : 'remote';
		if ( url.endsWith( '/sync/manifest' ) ) {
			return jsonResponse( {
				capabilities: [ 'snapshots', 'revision-ack', 'crdt-cas' ],
			} );
		}
		if ( url.endsWith( '/sync/snapshots/capture' ) ) {
			return jsonResponse( { snapshot_id: site } );
		}
		if ( url.endsWith( '/sync/snapshots' ) ) {
			return jsonResponse( { snapshot_id: 'stored' } );
		}
		if ( url.endsWith( '/apply' ) ) {
			return jsonResponse( { result: {} } );
		}
		if ( url.endsWith( '/sync/crdt/seed' ) ) {
			return jsonResponse( { uuid: 'u1', post_id: 5 } );
		}
		if ( url.endsWith( '/sync/revisions/ack' ) ) {
			return jsonResponse( { acknowledged: [], stale: [], errors: [] } );
		}
		return jsonResponse( {
			payload: {
				entities: {
					fields: [],
					documents:
						site === 'remote'
							? [
									{
										uuid: 'u1',
										content: '<p>A</p>',
										crdt: blob,
									},
							  ]
							: [],
				},
			},
		} );
	};

	const sync = ( serialized ) =>
		runManualSync( {
			localUrl: 'http://127.0.0.1:9402',
			remoteUrl: 'https://cloud.example',
			remoteCredentials: {
				username: 'editor',
				applicationPassword: 'secret',
			},
			serializeBlocks: async () => serialized,
			// Content PHP wrote has the same blocks without line breaks.
			normalizeContent: async ( content ) =>
				content === '<p>A</p>' ? '<p>\nA\n</p>' : content,
		} );
	let result;
	let stale;
	try {
		// The state's blocks no longer match the content: no seed.
		stale = await sync( '<p>Older</p>' );
		assert.equal(
			calls.filter( ( { url } ) => url.endsWith( '/sync/crdt/seed' ) )
				.length,
			0
		);
		result = await sync( '<p>\nA\n</p>' );
	} finally {
		globalThis.fetch = original;
	}
	assert.equal( stale.crdt_seeds, 0 );

	const seed = calls.find( ( { url } ) => url.endsWith( '/sync/crdt/seed' ) );
	assert.ok( seed.url.startsWith( 'http://127.0.0.1:9402' ) );
	assert.deepEqual( JSON.parse( seed.options.body ), {
		uuid: 'u1',
		doc: blob,
		expected_doc_hash: sha256( '' ),
		expected_content_hash: sha256( '<p>A</p>' ),
	} );
	assert.equal( result.crdt_seeds, 1 );
} );

test( 'readChangeMarkers reads both sites with their own credentials', async () => {
	const calls = [];
	const original = globalThis.fetch;
	globalThis.fetch = async ( url, options = {} ) => {
		calls.push( { url, options } );
		return jsonResponse( {
			changed_at: url.startsWith( 'http://127.0.0.1' ) ? '1.5' : '2.5',
		} );
	};

	try {
		assert.deepEqual(
			await readChangeMarkers( {
				localUrl: 'http://127.0.0.1:9402',
				localHeaders: { 'X-Cortext-Desktop-Token': 'local-token' },
				remoteUrl: 'https://cloud.example',
				remoteCredentials: {
					username: 'editor',
					applicationPassword: 'secret',
				},
			} ),
			{ local: '1.5', remote: '2.5' }
		);
	} finally {
		globalThis.fetch = original;
	}

	const local = calls.find( ( { url } ) =>
		url.startsWith( 'http://127.0.0.1' )
	);
	const remote = calls.find( ( { url } ) => url.startsWith( 'https://' ) );
	assert.ok( local.url.endsWith( '/wp-json/cortext/v1/sync/changes' ) );
	assert.equal(
		local.options.headers[ 'X-Cortext-Desktop-Token' ],
		'local-token'
	);
	assert.equal(
		remote.options.headers[ 'X-Cortext-Desktop-Token' ],
		undefined
	);
	assert.match( remote.options.headers.Authorization, /^Basic / );
} );

test( 'runManualSync acknowledges a newly propagated revision after both applies', async () => {
	const base = '';
	const revision = 'b'.repeat( 64 );
	const calls = [];
	const original = globalThis.fetch;
	globalThis.fetch = async ( url, options = {} ) => {
		calls.push( { url, options } );
		if ( url.endsWith( '/sync/manifest' ) ) {
			return jsonResponse( {
				capabilities: [ 'snapshots', 'revision-ack' ],
			} );
		}
		if ( url.endsWith( '/sync/snapshots/capture' ) ) {
			return jsonResponse( { snapshot_id: 'cap' } );
		}
		if ( url.endsWith( '/sync/snapshots' ) ) {
			return jsonResponse( { snapshot_id: 'stored' } );
		}
		if ( url.endsWith( '/apply' ) ) {
			return jsonResponse( {
				result: url.startsWith( 'http://127.0.0.1' )
					? {}
					: {
							accepted: [
								{ uuid: 'u1', type: 'field', rev: revision },
							],
					  },
			} );
		}
		if ( url.endsWith( '/sync/revisions/ack' ) ) {
			return jsonResponse( {
				acknowledged: [ { uuid: 'u1', type: 'field', rev: revision } ],
				stale: [],
				errors: [],
			} );
		}

		const local = url.startsWith( 'http://127.0.0.1' );
		return jsonResponse( {
			payload: {
				entities: {
					fields: local
						? [
								{
									uuid: 'u1',
									type: 'field',
									base_rev: base,
									rev: revision,
								},
						  ]
						: [],
				},
			},
		} );
	};

	try {
		await runManualSync( {
			localUrl: 'http://127.0.0.1:9402',
			remoteUrl: 'https://cloud.example',
			remoteCredentials: {
				username: 'editor',
				applicationPassword: 'secret',
			},
		} );
	} finally {
		globalThis.fetch = original;
	}

	const paths = calls.map( ( call ) => call.url );
	const ackIndex = paths.findIndex( ( path ) =>
		path.endsWith( '/sync/revisions/ack' )
	);
	const applyIndexes = paths
		.map( ( path, index ) => ( path.endsWith( '/apply' ) ? index : -1 ) )
		.filter( ( index ) => index >= 0 );
	assert.equal( applyIndexes.length, 2 );
	assert.ok( ackIndex > Math.max( ...applyIndexes ) );
	assert.deepEqual( JSON.parse( calls[ ackIndex ].options.body ), {
		revisions: [
			{
				uuid: 'u1',
				type: 'field',
				expected_base_rev: base,
				accepted_rev: revision,
			},
		],
	} );
} );

test( 'runManualSync authenticates remote calls and leaves local calls open', async () => {
	const { fetchStub, calls } = stubFetch();
	const original = globalThis.fetch;
	globalThis.fetch = fetchStub;

	try {
		await runManualSync( {
			localUrl: 'http://127.0.0.1:9402',
			remoteUrl: 'https://cloud.example',
			remoteCredentials: {
				username: 'editor',
				applicationPassword: 'secret pass',
			},
		} );
	} finally {
		globalThis.fetch = original;
	}

	const expected =
		'Basic ' + Buffer.from( 'editor:secret pass' ).toString( 'base64' );

	for ( const call of calls ) {
		const auth = call.options.headers?.Authorization;
		if ( call.url.startsWith( 'https://cloud.example' ) ) {
			assert.equal( auth, expected );
		} else {
			assert.equal( auth, undefined );
		}
	}
} );

test( 'runManualSync refuses redirects on every sync request', async () => {
	const { fetchStub, calls } = stubFetch();
	const original = globalThis.fetch;
	globalThis.fetch = fetchStub;

	try {
		await runManualSync( {
			localUrl: 'http://127.0.0.1:9402',
			remoteUrl: 'https://cloud.example',
			remoteCredentials: {
				username: 'editor',
				applicationPassword: 'secret',
			},
		} );
	} finally {
		globalThis.fetch = original;
	}

	assert.ok( calls.length > 0 );
	for ( const call of calls ) {
		assert.equal( call.options.redirect, 'error' );
	}
} );

test( 'runManualSync requires a remote URL', async () => {
	await assert.rejects( () => runManualSync( {} ), /Missing remoteUrl/ );
} );

test( 'runManualSync removes query and fragment text from the remote URL', async () => {
	const { fetchStub, calls } = stubFetch();
	const original = globalThis.fetch;
	globalThis.fetch = fetchStub;

	try {
		await runManualSync( {
			localUrl: 'http://127.0.0.1:9402',
			remoteUrl: 'https://cloud.example/cortext?from=desktop#connect',
			remoteCredentials: {
				username: 'editor',
				applicationPassword: 'secret',
			},
		} );
	} finally {
		globalThis.fetch = original;
	}

	for ( const call of calls.filter( ( item ) =>
		item.url.startsWith( 'https://cloud.example' )
	) ) {
		assert.match(
			call.url,
			/^https:\/\/cloud\.example\/cortext\/wp-json\//
		);
		assert.doesNotMatch( call.url, /[?#]/ );
	}
} );

test( 'runManualSync refuses to send credentials over remote HTTP', async () => {
	await assert.rejects(
		() =>
			runManualSync( {
				localUrl: 'http://127.0.0.1:9402',
				remoteUrl: 'http://cloud.example',
				remoteCredentials: {
					username: 'editor',
					applicationPassword: 'secret',
				},
			} ),
		/must use HTTPS/
	);
} );

test( 'runManualSync rejects credentials embedded in the remote URL', async () => {
	let fetched = false;
	const original = globalThis.fetch;
	globalThis.fetch = async () => {
		fetched = true;
		return jsonResponse( {} );
	};

	try {
		await assert.rejects(
			() =>
				runManualSync( {
					localUrl: 'http://127.0.0.1:9402',
					remoteUrl: 'https://url-user:url-password@cloud.example',
					remoteCredentials: {
						username: 'editor',
						applicationPassword: 'secret',
					},
				} ),
			/Remove the username and password/
		);
	} finally {
		globalThis.fetch = original;
	}

	assert.equal( fetched, false );
} );

test( 'runManualSync allows HTTP for an explicit loopback target', async () => {
	const { fetchStub } = stubFetch();
	const original = globalThis.fetch;
	globalThis.fetch = fetchStub;

	try {
		await runManualSync( {
			localUrl: 'http://127.0.0.1:9402',
			remoteUrl: 'http://localhost:9500',
			remoteCredentials: {
				username: 'editor',
				applicationPassword: 'secret',
			},
		} );
	} finally {
		globalThis.fetch = original;
	}
} );

test( 'runManualSync stops before capture when capability discovery fails', async () => {
	const calls = [];
	const original = globalThis.fetch;
	globalThis.fetch = async ( url, options = {} ) => {
		calls.push( { url, options } );
		if ( url.startsWith( 'https://cloud.example' ) ) {
			return {
				ok: false,
				status: 500,
				statusText: 'Server Error',
				text: async () => JSON.stringify( { message: 'Try again.' } ),
			};
		}
		return jsonResponse( {
			capabilities: [ 'snapshots', 'crdt-cas', 'revision-ack' ],
		} );
	};

	try {
		await assert.rejects(
			() =>
				runManualSync( {
					localUrl: 'http://127.0.0.1:9402',
					remoteUrl: 'https://cloud.example',
					remoteCredentials: {
						username: 'editor',
						applicationPassword: 'secret',
					},
				} ),
			/Try again/
		);
	} finally {
		globalThis.fetch = original;
	}

	assert.equal(
		calls.some( ( call ) =>
			call.url.endsWith( '/sync/snapshots/capture' )
		),
		false
	);
} );

test( 'runManualSync stops before capture when revision acknowledgements are unavailable', async () => {
	const calls = [];
	const original = globalThis.fetch;
	globalThis.fetch = async ( url, options = {} ) => {
		calls.push( { url, options } );
		return jsonResponse( {
			capabilities: url.startsWith( 'http://127.0.0.1' )
				? [ 'snapshots', 'revision-ack' ]
				: [ 'snapshots' ],
		} );
	};

	try {
		await assert.rejects(
			() =>
				runManualSync( {
					localUrl: 'http://127.0.0.1:9402',
					remoteUrl: 'https://cloud.example',
					remoteCredentials: {
						username: 'editor',
						applicationPassword: 'secret',
					},
				} ),
			/out of date/
		);
	} finally {
		globalThis.fetch = original;
	}

	assert.equal(
		calls.some( ( call ) =>
			call.url.endsWith( '/sync/snapshots/capture' )
		),
		false
	);
} );

function rejectWhenAborted( signal ) {
	return new Promise( ( resolve, reject ) => {
		signal.addEventListener(
			'abort',
			() => reject( new DOMException( 'Aborted', 'AbortError' ) ),
			{ once: true }
		);
	} );
}

test( 'runManualSync times out while waiting for response headers', async () => {
	const original = globalThis.fetch;
	globalThis.fetch = ( url, options ) => rejectWhenAborted( options.signal );

	try {
		await assert.rejects(
			() =>
				runManualSync( {
					localUrl: 'http://127.0.0.1:9402',
					remoteUrl: 'https://cloud.example',
					remoteCredentials: {
						username: 'editor',
						applicationPassword: 'secret',
					},
					requestTimeoutMs: 10,
				} ),
			( error ) =>
				error.code === 'CORTEXT_SYNC_TIMEOUT' &&
				/timed out/.test( error.message )
		);
	} finally {
		globalThis.fetch = original;
	}
} );

test( 'runManualSync times out while reading a stalled response body', async () => {
	const original = globalThis.fetch;
	globalThis.fetch = async ( url, options ) => ( {
		ok: true,
		status: 200,
		statusText: 'OK',
		text: () => rejectWhenAborted( options.signal ),
	} );

	try {
		await assert.rejects(
			() =>
				runManualSync( {
					localUrl: 'http://127.0.0.1:9402',
					remoteUrl: 'https://cloud.example',
					remoteCredentials: {
						username: 'editor',
						applicationPassword: 'secret',
					},
					requestTimeoutMs: 10,
				} ),
			( error ) => error.code === 'CORTEXT_SYNC_TIMEOUT'
		);
	} finally {
		globalThis.fetch = original;
	}
} );

test( 'planCrdtMerges merges both sides for a merge_pending document', () => {
	const baseUpdate = Y.encodeStateAsUpdateV2( baseDocWithBlock() );
	const remote = branchWithBlock( baseUpdate, 'core/paragraph' );
	const local = branchWithBlock( baseUpdate, 'core/heading' );

	const plans = planCrdtMerges( {
		remotePayload: {
			entities: {
				documents: [ { uuid: 'u1', crdt: serializeDoc( remote ) } ],
			},
		},
		localPayload: {
			entities: {
				documents: [ { uuid: 'u1', crdt: serializeDoc( local ) } ],
			},
		},
		candidateUuids: [ 'u1' ],
	} );

	assert.equal( plans.length, 1 );
	assert.equal( plans[ 0 ].uuid, 'u1' );
	assert.deepEqual( plans[ 0 ].blocks.map( ( block ) => block.name ).sort(), [
		'core/heading',
		'core/paragraph',
	] );
	const names = mergedBlockNames( plans[ 0 ].doc );
	assert.ok( names.includes( 'core/paragraph' ) );
	assert.ok( names.includes( 'core/heading' ) );
} );

test( 'planCrdtMerges rejects independently initialized block containers', () => {
	const remote = baseDocWithBlock();
	pushBlock( remote, 'core/paragraph' );
	const local = baseDocWithBlock();
	pushBlock( local, 'core/heading' );

	assert.deepEqual( planForDocs( remote, local ), [] );
} );

test( 'planCrdtMerges rejects reinitialized blocks despite shared Yjs state', () => {
	const base = baseDocWithBlock();
	base.getMap( 'document' ).set( 'status', 'draft' );
	const baseUpdate = Y.encodeStateAsUpdateV2( base );

	const remote = new Y.Doc();
	Y.applyUpdateV2( remote, baseUpdate );
	remote.getMap( 'document' ).set( 'blocks', new Y.Array() );
	pushBlock( remote, 'core/paragraph' );

	const local = new Y.Doc();
	Y.applyUpdateV2( local, baseUpdate );
	local.getMap( 'document' ).set( 'blocks', new Y.Array() );
	pushBlock( local, 'core/heading' );

	const remoteState = Y.decodeStateVector( Y.encodeStateVector( remote ) );
	const localState = Y.decodeStateVector( Y.encodeStateVector( local ) );
	assert.equal( remoteState.has( base.clientID ), true );
	assert.equal( localState.has( base.clientID ), true );
	assert.deepEqual( planForDocs( remote, local ), [] );
} );

test( 'planCrdtMerges rejects independently replaced nested containers', () => {
	const base = baseDocWithBlock();
	const group = yBlock( 'core/group' );
	group.set( 'innerBlocks', new Y.Array() );
	group.set( 'attributes', new Y.Map() );
	base.getMap( 'document' ).get( 'blocks' ).push( [ group ] );
	const baseUpdate = Y.encodeStateAsUpdateV2( base );

	for ( const key of [ 'innerBlocks', 'attributes' ] ) {
		const remote = new Y.Doc();
		Y.applyUpdateV2( remote, baseUpdate );
		const remoteGroup = remote
			.getMap( 'document' )
			.get( 'blocks' )
			.get( 0 );
		remoteGroup.set(
			key,
			key === 'innerBlocks' ? new Y.Array() : new Y.Map()
		);
		if ( key === 'innerBlocks' ) {
			remoteGroup.get( key ).push( [ yBlock( 'core/paragraph' ) ] );
		} else {
			remoteGroup.get( key ).set( 'className', 'remote' );
		}

		const local = new Y.Doc();
		Y.applyUpdateV2( local, baseUpdate );
		const localGroup = local.getMap( 'document' ).get( 'blocks' ).get( 0 );
		localGroup.set(
			key,
			key === 'innerBlocks' ? new Y.Array() : new Y.Map()
		);
		if ( key === 'innerBlocks' ) {
			localGroup.get( key ).push( [ yBlock( 'core/heading' ) ] );
		} else {
			localGroup.get( key ).set( 'className', 'local' );
		}

		assert.deepEqual(
			planForDocs( remote, local ),
			[],
			`${ key } replacement must be rejected`
		);
	}
} );

test( 'planCrdtMerges keeps concurrent additions to a shared nested array', () => {
	const base = baseDocWithBlock();
	const group = yBlock( 'core/group' );
	group.set( 'innerBlocks', new Y.Array() );
	base.getMap( 'document' ).get( 'blocks' ).push( [ group ] );
	const baseUpdate = Y.encodeStateAsUpdateV2( base );

	const remote = new Y.Doc();
	Y.applyUpdateV2( remote, baseUpdate );
	remote
		.getMap( 'document' )
		.get( 'blocks' )
		.get( 0 )
		.get( 'innerBlocks' )
		.push( [ yBlock( 'core/paragraph' ) ] );

	const local = new Y.Doc();
	Y.applyUpdateV2( local, baseUpdate );
	local
		.getMap( 'document' )
		.get( 'blocks' )
		.get( 0 )
		.get( 'innerBlocks' )
		.push( [ yBlock( 'core/heading' ) ] );

	const plans = planForDocs( remote, local );
	assert.equal( plans.length, 1 );
	assert.deepEqual(
		plans[ 0 ].blocks[ 0 ].innerBlocks
			.map( ( block ) => block.name )
			.sort(),
		[ 'core/heading', 'core/paragraph' ]
	);
} );

test( 'planCrdtMerges rejects unsafe and unknown blocks at any depth', () => {
	for ( const unsafeName of [
		'core/image',
		'core/block',
		'plugin/unknown',
	] ) {
		const baseUpdate = Y.encodeStateAsUpdateV2( baseDocWithBlock() );
		const remote = branchWithBlock( baseUpdate, 'core/group', {
			innerBlocks: [ yBlock( unsafeName ) ],
		} );
		const local = branchWithBlock( baseUpdate, 'core/paragraph' );

		assert.deepEqual(
			planForDocs( remote, local ),
			[],
			`${ unsafeName } should not be portable`
		);
	}
} );

test( 'planCrdtMerges rejects site-local IDs inside allowed block attributes', () => {
	const base = baseDocWithBlock();
	const group = yBlock( 'core/group' );
	group.set( 'attributes', new Y.Map() );
	base.getMap( 'document' ).get( 'blocks' ).push( [ group ] );
	const baseUpdate = Y.encodeStateAsUpdateV2( base );

	const remote = new Y.Doc();
	Y.applyUpdateV2( remote, baseUpdate );
	remote
		.getMap( 'document' )
		.get( 'blocks' )
		.get( 0 )
		.get( 'attributes' )
		.set( 'style', {
			background: {
				backgroundImage: {
					id: 123,
					url: 'https://remote.example/image.jpg',
				},
			},
		} );

	const local = new Y.Doc();
	Y.applyUpdateV2( local, baseUpdate );
	local
		.getMap( 'document' )
		.get( 'blocks' )
		.push( [ yBlock( 'core/paragraph' ) ] );

	assert.deepEqual( planForDocs( remote, local ), [] );
} );

test( 'planCrdtMerges rejects installation-local references inside rich text', () => {
	const cases = [
		{
			label: 'a Cortext mention ID',
			name: 'core/paragraph',
			content:
				'<a class="cortext-mention" data-crtxt-mention="42" href="https://www.w3.org/">Roadmap</a>',
		},
		{
			label: 'a Cortext document type',
			name: 'core/paragraph',
			content:
				'<a href="https://www.w3.org/" data-type="crtxt_document">Roadmap</a>',
		},
		{
			label: 'a local object ID',
			name: 'core/paragraph',
			content: '<a href="https://www.w3.org/" data-id="42">Roadmap</a>',
		},
		{
			label: 'a Cortext query URL on a canonical-host alias',
			name: 'core/paragraph',
			content:
				'<a href="https://alias.example/?crtxt_document=roadmap">Roadmap</a>',
		},
		{
			label: 'a pretty Cortext URL on a canonical-host alias',
			name: 'core/paragraph',
			content:
				'<a href="https://alias.example/cortext/roadmap/">Roadmap</a>',
		},
		{
			label: 'a URL on an alias of either synced host',
			name: 'core/paragraph',
			content:
				'<a href="http://cloud.example.:8443/notes/roadmap/">Roadmap</a>',
		},
		{
			label: 'a relative internal link',
			name: 'core/paragraph',
			content: '<a href="/notes/42">Local note</a>',
		},
		{
			label: 'a WordPress REST object ID',
			name: 'core/paragraph',
			content:
				'<a href="https://public.example/wp-json/wp/v2/crtxt_documents/42">Local document</a>',
		},
		{
			label: 'an encoded loopback URL',
			name: 'core/paragraph',
			content:
				'<a href="http%3A%2F%2F127.0.0.1%3A9402%2Fnotes%2F42">Desktop note</a>',
		},
		{
			label: 'an IPv4-mapped IPv6 loopback URL',
			name: 'core/paragraph',
			content:
				'<a href="http://[::ffff:7f00:1]/cortext/42">Desktop note</a>',
		},
		{
			label: 'an entity-encoded numeric loopback host',
			name: 'core/paragraph',
			content:
				'<a href="http&colon;&sol;&sol;2130706433&sol;notes&sol;42">Desktop note</a>',
		},
		{
			label: 'a private-network URL',
			name: 'core/paragraph',
			content:
				'<div style="background:url(http://192.168.1.20/file)"></div>',
		},
		{
			label: 'an opaque data URL',
			name: 'core/paragraph',
			content:
				'<a href="data:text/html;base64,PGEgaHJlZj0iaHR0cDovLzEyNy4wLjAuMSI+eDwvYT4=">Embedded page</a>',
		},
		{
			label: 'an embedded post ID',
			name: 'core/paragraph',
			content: '<span data-state=\'{"postId":42}\'>Local post</span>',
		},
		{
			label: 'a relative URL in serialized state',
			name: 'core/paragraph',
			content:
				'<span data-state=\'{"url":"/notes/42"}\'>Local post</span>',
		},
		{
			label: 'a relative URL in a data attribute',
			name: 'core/paragraph',
			content: '<span data-url="/notes/42">Local post</span>',
		},
		{
			label: 'an encoded loopback URL inside a public redirect',
			name: 'core/paragraph',
			content:
				'<a href="https://redirect.example/?url=http%3A%2F%2F127.0.0.1%3A9402%2Fnotes%2F42">Local post</a>',
		},
		{
			label: 'an escaped relative URL',
			name: 'core/paragraph',
			content: String.raw`<a href=\"\/cortext\/roadmap\/\">Roadmap</a>`,
		},
		{
			label: 'a CSS-escaped relative URL',
			name: 'core/paragraph',
			content: String.raw`<span style="background:u\72 l(\/cortext\/cover.png)">Cover</span>`,
		},
		{
			label: 'a relative URL in a CSS image set',
			name: 'core/paragraph',
			content:
				'<span style="background-image:image-set(\'/cortext/cover.png\' 1x)">Cover</span>',
		},
		{
			label: 'a relative URL after a public ping target',
			name: 'core/paragraph',
			content:
				'<a href="https://www.w3.org/" ping="https://metrics.example/hit /cortext/42">Roadmap</a>',
		},
	];

	for ( const fixture of cases ) {
		const baseUpdate = Y.encodeStateAsUpdateV2( baseDocWithBlock() );
		const remote = branchWithBlock( baseUpdate, fixture.name, {
			attributes: {
				content: new Y.Text( fixture.content ),
			},
		} );
		const local = branchWithBlock( baseUpdate, 'core/heading', {
			attributes: { content: new Y.Text( 'Portable heading' ) },
		} );

		assert.deepEqual(
			planForDocs( remote, local, [
				'https://cloud.example',
				'http://127.0.0.1:9402',
			] ),
			[],
			fixture.label
		);
		assert.deepEqual(
			planForDocs( local, remote, [
				'https://cloud.example',
				'http://127.0.0.1:9402',
			] ),
			[],
			`${ fixture.label } on the local peer`
		);
	}
} );

test( 'planCrdtMerges checks references created by the Yjs merge', () => {
	const base = baseDocWithBlock();
	pushBlock( base, 'core/paragraph', [], {
		content: new Y.Text( '<a data-crtxt->Roadmap</a>' ),
	} );
	const baseUpdate = Y.encodeStateAsUpdateV2( base );
	const insertionIndex = '<a data-crtxt-'.length;

	const remote = new Y.Doc();
	remote.clientID = 100;
	Y.applyUpdateV2( remote, baseUpdate );
	remote
		.getMap( 'document' )
		.get( 'blocks' )
		.get( 0 )
		.get( 'attributes' )
		.get( 'content' )
		.insert( insertionIndex, 'mention' );

	const local = new Y.Doc();
	local.clientID = 200;
	Y.applyUpdateV2( local, baseUpdate );
	local
		.getMap( 'document' )
		.get( 'blocks' )
		.get( 0 )
		.get( 'attributes' )
		.get( 'content' )
		.insert( insertionIndex, '="42"' );

	const unchangedRemotePeer = new Y.Doc();
	Y.applyUpdateV2( unchangedRemotePeer, baseUpdate );
	const unchangedLocalPeer = new Y.Doc();
	Y.applyUpdateV2( unchangedLocalPeer, baseUpdate );

	assert.equal( planForDocs( remote, unchangedRemotePeer ).length, 1 );
	assert.equal( planForDocs( unchangedLocalPeer, local ).length, 1 );
	assert.deepEqual( planForDocs( remote, local ), [] );
} );

test( 'planCrdtMerges rejects raw HTML blocks', () => {
	const baseUpdate = Y.encodeStateAsUpdateV2( baseDocWithBlock() );
	const remote = branchWithBlock( baseUpdate, 'core/html', {
		attributes: {
			content: '<p>This HTML has no obvious local reference.</p>',
		},
	} );
	const local = branchWithBlock( baseUpdate, 'core/paragraph', {
		attributes: { content: new Y.Text( 'Portable text' ) },
	} );

	assert.deepEqual( planForDocs( remote, local ), [] );
} );

test( 'planCrdtMerges checks plain string attributes', () => {
	const baseUpdate = Y.encodeStateAsUpdateV2( baseDocWithBlock() );
	const remote = branchWithBlock( baseUpdate, 'core/quote', {
		attributes: {
			value: '<a href="/notes/42">Local note</a>',
		},
	} );
	const local = branchWithBlock( baseUpdate, 'core/paragraph' );

	assert.deepEqual( planForDocs( remote, local ), [] );
} );

test( 'planCrdtMerges rejects relative URLs nested in attribute arrays', () => {
	const baseUpdate = Y.encodeStateAsUpdateV2( baseDocWithBlock() );
	const remote = branchWithBlock( baseUpdate, 'core/paragraph', {
		attributes: {
			urls: [ 'https://cdn.example/shared', '/notes/42' ],
		},
	} );
	const local = branchWithBlock( baseUpdate, 'core/heading' );

	assert.deepEqual( planForDocs( remote, local ), [] );
} );

test( 'planCrdtMerges rejects site-local rich text nested in table attributes', () => {
	const baseUpdate = Y.encodeStateAsUpdateV2( baseDocWithBlock() );
	const remote = new Y.Doc();
	Y.applyUpdateV2( remote, baseUpdate );
	const table = yBlock( 'core/table' );
	remote.getMap( 'document' ).get( 'blocks' ).push( [ table ] );
	const body = new Y.Array();
	table.get( 'attributes' ).set( 'body', body );
	const row = new Y.Map();
	body.push( [ row ] );
	const cells = new Y.Array();
	row.set( 'cells', cells );
	const cell = new Y.Map();
	cells.push( [ cell ] );
	cell.set(
		'content',
		new Y.Text(
			'<a href="http://127.0.0.1:9402/?crtxt_document=42">Local row</a>'
		)
	);

	const local = branchWithBlock( baseUpdate, 'core/paragraph', {
		attributes: { content: new Y.Text( 'Portable text' ) },
	} );
	assert.deepEqual( planForDocs( remote, local ), [] );
} );

test( 'planCrdtMerges rejects unsafe originalContent and invalid blocks', () => {
	for ( const fixture of [
		{
			label: 'unsafe originalContent',
			isValid: true,
			originalContent:
				'<p><a href="http://127.0.0.1:9402/cortext/secret/">Local</a></p>',
		},
		{
			label: 'an invalid block with a serializer fallback',
			isValid: false,
			originalContent: '<p>Portable fallback</p>',
		},
	] ) {
		const baseUpdate = Y.encodeStateAsUpdateV2( baseDocWithBlock() );
		const remote = new Y.Doc();
		Y.applyUpdateV2( remote, baseUpdate );
		const block = yBlock( 'core/paragraph', [], {
			content: new Y.Text( 'Portable text' ),
		} );
		block.set( 'isValid', fixture.isValid );
		block.set( 'originalContent', fixture.originalContent );
		remote.getMap( 'document' ).get( 'blocks' ).push( [ block ] );
		const local = branchWithBlock( baseUpdate, 'core/heading' );

		assert.deepEqual( planForDocs( remote, local ), [], fixture.label );
	}
} );

test( 'planCrdtMerges keeps public external links and document fragments portable', () => {
	const baseUpdate = Y.encodeStateAsUpdateV2( baseDocWithBlock() );
	const remote = branchWithBlock( baseUpdate, 'core/paragraph', {
		attributes: {
			content: new Y.Text(
				'<a href="https://www.w3.org/TR/html/">HTML specification</a><a href="https://external.example/media/123?p=123#post-123">External WordPress post</a><a href="//cdn.example.org/assets/shared.css">Public CDN</a>'
			),
		},
	} );
	const local = branchWithBlock( baseUpdate, 'core/heading', {
		attributes: {
			content: new Y.Text( '<a href="#details">Details</a>' ),
		},
	} );

	assert.equal(
		planForDocs( remote, local, [
			'https://cloud.example',
			'http://127.0.0.1:9402',
		] ).length,
		1
	);
} );

test( 'planCrdtMerges merges blocks even when site-local fields differ', () => {
	const baseUpdate = Y.encodeStateAsUpdateV2( baseDocWithBlock() );
	const remote = branchWithBlock( baseUpdate, 'core/paragraph' );
	const local = branchWithBlock( baseUpdate, 'core/heading' );
	// Each site stores its own author ID and term IDs.
	remote.getMap( 'document' ).set( 'author', 7 );
	local.getMap( 'document' ).set( 'author', 1 );

	const plans = planForDocs( remote, local );

	assert.equal( plans.length, 1 );
	assert.deepEqual( plans[ 0 ].blocks.map( ( block ) => block.name ).sort(), [
		'core/heading',
		'core/paragraph',
	] );
} );

test( "blobWithRecordFrom keeps merged blocks with one site's own fields", () => {
	const baseUpdate = Y.encodeStateAsUpdateV2( baseDocWithBlock() );
	const remote = branchWithBlock( baseUpdate, 'core/paragraph' );
	const local = branchWithBlock( baseUpdate, 'core/heading' );
	remote.getMap( 'document' ).set( 'author', 7 );
	remote.getMap( 'document' ).get( 'meta' ).set( 'field-12', 'Remote value' );
	local.getMap( 'document' ).set( 'author', 1 );
	local.getMap( 'document' ).get( 'meta' ).set( 'field-30', 'Local value' );
	const [ plan ] = planForDocs( remote, local );

	const forLocal = docFromBlob(
		blobWithRecordFrom( plan.doc, serializeDoc( local ) )
	).getMap( 'document' );

	assert.equal( forLocal.get( 'author' ), 1 );
	assert.deepEqual( forLocal.get( 'meta' ).toJSON(), {
		'field-30': 'Local value',
	} );
	assert.deepEqual(
		forLocal
			.get( 'blocks' )
			.toJSON()
			.map( ( block ) => block.name )
			.sort(),
		[ 'core/heading', 'core/paragraph' ]
	);
} );

function seedPayload( documents ) {
	return { entities: { documents } };
}

test( 'planCrdtSeeds gives a new document the state it was created with', () => {
	const blob = serializeDoc( baseDocWithBlock() );
	const seeds = planCrdtSeeds( {
		remotePayload: seedPayload( [
			{ uuid: 'u1', content: '<p>A</p>', crdt: blob },
		] ),
		localPayload: seedPayload( [] ),
	} );

	assert.deepEqual( seeds, [
		{
			uuid: 'u1',
			target: 'local',
			doc: blob,
			expectedDoc: '',
			expectedContent: '<p>A</p>',
			sourceBlocks: [],
		},
	] );
} );

test( 'planCrdtSeeds fills in a missing state when the content matches', () => {
	const blob = serializeDoc( baseDocWithBlock() );
	const seeds = planCrdtSeeds( {
		remotePayload: seedPayload( [ { uuid: 'u1', content: 'same' } ] ),
		localPayload: seedPayload( [
			{ uuid: 'u1', content: 'same', crdt: blob },
		] ),
	} );

	assert.equal( seeds.length, 1 );
	assert.equal( seeds[ 0 ].target, 'remote' );
	assert.equal( seeds[ 0 ].expectedDoc, '' );
} );

test( 'planCrdtSeeds picks the same history for two independent states', () => {
	const remoteDoc = baseDocWithBlock();
	const localDoc = baseDocWithBlock();
	remoteDoc.getMap( 'document' ).set( 'author', 7 );
	const remote = {
		uuid: 'u1',
		content: 'same',
		crdt: serializeDoc( remoteDoc ),
	};
	const local = {
		uuid: 'u1',
		content: 'same',
		crdt: serializeDoc( localDoc ),
	};

	const forward = planCrdtSeeds( {
		remotePayload: seedPayload( [ remote ] ),
		localPayload: seedPayload( [ local ] ),
	} );
	// The other site runs the same plan with the roles swapped.
	const backward = planCrdtSeeds( {
		remotePayload: seedPayload( [ local ] ),
		localPayload: seedPayload( [ remote ] ),
	} );

	assert.equal( forward.length, 1 );
	assert.equal( backward.length, 1 );
	assert.notEqual( forward[ 0 ].target, backward[ 0 ].target );
	// The kept history is the one Yjs keeps when both states meet, so a
	// collaboration room replaying the other one can't undo the seed.
	const merged = docFromBlob(
		JSON.stringify( {
			document: Buffer.from(
				Y.mergeUpdatesV2( [
					Y.encodeStateAsUpdateV2( remoteDoc ),
					Y.encodeStateAsUpdateV2( localDoc ),
				] )
			).toString( 'base64' ),
			updateId: 0,
		} )
	);
	const kept = merged.getMap( 'document' ).get( 'blocks' );
	const seededBlocks = docFromBlob( forward[ 0 ].doc )
		.getMap( 'document' )
		.get( 'blocks' );
	assert.deepEqual( seededBlocks._item.id, kept._item.id );
	const seeded = docFromBlob( forward[ 0 ].doc ).getMap( 'document' );
	const target = forward[ 0 ].target === 'local' ? localDoc : remoteDoc;
	// The receiving site keeps its own author.
	assert.equal(
		seeded.get( 'author' ),
		target.getMap( 'document' ).get( 'author' )
	);
	assert.equal(
		forward[ 0 ].expectedDoc,
		( forward[ 0 ].target === 'local' ? local : remote ).crdt
	);
} );

test( 'planCrdtSeeds leaves shared, diverging and merged documents alone', () => {
	const baseUpdate = Y.encodeStateAsUpdateV2( baseDocWithBlock() );
	const shared = serializeDoc(
		branchWithBlock( baseUpdate, 'core/paragraph' )
	);
	const other = serializeDoc( baseDocWithBlock() );

	const seeds = planCrdtSeeds( {
		remotePayload: seedPayload( [
			{ uuid: 'shared', content: 'same', crdt: shared },
			{ uuid: 'diverged', content: 'remote', crdt: other },
			{ uuid: 'merged', content: 'same' },
		] ),
		localPayload: seedPayload( [
			{ uuid: 'shared', content: 'same', crdt: shared },
			{ uuid: 'diverged', content: 'local' },
			{ uuid: 'merged', content: 'same', crdt: other },
		] ),
		skipUuids: new Set( [ 'merged' ] ),
	} );

	assert.deepEqual( seeds, [] );
} );

test( 'planCrdtMerges accepts only version 1 documents with known roots', () => {
	const cases = [
		{
			label: 'a missing state root',
			base: () => {
				const doc = new Y.Doc();
				doc.getMap( 'document' ).set( 'blocks', new Y.Array() );
				return doc;
			},
		},
		{
			label: 'an unsupported state version',
			base: () => {
				const doc = baseDocWithBlock();
				doc.getMap( 'state' ).set( 'version', 2 );
				return doc;
			},
		},
		{
			label: 'an unknown root',
			base: () => {
				const doc = baseDocWithBlock();
				doc.getMap( 'unknown' ).set( 'value', true );
				return doc;
			},
		},
	];

	for ( const fixture of cases ) {
		const baseUpdate = Y.encodeStateAsUpdateV2( fixture.base() );
		const remote = branchWithBlock( baseUpdate, 'core/paragraph' );
		const local = branchWithBlock( baseUpdate, 'core/heading' );

		assert.deepEqual( planForDocs( remote, local ), [], fixture.label );
	}
} );

test( 'planCrdtMerges allows divergent derived content', () => {
	const base = baseDocWithBlock();
	base.getMap( 'document' ).set( 'content', new Y.Text( 'base' ) );
	const baseUpdate = Y.encodeStateAsUpdateV2( base );
	const remote = branchWithBlock( baseUpdate, 'core/paragraph', {
		content: 'remote content',
	} );
	const local = branchWithBlock( baseUpdate, 'core/heading', {
		content: 'local content',
	} );

	const plans = planForDocs( remote, local );
	assert.equal( plans.length, 1 );
	assert.deepEqual( plans[ 0 ].blocks.map( ( block ) => block.name ).sort(), [
		'core/heading',
		'core/paragraph',
	] );
} );

test( 'runManualSync writes every safe merged blob to both instances', async () => {
	const base = baseDocWithBlock();
	base.getMap( 'document' ).set( 'content', new Y.Text( 'base' ) );
	const baseUpdate = Y.encodeStateAsUpdateV2( base );
	const remoteBlob = serializeDoc(
		branchWithBlock( baseUpdate, 'core/paragraph', {
			content: 'remote content',
		} )
	);
	const localBlob = serializeDoc(
		branchWithBlock( baseUpdate, 'core/heading', {
			content: 'local content',
		} )
	);
	const calls = [];

	const fetchStub = async ( url, options = {} ) => {
		calls.push( { url, options } );
		if ( url.endsWith( '/sync/manifest' ) ) {
			return jsonResponse( {
				capabilities: [
					'snapshots',
					'crdt',
					'crdt-cas',
					'revision-ack',
				],
			} );
		}
		if ( url.endsWith( '/sync/snapshots/capture' ) ) {
			return jsonResponse( { snapshot_id: 'cap' } );
		}
		if ( url.endsWith( '/sync/snapshots' ) ) {
			return jsonResponse( { snapshot_id: 'stored' } );
		}
		if ( url.endsWith( '/sync/crdt' ) ) {
			return jsonResponse( { post_id: 1 } );
		}
		if ( url.endsWith( '/apply' ) ) {
			return jsonResponse( {
				result: { applied: 1, conflicts: [] },
			} );
		}
		// Download returns a snapshot whose document carries a blob.
		return jsonResponse( {
			payload: {
				entities: {
					documents: [
						{
							uuid: 'u1',
							content: url.startsWith( 'https://cloud.example' )
								? '<!-- core/paragraph -->'
								: '<!-- core/heading -->',
							crdt: url.startsWith( 'https://cloud.example' )
								? remoteBlob
								: localBlob,
						},
					],
				},
			},
		} );
	};

	const original = globalThis.fetch;
	globalThis.fetch = fetchStub;
	let result;
	try {
		result = await runManualSync( {
			localUrl: 'http://127.0.0.1:9402',
			remoteUrl: 'https://cloud.example',
			remoteCredentials: { username: 'e', applicationPassword: 'p' },
			serializeBlocks: serializeBlockNames,
		} );
	} finally {
		globalThis.fetch = original;
	}

	assert.equal( result.crdt_merges, 1 );
	assert.deepEqual( result.crdt_merged_uuids, [ 'u1' ] );
	const crdtCalls = calls.filter( ( call ) =>
		call.url.endsWith( '/sync/crdt' )
	);
	assert.equal( crdtCalls.length, 2 );
	assert.ok(
		crdtCalls.some( ( c ) => c.url.startsWith( 'http://127.0.0.1' ) )
	);
	assert.ok(
		crdtCalls.some( ( c ) => c.url.startsWith( 'https://cloud.example' ) )
	);
	for ( const call of crdtCalls ) {
		const body = JSON.parse( call.options.body );
		assert.equal( body.content, '<!-- core/heading,core/paragraph -->' );
		assert.match( body.expected_doc_hash, /^[a-f0-9]{64}$/ );
		assert.equal(
			body.expected_content_hash,
			sha256(
				call.url.startsWith( 'https://cloud.example' )
					? '<!-- core/paragraph -->'
					: '<!-- core/heading -->'
			)
		);
		assert.equal(
			docFromBlob( body.doc )
				.getMap( 'document' )
				.get( 'content' )
				.toString(),
			body.content
		);
	}

	const uploads = calls.filter( ( call ) =>
		call.url.endsWith( '/sync/snapshots' )
	);
	for ( const upload of uploads ) {
		const document = JSON.parse( upload.options.body ).payload.entities
			.documents[ 0 ];
		assert.equal( document.crdt, undefined );
		assert.equal( document.crdt_merge_available, true );
	}
} );

test( 'runManualSync does not save CRDT state that already matches', async () => {
	const doc = baseDocWithBlock();
	pushBlock( doc, 'core/paragraph' );
	doc.getMap( 'document' ).set(
		'content',
		new Y.Text( '<!-- core/paragraph -->' )
	);
	const blob = serializeDoc( doc );
	const blobWithDifferentDebugId = JSON.stringify( {
		...JSON.parse( blob ),
		updateId: 99,
	} );
	const calls = [];
	const fetchStub = async ( url, options = {} ) => {
		calls.push( { url, options } );
		if ( url.endsWith( '/sync/manifest' ) ) {
			return jsonResponse( {
				capabilities: [
					'snapshots',
					'crdt',
					'crdt-cas',
					'revision-ack',
				],
			} );
		}
		if ( url.endsWith( '/sync/snapshots/capture' ) ) {
			return jsonResponse( { snapshot_id: 'cap' } );
		}
		if ( url.endsWith( '/sync/snapshots' ) ) {
			return jsonResponse( { snapshot_id: 'stored' } );
		}
		if ( url.endsWith( '/apply' ) ) {
			return jsonResponse( { result: { applied: 0, conflicts: [] } } );
		}
		const remote = url.startsWith( 'https://cloud.example' );
		return jsonResponse( {
			payload: {
				entities: {
					documents: [
						{
							uuid: 'u1',
							content: '<!-- core/paragraph -->',
							crdt: remote ? blob : blobWithDifferentDebugId,
						},
					],
				},
			},
		} );
	};

	const original = globalThis.fetch;
	globalThis.fetch = fetchStub;
	try {
		for ( let attempt = 0; attempt < 2; attempt += 1 ) {
			const result = await runManualSync( {
				localUrl: 'http://127.0.0.1:9402',
				remoteUrl: 'https://cloud.example',
				remoteCredentials: {
					username: 'e',
					applicationPassword: 'p',
				},
				serializeBlocks: () => {
					throw new Error(
						'No-op CRDT state should not be serialized.'
					);
				},
			} );
			assert.equal( result.crdt_merges, 0 );
		}
	} finally {
		globalThis.fetch = original;
	}

	assert.equal(
		calls.filter( ( call ) => call.url.endsWith( '/sync/crdt' ) ).length,
		0
	);
} );

test( 'runManualSync reports apply errors from either instance', async () => {
	const baseUpdate = Y.encodeStateAsUpdateV2( baseDocWithBlock() );
	const remoteBlob = serializeDoc(
		branchWithBlock( baseUpdate, 'core/paragraph' )
	);
	const localBlob = serializeDoc(
		branchWithBlock( baseUpdate, 'core/heading' )
	);

	for ( const failingPeer of [ 'local', 'remote' ] ) {
		const calls = [];
		const fetchStub = async ( url, options = {} ) => {
			calls.push( { url, options } );
			if ( url.endsWith( '/sync/manifest' ) ) {
				return jsonResponse( {
					capabilities: [
						'snapshots',
						'crdt',
						'crdt-cas',
						'revision-ack',
					],
				} );
			}
			if ( url.endsWith( '/sync/snapshots/capture' ) ) {
				return jsonResponse( { snapshot_id: 'cap' } );
			}
			if ( url.endsWith( '/sync/snapshots' ) ) {
				return jsonResponse( { snapshot_id: 'stored' } );
			}
			if ( url.endsWith( '/apply' ) ) {
				const peer = url.startsWith( 'https://cloud.example' )
					? 'remote'
					: 'local';
				return jsonResponse( {
					result: {
						conflicts: [],
						errors:
							peer === failingPeer
								? [ { uuid: 'u1', message: 'Import failed.' } ]
								: [],
					},
				} );
			}

			const remote = url.startsWith( 'https://cloud.example' );
			return jsonResponse( {
				payload: {
					entities: {
						documents: [
							{
								uuid: 'u1',
								content: remote
									? '<!-- core/paragraph -->'
									: '<!-- core/heading -->',
								crdt: remote ? remoteBlob : localBlob,
							},
						],
					},
				},
			} );
		};

		const original = globalThis.fetch;
		globalThis.fetch = fetchStub;
		try {
			await assert.rejects(
				() =>
					runManualSync( {
						localUrl: 'http://127.0.0.1:9402',
						remoteUrl: 'https://cloud.example',
						remoteCredentials: {
							username: 'e',
							applicationPassword: 'p',
						},
						serializeBlocks: serializeBlockNames,
					} ),
				/Some changes couldn't be synced/i
			);
		} finally {
			globalThis.fetch = original;
		}

		assert.equal(
			calls.filter( ( call ) => call.url.endsWith( '/sync/crdt' ) )
				.length,
			0,
			failingPeer
		);
	}
} );

test( 'runManualSync saves an unaffected CRDT merge before reporting another import error', async () => {
	const baseUpdate = Y.encodeStateAsUpdateV2( baseDocWithBlock() );
	const remoteBlob = serializeDoc(
		branchWithBlock( baseUpdate, 'core/paragraph' )
	);
	const localBlob = serializeDoc(
		branchWithBlock( baseUpdate, 'core/heading' )
	);
	const calls = [];
	const fetchStub = async ( url, options = {} ) => {
		calls.push( { url, options } );
		if ( url.endsWith( '/sync/manifest' ) ) {
			return jsonResponse( {
				capabilities: [ 'snapshots', 'crdt-cas', 'revision-ack' ],
			} );
		}
		if ( url.endsWith( '/sync/snapshots/capture' ) ) {
			return jsonResponse( { snapshot_id: 'cap' } );
		}
		if ( url.endsWith( '/sync/snapshots' ) ) {
			return jsonResponse( { snapshot_id: 'stored' } );
		}
		if ( url.endsWith( '/sync/crdt' ) ) {
			return jsonResponse( { post_id: 1 } );
		}
		if ( url.endsWith( '/apply' ) ) {
			return jsonResponse( {
				result: {
					conflicts: [ { uuid: 'u1', action: 'merge_pending' } ],
					errors: [ { uuid: 'u2', message: 'Import failed.' } ],
				},
			} );
		}
		const remote = url.startsWith( 'https://cloud.example' );
		return jsonResponse( {
			payload: {
				entities: {
					documents: [
						{
							uuid: 'u1',
							content: remote
								? '<!-- core/paragraph -->'
								: '<!-- core/heading -->',
							crdt: remote ? remoteBlob : localBlob,
						},
					],
				},
			},
		} );
	};

	const original = globalThis.fetch;
	globalThis.fetch = fetchStub;
	try {
		await assert.rejects(
			() =>
				runManualSync( {
					localUrl: 'http://127.0.0.1:9402',
					remoteUrl: 'https://cloud.example',
					remoteCredentials: {
						username: 'e',
						applicationPassword: 'p',
					},
					serializeBlocks: serializeBlockNames,
				} ),
			/Some changes couldn't be synced/i
		);
	} finally {
		globalThis.fetch = original;
	}

	assert.equal(
		calls.filter( ( call ) => call.url.endsWith( '/sync/crdt' ) ).length,
		2
	);
} );

test( 'runManualSync rejects CRDT state stale against snapshot content', async () => {
	const baseUpdate = Y.encodeStateAsUpdateV2( baseDocWithBlock() );
	const blob = serializeDoc(
		branchWithBlock( baseUpdate, 'core/paragraph' )
	);
	const calls = [];
	const fetchStub = async ( url, options = {} ) => {
		calls.push( { url, options } );
		if ( url.endsWith( '/sync/manifest' ) ) {
			return jsonResponse( {
				capabilities: [
					'snapshots',
					'crdt',
					'crdt-cas',
					'revision-ack',
				],
			} );
		}
		if ( url.endsWith( '/sync/snapshots/capture' ) ) {
			return jsonResponse( { snapshot_id: 'cap' } );
		}
		if ( url.endsWith( '/sync/snapshots' ) ) {
			return jsonResponse( { snapshot_id: 'stored' } );
		}
		if ( url.endsWith( '/apply' ) ) {
			return jsonResponse( {
				result: {
					conflicts: [ { uuid: 'u1', action: 'copied' } ],
				},
			} );
		}
		return jsonResponse( {
			payload: {
				entities: {
					documents: [
						{
							uuid: 'u1',
							content: '<!-- canonical-out-of-band -->',
							crdt: blob,
						},
					],
				},
			},
		} );
	};

	const original = globalThis.fetch;
	globalThis.fetch = fetchStub;
	let result;
	try {
		result = await runManualSync( {
			localUrl: 'http://127.0.0.1:9402',
			remoteUrl: 'https://cloud.example',
			remoteCredentials: { username: 'e', applicationPassword: 'p' },
			serializeBlocks: serializeBlockNames,
		} );
	} finally {
		globalThis.fetch = original;
	}

	assert.equal( result.crdt_merges, 0 );
	assert.equal(
		calls.filter( ( call ) => call.url.endsWith( '/sync/crdt' ) ).length,
		0
	);
	for ( const upload of calls.filter( ( call ) =>
		call.url.endsWith( '/sync/snapshots' )
	) ) {
		const document = JSON.parse( upload.options.body ).payload.entities
			.documents[ 0 ];
		assert.equal( document.crdt, undefined );
		assert.equal( document.crdt_merge_available, undefined );
	}
} );

test( 'runManualSync never marks or saves CRDT content with a site-local link', async () => {
	const baseUpdate = Y.encodeStateAsUpdateV2( baseDocWithBlock() );
	const remoteBlob = serializeDoc(
		branchWithBlock( baseUpdate, 'core/paragraph', {
			attributes: {
				content: new Y.Text(
					'<a href="https://cloud.example/cortext/roadmap/">Remote note</a>'
				),
			},
		} )
	);
	const localBlob = serializeDoc(
		branchWithBlock( baseUpdate, 'core/heading', {
			attributes: { content: new Y.Text( 'Local heading' ) },
		} )
	);
	const calls = [];
	const fetchStub = async ( url, options = {} ) => {
		calls.push( { url, options } );
		if ( url.endsWith( '/sync/manifest' ) ) {
			return jsonResponse( {
				capabilities: [ 'snapshots', 'crdt-cas', 'revision-ack' ],
			} );
		}
		if ( url.endsWith( '/sync/snapshots/capture' ) ) {
			return jsonResponse( { snapshot_id: 'cap' } );
		}
		if ( url.endsWith( '/sync/snapshots' ) ) {
			return jsonResponse( { snapshot_id: 'stored' } );
		}
		if ( url.endsWith( '/apply' ) ) {
			return jsonResponse( {
				result: {
					conflicts: [ { uuid: 'u1', action: 'copied' } ],
				},
			} );
		}
		const remote = url.startsWith( 'https://cloud.example' );
		return jsonResponse( {
			payload: {
				entities: {
					documents: [
						{
							uuid: 'u1',
							title: 'Linked note',
							content: remote
								? '<!-- core/paragraph -->'
								: '<!-- core/heading -->',
							crdt: remote ? remoteBlob : localBlob,
						},
					],
				},
			},
		} );
	};

	const original = globalThis.fetch;
	globalThis.fetch = fetchStub;
	let result;
	try {
		result = await runManualSync( {
			localUrl: 'http://127.0.0.1:9402',
			remoteUrl: 'https://cloud.example',
			remoteCredentials: { username: 'e', applicationPassword: 'p' },
			serializeBlocks: serializeBlockNames,
		} );
	} finally {
		globalThis.fetch = original;
	}

	assert.equal( result.crdt_merges, 0 );
	assert.equal(
		calls.filter( ( call ) => call.url.endsWith( '/sync/crdt' ) ).length,
		0
	);
	for ( const upload of calls.filter( ( call ) =>
		call.url.endsWith( '/sync/snapshots' )
	) ) {
		const document = JSON.parse( upload.options.body ).payload.entities
			.documents[ 0 ];
		assert.equal( document.crdt, undefined );
		assert.equal( document.crdt_merge_available, undefined );
	}
} );

test( 'runManualSync reports a CRDT save rejected by either peer', async () => {
	const baseUpdate = Y.encodeStateAsUpdateV2( baseDocWithBlock() );
	const remoteBlob = serializeDoc(
		branchWithBlock( baseUpdate, 'core/paragraph' )
	);
	const localBlob = serializeDoc(
		branchWithBlock( baseUpdate, 'core/heading' )
	);
	const baseRevision = 'a'.repeat( 64 );
	const fieldRevision = 'b'.repeat( 64 );
	const callPaths = [];
	let crdtCalls = 0;
	let revisionAckCalls = 0;
	const fetchStub = async ( url, options = {} ) => {
		callPaths.push( url );
		if ( url.endsWith( '/sync/manifest' ) ) {
			return jsonResponse( {
				capabilities: [
					'snapshots',
					'crdt',
					'crdt-cas',
					'revision-ack',
				],
			} );
		}
		if ( url.endsWith( '/sync/snapshots/capture' ) ) {
			return jsonResponse( { snapshot_id: 'cap' } );
		}
		if ( url.endsWith( '/sync/snapshots' ) ) {
			return jsonResponse( { snapshot_id: 'stored' } );
		}
		if ( url.endsWith( '/apply' ) ) {
			return jsonResponse( {
				result: url.startsWith( 'http://127.0.0.1' )
					? {
							conflicts: [],
							kept: [ { uuid: 'field-1', type: 'field' } ],
					  }
					: {
							conflicts: [],
							accepted: [
								{
									uuid: 'field-1',
									type: 'field',
									rev: fieldRevision,
								},
							],
					  },
			} );
		}
		if ( url.endsWith( '/sync/crdt' ) ) {
			crdtCalls += 1;
			if ( url.startsWith( 'http://127.0.0.1' ) ) {
				return {
					ok: false,
					status: 409,
					statusText: 'Conflict',
					text: async () =>
						JSON.stringify( { message: 'Document changed.' } ),
				};
			}
			return jsonResponse( { post_id: 1 } );
		}
		if ( url.endsWith( '/sync/revisions/ack' ) ) {
			revisionAckCalls += 1;
			return jsonResponse( {
				acknowledged: JSON.parse( options.body ).revisions,
				stale: [],
				errors: [],
			} );
		}
		const remote = url.startsWith( 'https://cloud.example' );
		return jsonResponse( {
			payload: {
				entities: {
					fields: remote
						? []
						: [
								{
									uuid: 'field-1',
									type: 'field',
									base_rev: baseRevision,
									rev: fieldRevision,
								},
						  ],
					documents: [
						{
							uuid: 'u1',
							title: 'Project notes',
							content: remote
								? '<!-- core/paragraph -->'
								: '<!-- core/heading -->',
							crdt: remote ? remoteBlob : localBlob,
						},
					],
				},
			},
		} );
	};

	const original = globalThis.fetch;
	globalThis.fetch = fetchStub;
	try {
		await assert.rejects(
			() =>
				runManualSync( {
					localUrl: 'http://127.0.0.1:9402',
					remoteUrl: 'https://cloud.example',
					remoteCredentials: {
						username: 'e',
						applicationPassword: 'p',
					},
					serializeBlocks: serializeBlockNames,
				} ),
			/Cortext couldn't merge changes in Project notes/
		);
	} finally {
		globalThis.fetch = original;
	}
	assert.equal( crdtCalls, 2 );
	assert.equal( revisionAckCalls, 1 );
	const ackIndex = callPaths.findIndex( ( path ) =>
		path.endsWith( '/sync/revisions/ack' )
	);
	const lastApplyIndex = callPaths.reduce(
		( latest, path, index ) =>
			path.endsWith( '/apply' ) ? index : latest,
		-1
	);
	assert.ok( ackIndex > lastApplyIndex );
} );

test( 'runManualSync does not merge across non-content changes', async () => {
	const baseUpdate = Y.encodeStateAsUpdateV2( baseDocWithBlock() );
	const remoteBlob = serializeDoc(
		branchWithBlock( baseUpdate, 'core/paragraph' )
	);
	const localBlob = serializeDoc(
		branchWithBlock( baseUpdate, 'core/heading' )
	);
	const calls = [];
	const fetchStub = async ( url, options = {} ) => {
		calls.push( { url, options } );
		if ( url.endsWith( '/sync/manifest' ) ) {
			return jsonResponse( {
				capabilities: [
					'snapshots',
					'crdt',
					'crdt-cas',
					'revision-ack',
				],
			} );
		}
		if ( url.endsWith( '/sync/snapshots/capture' ) ) {
			return jsonResponse( { snapshot_id: 'cap' } );
		}
		if ( url.endsWith( '/sync/snapshots' ) ) {
			return jsonResponse( { snapshot_id: 'stored' } );
		}
		if ( url.endsWith( '/apply' ) ) {
			return jsonResponse( { result: { applied: 1, conflicts: [] } } );
		}
		const remote = url.startsWith( 'https://cloud.example' );
		return jsonResponse( {
			payload: {
				entities: {
					documents: [
						{
							uuid: 'u1',
							content: remote
								? '<!-- core/paragraph -->'
								: '<!-- core/heading -->',
							crdt: remote ? remoteBlob : localBlob,
							menu_order: remote ? 1 : 2,
						},
					],
				},
			},
		} );
	};

	const original = globalThis.fetch;
	globalThis.fetch = fetchStub;
	let result;
	try {
		result = await runManualSync( {
			localUrl: 'http://127.0.0.1:9402',
			remoteUrl: 'https://cloud.example',
			remoteCredentials: { username: 'e', applicationPassword: 'p' },
			serializeBlocks: serializeBlockNames,
		} );
	} finally {
		globalThis.fetch = original;
	}

	assert.equal( result.crdt_merges, 0 );
	assert.equal(
		calls.filter( ( call ) => call.url.endsWith( '/sync/crdt' ) ).length,
		0
	);
	for ( const upload of calls.filter( ( call ) =>
		call.url.endsWith( '/sync/snapshots' )
	) ) {
		const document = JSON.parse( upload.options.body ).payload.entities
			.documents[ 0 ];
		assert.equal( document.crdt_merge_available, undefined );
	}
} );

test( 'runManualSync times out while serializing merged blocks', async () => {
	const baseUpdate = Y.encodeStateAsUpdateV2( baseDocWithBlock() );
	const remoteBlob = serializeDoc(
		branchWithBlock( baseUpdate, 'core/paragraph' )
	);
	const localBlob = serializeDoc(
		branchWithBlock( baseUpdate, 'core/heading' )
	);
	const calls = [];
	const fetchStub = async ( url, options = {} ) => {
		calls.push( { url, options } );
		if ( url.endsWith( '/sync/manifest' ) ) {
			return jsonResponse( {
				capabilities: [
					'snapshots',
					'crdt',
					'crdt-cas',
					'revision-ack',
				],
			} );
		}
		if ( url.endsWith( '/sync/snapshots/capture' ) ) {
			return jsonResponse( { snapshot_id: 'cap' } );
		}
		if ( url.endsWith( '/sync/snapshots' ) ) {
			return jsonResponse( { snapshot_id: 'stored' } );
		}
		if ( url.endsWith( '/apply' ) ) {
			return jsonResponse( {
				result: {
					conflicts: [ { uuid: 'u1', action: 'merge_pending' } ],
				},
			} );
		}
		const remote = url.startsWith( 'https://cloud.example' );
		return jsonResponse( {
			payload: {
				entities: {
					documents: [
						{
							uuid: 'u1',
							content: remote
								? '<!-- core/paragraph -->'
								: '<!-- core/heading -->',
							crdt: remote ? remoteBlob : localBlob,
						},
					],
				},
			},
		} );
	};

	const original = globalThis.fetch;
	globalThis.fetch = fetchStub;
	let serializationCount = 0;
	try {
		await assert.rejects(
			() =>
				runManualSync( {
					localUrl: 'http://127.0.0.1:9402',
					remoteUrl: 'https://cloud.example',
					remoteCredentials: {
						username: 'e',
						applicationPassword: 'p',
					},
					requestTimeoutMs: 10,
					serializeBlocks: ( blocks ) => {
						serializationCount += 1;
						return serializationCount <= 2
							? serializeBlockNames( blocks )
							: new Promise( () => {} );
					},
				} ),
			( error ) =>
				error.code === 'CORTEXT_SYNC_TIMEOUT' &&
				/Preparing this document for sync timed out/.test(
					error.message
				)
		);
	} finally {
		globalThis.fetch = original;
	}
	assert.equal( serializationCount, 3 );
	assert.equal(
		calls.filter(
			( call ) =>
				call.url.endsWith( '/sync/snapshots' ) ||
				call.url.endsWith( '/apply' )
		).length,
		0
	);
} );

test( 'runManualSync skips the merge when the remote lacks the crdt capability', async () => {
	const calls = [];
	const fetchStub = async ( url, options = {} ) => {
		calls.push( { url, options } );
		if ( url.endsWith( '/sync/manifest' ) ) {
			return jsonResponse( {
				capabilities: url.startsWith( 'http://127.0.0.1' )
					? [ 'snapshots', 'crdt', 'revision-ack' ]
					: [ 'snapshots', 'revision-ack' ],
			} );
		}
		if ( url.endsWith( '/sync/snapshots/capture' ) ) {
			return jsonResponse( { snapshot_id: 'cap' } );
		}
		if ( url.endsWith( '/sync/snapshots' ) ) {
			return jsonResponse( { snapshot_id: 'stored' } );
		}
		if ( url.endsWith( '/apply' ) ) {
			return jsonResponse( {
				result: {
					conflicts: [ { uuid: 'u1', action: 'merge_pending' } ],
				},
			} );
		}
		return jsonResponse( {
			payload: { entities: { documents: [ { uuid: 'u1', crdt: 'x' } ] } },
		} );
	};

	const original = globalThis.fetch;
	globalThis.fetch = fetchStub;
	let result;
	try {
		result = await runManualSync( {
			localUrl: 'http://127.0.0.1:9402',
			remoteUrl: 'https://cloud.example',
			remoteCredentials: { username: 'e', applicationPassword: 'p' },
		} );
	} finally {
		globalThis.fetch = original;
	}

	assert.equal( result.crdt_merges, 0 );
	assert.deepEqual( result.crdt_merged_uuids, [] );
	assert.equal(
		calls.filter( ( call ) => call.url.endsWith( '/sync/crdt' ) ).length,
		0
	);
	const uploads = calls.filter( ( call ) =>
		call.url.endsWith( '/sync/snapshots' )
	);
	for ( const upload of uploads ) {
		const documents = JSON.parse( upload.options.body ).payload.entities
			.documents;
		assert.equal( documents[ 0 ].crdt, undefined );
	}
} );

test( 'payloadWithoutCrdt strips blobs and marks only mergeable documents', () => {
	const payload = {
		entities: {
			documents: [
				{ uuid: 'u1', crdt: 'blob-1', title: 'Mergeable' },
				{
					uuid: 'u2',
					crdt: 'blob-2',
					crdt_merge_available: true,
					title: 'Unsafe',
				},
			],
		},
	};
	const sanitized = payloadWithoutCrdt( payload, [ 'u1' ] );

	assert.equal( sanitized.entities.documents[ 0 ].crdt, undefined );
	assert.equal(
		sanitized.entities.documents[ 0 ].crdt_merge_available,
		true
	);
	assert.equal( sanitized.entities.documents[ 0 ].title, 'Mergeable' );
	assert.equal( sanitized.entities.documents[ 1 ].crdt, undefined );
	assert.equal(
		sanitized.entities.documents[ 1 ].crdt_merge_available,
		undefined
	);
	assert.equal( payload.entities.documents[ 0 ].crdt, 'blob-1' );
	assert.equal( payload.entities.documents[ 1 ].crdt, 'blob-2' );
	assert.equal( payload.entities.documents[ 1 ].crdt_merge_available, true );
} );

test( 'mergeableCrdtUuids returns only portable shared-base documents', () => {
	const baseUpdate = Y.encodeStateAsUpdateV2( baseDocWithBlock() );
	const remoteSafe = branchWithBlock( baseUpdate, 'core/paragraph' );
	const localSafe = branchWithBlock( baseUpdate, 'core/heading' );
	const remoteUnsafe = branchWithBlock( baseUpdate, 'core/image' );
	const localUnsafe = branchWithBlock( baseUpdate, 'core/paragraph' );

	assert.deepEqual(
		mergeableCrdtUuids(
			{
				entities: {
					documents: [
						{
							uuid: 'safe',
							content: 'remote',
							crdt: serializeDoc( remoteSafe ),
						},
						{
							uuid: 'unsafe',
							content: 'remote',
							crdt: serializeDoc( remoteUnsafe ),
						},
					],
				},
			},
			{
				entities: {
					documents: [
						{
							uuid: 'safe',
							content: 'local',
							crdt: serializeDoc( localSafe ),
						},
						{
							uuid: 'unsafe',
							content: 'local',
							crdt: serializeDoc( localUnsafe ),
						},
					],
				},
			}
		),
		[ 'safe' ]
	);
} );

test( 'mergeableCrdtUuids skips documents whose content already matches', () => {
	const shared = Y.encodeStateAsUpdateV2(
		branchWithBlock(
			Y.encodeStateAsUpdateV2( baseDocWithBlock() ),
			'core/paragraph'
		)
	);
	const remote = new Y.Doc();
	const local = new Y.Doc();
	Y.applyUpdateV2( remote, shared );
	Y.applyUpdateV2( local, shared );
	// Each site's editor wrote its own author into the shared history.
	remote.getMap( 'document' ).set( 'author', 7 );
	local.getMap( 'document' ).set( 'author', 1 );

	assert.deepEqual(
		mergeableCrdtUuids(
			seedPayload( [
				{ uuid: 'u1', content: 'same', crdt: serializeDoc( remote ) },
			] ),
			seedPayload( [
				{ uuid: 'u1', content: 'same', crdt: serializeDoc( local ) },
			] )
		),
		[]
	);
} );

test( 'contentOnlyCrdtUuids excludes non-content wire differences', () => {
	const shared = [ 'safe' ];
	const remote = {
		entities: {
			documents: [
				{ uuid: 'safe', content: 'remote', menu_order: 1, rev: 'r1' },
			],
		},
	};
	const local = {
		entities: {
			documents: [
				{ uuid: 'safe', content: 'local', menu_order: 2, rev: 'r2' },
			],
		},
	};

	assert.deepEqual( contentOnlyCrdtUuids( remote, local, shared ), [] );
	local.entities.documents[ 0 ].menu_order = 1;
	assert.deepEqual( contentOnlyCrdtUuids( remote, local, shared ), [
		'safe',
	] );
} );

test( 'manifestSupportsCrdt detects the capability', () => {
	assert.equal(
		manifestSupportsCrdt( {
			capabilities: [ 'snapshots', 'crdt', 'crdt-cas' ],
		} ),
		true
	);
	assert.equal(
		manifestSupportsCrdt( { capabilities: [ 'snapshots', 'crdt' ] } ),
		false
	);
	assert.equal( manifestSupportsCrdt( null ), false );
} );

test( 'manifestSupportsRevisionAck detects the capability', () => {
	assert.equal(
		manifestSupportsRevisionAck( {
			capabilities: [ 'snapshots', 'revision-ack' ],
		} ),
		true
	);
	assert.equal(
		manifestSupportsRevisionAck( { capabilities: [ 'snapshots' ] } ),
		false
	);
	assert.equal( manifestSupportsRevisionAck( null ), false );
} );

test( 'revisionAcknowledgements requires the peer to accept the exact captured revision', () => {
	const base = 'a'.repeat( 64 );
	const revision = 'b'.repeat( 64 );
	const payload = {
		entities: {
			documents: [
				{ uuid: 'u1', base_rev: base, rev: revision },
				{ uuid: 'u2', base_rev: base, rev: revision },
				{ uuid: 'u3', base_rev: '', rev: revision },
			],
		},
	};
	const peerApply = {
		result: {
			accepted: [
				{ uuid: 'u1', type: 'document', rev: revision },
				{ uuid: 'u2', type: 'document', rev: 'c'.repeat( 64 ) },
				{ uuid: 'u3', type: 'document', rev: revision },
				{ uuid: 'missing', type: 'document', rev: revision },
			],
		},
	};

	assert.deepEqual( revisionAcknowledgements( payload, peerApply ), [
		{
			uuid: 'u1',
			type: 'document',
			expected_base_rev: base,
			accepted_rev: revision,
		},
		{
			uuid: 'u3',
			type: 'document',
			expected_base_rev: '',
			accepted_rev: revision,
		},
	] );
} );

test( 'acknowledgeRevisions splits large workspaces into server-sized batches', async () => {
	const revisions = Array.from( { length: 1001 }, ( _, index ) => ( {
		uuid: `u${ index }`,
		type: 'document',
		expected_base_rev: 'a'.repeat( 64 ),
		accepted_rev: 'b'.repeat( 64 ),
	} ) );
	const batches = [];
	const original = globalThis.fetch;
	globalThis.fetch = async ( url, options ) => {
		assert.match( url, /\/sync\/revisions\/ack$/ );
		const body = JSON.parse( options.body );
		batches.push( body.revisions );
		return jsonResponse( {
			acknowledged: body.revisions,
			stale: [],
			errors: [],
		} );
	};

	let result;
	try {
		result = await acknowledgeRevisions(
			{ baseUrl: 'https://cloud.example', credentials: {} },
			revisions
		);
	} finally {
		globalThis.fetch = original;
	}

	assert.deepEqual(
		batches.map( ( batch ) => batch.length ),
		[ 1000, 1 ]
	);
	assert.equal( result.acknowledged.length, 1001 );
} );
