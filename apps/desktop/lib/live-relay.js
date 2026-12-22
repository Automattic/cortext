const encoding = require( 'lib0/encoding' );
const decoding = require( 'lib0/decoding' );

const { Y } = require( './crdt-merge' );

// Live editing between this app and its paired site.
//
// Both sites run Gutenberg's collaboration rooms (`/wp-sync/v1/updates`).
// For a document open here, the relay joins the local and the remote room as
// one more client of each and passes Yjs updates across. Cortext documents
// share only their content in collaboration, so an update carries no
// site-local IDs. The relay still checks every update before passing it on:
// anything that touches more than content stops live editing for that
// document, and the regular sync takes over.

const POLL_INTERVAL_MS = 1000;
const SETTLING_POLLS = 3;
const MAX_FAILED_POLLS = 5;
const SHARED_KEYS = new Set( [ 'blocks', 'content', 'title', 'excerpt' ] );
const RECORD_MAP = 'document';
const STATE_MAP = 'state';
const MESSAGE_SYNC_STEP1 = 0;
const MESSAGE_SYNC_STEP2 = 1;
const ORIGIN_ROOM = 'cortext-relay-room';
const ORIGIN_MIRROR = 'cortext-relay-mirror';

const toBase64 = ( bytes ) => Buffer.from( bytes ).toString( 'base64' );
const fromBase64 = ( data ) => new Uint8Array( Buffer.from( data, 'base64' ) );

const COLLECTION_ROOM = 'postType/crtxt_document';

function roomName( postId ) {
	return `${ COLLECTION_ROOM }:${ postId }`;
}

// How the relay shows up among an editor's collaborators. Gutenberg only
// sends an editor's updates once its first room has another collaborator in
// it, so the relay has to be present for live editing to start at all.
function presence( name ) {
	return {
		collaboratorInfo: {
			avatar_urls: {},
			browserType: 'Cortext',
			enteredAt: Date.now(),
			id: 0,
			name,
			slug: 'cortext-sync',
		},
	};
}

function syncStep1( doc ) {
	const encoder = encoding.createEncoder();
	encoding.writeVarUint( encoder, MESSAGE_SYNC_STEP1 );
	encoding.writeVarUint8Array( encoder, Y.encodeStateVector( doc ) );
	return {
		type: 'sync_step1',
		data: toBase64( encoding.toUint8Array( encoder ) ),
	};
}

// Answers another client's state vector with what it misses.
function syncStep2For( doc, step1 ) {
	const decoder = decoding.createDecoder( step1 );
	if ( decoding.readVarUint( decoder ) !== MESSAGE_SYNC_STEP1 ) {
		return null;
	}
	const encoder = encoding.createEncoder();
	encoding.writeVarUint( encoder, MESSAGE_SYNC_STEP2 );
	encoding.writeVarUint8Array(
		encoder,
		Y.encodeStateAsUpdate( doc, decoding.readVarUint8Array( decoder ) )
	);
	return {
		type: 'sync_step2',
		data: toBase64( encoding.toUint8Array( encoder ) ),
	};
}

function readSyncStep2( data ) {
	const decoder = decoding.createDecoder( data );
	return decoding.readVarUint( decoder ) === MESSAGE_SYNC_STEP2
		? decoding.readVarUint8Array( decoder )
		: null;
}

// The record field a changed Yjs type belongs to: a key of the root
// `document` map, or the name of another root.
function changedFields( doc, transaction ) {
	const record = doc.getMap( RECORD_MAP );
	const fields = new Set();
	for ( const [ type, keys ] of transaction.changed ) {
		if ( type === record ) {
			for ( const key of keys ) {
				fields.add( key );
			}
			continue;
		}
		let item = type._item;
		while ( item && item.parent !== record ) {
			item = item.parent?._item;
		}
		if ( item ) {
			fields.add( item.parentSub );
		} else if ( type !== doc.getMap( STATE_MAP ) ) {
			fields.add( '(unknown root)' );
		}
	}
	return fields;
}

// Declares Gutenberg's roots before any update lands. Yjs otherwise keeps a
// placeholder type for a root until someone asks for it by type, and swaps it
// out later, which would hide which field an update changed.
function newDoc() {
	const doc = new Y.Doc();
	doc.getMap( RECORD_MAP );
	doc.getMap( STATE_MAP );
	return doc;
}

function createSide( target, postId, name ) {
	const doc = newDoc();
	return {
		target,
		room: roomName( postId ),
		presence: presence( name ),
		doc,
		cursor: 0,
		collectionCursor: 0,
		joined: false,
		outbox: [ syncStep1( doc ) ],
		held: [],
	};
}

/**
 * Relays one document's live edits between the local and the remote site.
 *
 * @param {Object}   options
 * @param {Object}   options.local        `{ baseUrl, headers }` of this app's site.
 * @param {Object}   options.remote       `{ baseUrl, credentials }` of the paired site.
 * @param {number}   options.localPostId  Document ID on this app's site.
 * @param {number}   options.remotePostId Document ID on the paired site.
 * @param {Function} options.request      `( baseUrl, path, options ) => Promise<data>`.
 * @param {Function} options.isPortable   Whether blocks JSON holds no site-local IDs.
 * @param {string}   options.localName    Who the relay stands for on this app's site.
 * @param {string}   options.remoteName   Who the relay stands for on the paired site.
 * @param {Function} options.onStop       Called with a reason when the relay stops itself.
 * @param {number}   [options.intervalMs] Time between polls.
 * @return {{ start: Function, stop: Function, pollOnce: Function }} Relay.
 */
function createLiveRelay( {
	local,
	remote,
	localPostId,
	remotePostId,
	request,
	isPortable = () => true,
	localName = 'Cortext',
	remoteName = 'Cortext desktop',
	onStop = () => {},
	intervalMs = POLL_INTERVAL_MS,
} ) {
	const sides = {
		local: createSide( local, localPostId, localName ),
		remote: createSide( remote, remotePostId, remoteName ),
	};
	let timer = null;
	let stopped = false;
	let live = false;
	let settlingPolls = SETTLING_POLLS;
	let failedPolls = 0;

	function stop( reason ) {
		if ( stopped ) {
			return;
		}
		stopped = true;
		clearTimeout( timer );
		for ( const side of Object.values( sides ) ) {
			side.doc.destroy();
		}
		if ( reason ) {
			onStop( reason );
		}
	}

	// Applies an update from a room to one side's copy. Returns false while it
	// waits for updates it depends on.
	function applyFromRoom( side, update, applyUpdate ) {
		applyUpdate( side.doc, update, ORIGIN_ROOM );
		return ! ( side.doc.store.pendingStructs || side.doc.store.pendingDs );
	}

	// What an update would do to the other side's copy: the fields it would
	// change there, whether part of it would wait for history that side lacks,
	// and the blocks it would leave.
	function trial( to, update ) {
		const scratch = newDoc();
		Y.applyUpdateV2( scratch, Y.encodeStateAsUpdateV2( to.doc ) );
		let fields = new Set();
		let adds = false;
		scratch.on( 'afterTransaction', ( transaction ) => {
			fields = new Set( [
				...fields,
				...changedFields( scratch, transaction ),
			] );
			adds =
				adds ||
				transaction.deleteSet.clients.size > 0 ||
				[ ...transaction.afterState ].some(
					( [ client, clock ] ) =>
						transaction.beforeState.get( client ) !== clock
				);
		} );
		Y.applyUpdateV2( scratch, update, ORIGIN_ROOM );
		const result = {
			adds,
			fields,
			incomplete: Boolean(
				scratch.store.pendingStructs || scratch.store.pendingDs
			),
			blocks:
				scratch.getMap( RECORD_MAP ).get( 'blocks' )?.toJSON() ?? [],
		};
		scratch.destroy();
		return result;
	}

	// Sends an update to the other side only when it is safe there: it changes
	// nothing but content, every part of it can be applied, and the content
	// holds nothing that points at one site only. Anything else stops live
	// editing for this document instead of leaving the other side half edited.
	function transfer( to, update ) {
		const { adds, fields, incomplete, blocks } = trial( to, update );
		if ( ! adds && ! incomplete ) {
			return;
		}
		const unshared = [ ...fields ].filter(
			( key ) => ! SHARED_KEYS.has( key )
		);
		if ( unshared.length > 0 ) {
			stop(
				`An edit changed ${ unshared.join(
					', '
				) }, which never travels live.`
			);
			return;
		}
		if ( incomplete ) {
			stop(
				"The two sites' editing histories for this document differ. The next sync brings them together."
			);
			return;
		}
		if ( fields.has( 'blocks' ) && ! isPortable( blocks ) ) {
			stop(
				'An edit added a block that points at something on one site only.'
			);
			return;
		}
		Y.applyUpdateV2( to.doc, update, ORIGIN_MIRROR );
		to.outbox.push( { type: 'update', data: toBase64( update ) } );
	}

	function forward( from, to, update ) {
		from.held.push( update );
		if ( ! applyFromRoom( from, update, Y.applyUpdateV2 ) ) {
			return;
		}
		const held = Y.mergeUpdatesV2( from.held );
		from.held = [];
		transfer( to, held );
	}

	// Once both copies hold their room's state, each side gets what it lacks
	// from the other, so live updates never refer to history one side misses.
	function converge() {
		for ( const [ from, to ] of [
			[ sides.local, sides.remote ],
			[ sides.remote, sides.local ],
		] ) {
			if ( stopped ) {
				return;
			}
			transfer(
				to,
				Y.encodeStateAsUpdateV2(
					from.doc,
					Y.encodeStateVector( to.doc )
				)
			);
		}
	}

	function receive( side, other, updates ) {
		for ( const { type, data } of updates ) {
			if ( stopped ) {
				return;
			}
			const bytes = fromBase64( data );
			if ( type === 'sync_step1' ) {
				const answer = syncStep2For( side.doc, bytes );
				if ( answer ) {
					side.outbox.push( answer );
				}
			} else if ( ! live ) {
				// The room's state so far. Converging carries what the other
				// side lacks once both copies are complete.
				if ( type === 'sync_step2' ) {
					const update = readSyncStep2( bytes );
					if ( update ) {
						applyFromRoom( side, update, Y.applyUpdate );
					}
				} else {
					applyFromRoom( side, bytes, Y.applyUpdateV2 );
				}
			} else if ( type === 'sync_step2' ) {
				// Another client's full state can carry history the other side
				// lacks; only what is new travels.
				const update = readSyncStep2( bytes );
				if ( update ) {
					forward(
						side,
						other,
						Y.convertUpdateFormatV1ToV2( update )
					);
				}
			} else if ( type === 'update' || type === 'compaction' ) {
				forward( side, other, bytes );
			}
		}
	}

	async function poll( side, other ) {
		const updates = side.outbox;
		side.outbox = [];
		let response;
		try {
			response = await request(
				side.target.baseUrl,
				'/wp-sync/v1/updates',
				{
					method: 'POST',
					credentials: side.target.credentials,
					headers: side.target.headers,
					body: {
						rooms: [
							{
								room: side.room,
								client_id: side.doc.clientID,
								after: side.cursor,
								awareness: side.presence,
								updates,
							},
							{
								room: COLLECTION_ROOM,
								client_id: side.doc.clientID,
								after: side.collectionCursor,
								awareness: side.presence,
								updates: [],
							},
						],
					},
				}
			);
		} catch ( error ) {
			side.outbox = [ ...updates, ...side.outbox ];
			throw error;
		}
		const room = response?.rooms?.find(
			( entry ) => entry.room === side.room
		);
		const collection = response?.rooms?.find(
			( entry ) => entry.room === COLLECTION_ROOM
		);
		side.collectionCursor = collection?.end_cursor ?? side.collectionCursor;
		if ( ! room ) {
			return;
		}
		receive( side, other, room.updates || [] );
		side.cursor = room.end_cursor ?? side.cursor;
		side.joined = true;
		// The client with the lowest ID keeps the room small. The relay's copy
		// holds everything the room does.
		if ( room.should_compact && ! stopped ) {
			side.outbox.push( {
				type: 'compaction',
				data: toBase64( Y.encodeStateAsUpdateV2( side.doc ) ),
			} );
		}
	}

	async function pollOnce() {
		if ( stopped ) {
			return;
		}
		await Promise.all( [
			poll( sides.local, sides.remote ),
			poll( sides.remote, sides.local ),
		] );
		// Other clients answer the relay's first request with their state on
		// a later poll, so it waits a few polls before converging.
		if (
			! live &&
			! stopped &&
			sides.local.joined &&
			sides.remote.joined
		) {
			settlingPolls -= 1;
			if ( settlingPolls <= 0 ) {
				converge();
				live = ! stopped;
			}
		}
	}

	function schedule() {
		if ( stopped ) {
			return;
		}
		timer = setTimeout( async () => {
			try {
				await pollOnce();
				failedPolls = 0;
			} catch ( error ) {
				// A missed poll retries; rooms keep updates until then. A site
				// that keeps failing, like one without collaboration, ends it.
				failedPolls += 1;
				if ( failedPolls >= MAX_FAILED_POLLS ) {
					stop(
						`A site stopped answering: ${ error?.message || error }`
					);
					return;
				}
			}
			schedule();
		}, intervalMs );
		timer.unref?.();
	}

	return {
		start: schedule,
		stop: () => stop( null ),
		pollOnce,
		isLive: () => live,
	};
}

module.exports = { createLiveRelay, changedFields, SHARED_KEYS };
