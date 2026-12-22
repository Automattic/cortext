const { createHash } = require( 'node:crypto' );
const { isIP } = require( 'node:net' );
const { isDeepStrictEqual } = require( 'node:util' );

const {
	Y,
	mergeCrdtBlobs,
	docFromBlob,
	blobWithContent,
} = require( './crdt-merge' );
const { normalizeRemoteUrl } = require( './remote-url' );

const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
// Snapshot requests carry the whole workspace, media included, so their
// duration grows with it.
const SNAPSHOT_REQUEST_TIMEOUT_MS = 5 * 60_000;
const SUPPORTED_CRDT_DOC_VERSION = 1;
const REVISION_ACK_BATCH_SIZE = 1000;

// Only blocks whose saved form is independent of site-local post, field, media,
// pattern, and template IDs can share one merged CRDT across two WordPress
// instances. Unknown blocks are rejected so newly introduced references fail
// closed until their portability is reviewed.
// Raw core/html stays out because a denylist cannot cover every URL-bearing
// markup context.
const SITE_NEUTRAL_BLOCKS = new Set( [
	'core/paragraph',
	'core/heading',
	'core/list',
	'core/list-item',
	'core/quote',
	'core/pullquote',
	'core/verse',
	'core/code',
	'core/preformatted',
	'core/math',
	'core/footnotes',
	'core/details',
	'core/post-title',
	'core/columns',
	'core/column',
	'core/group',
	'core/separator',
	'core/spacer',
	'core/button',
	'core/buttons',
	'core/accordion',
	'core/accordion-item',
	'core/accordion-heading',
	'core/accordion-panel',
	'core/social-link',
	'core/social-links',
	'core/table',
	'core/embed',
	'core/table-of-contents',
	'core/icon',
	'core/post-date',
	'core/post-time-to-read',
	'cortext/document-icon',
	'cortext/document-cover',
	'cortext/document-properties',
] );

function trimTrailingSlash( value ) {
	return String( value || '' ).replace( /\/+$/, '' );
}

function authHeader( credentials = {} ) {
	const username = credentials.username || '';
	const password = credentials.applicationPassword || '';
	if ( ! username || ! password ) {
		return {};
	}
	return {
		Authorization: `Basic ${ Buffer.from(
			`${ username }:${ password }`
		).toString( 'base64' ) }`,
	};
}

function syncTimeoutError( timeoutMs, operation = 'Sync request' ) {
	const error = new Error(
		`${ operation } timed out after ${ timeoutMs } ms.`
	);
	error.code = 'CORTEXT_SYNC_TIMEOUT';
	return error;
}

async function withTimeout(
	callback,
	timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
	operation = 'Sync request'
) {
	const duration = timeoutMs || DEFAULT_REQUEST_TIMEOUT_MS;
	let timer;

	try {
		return await Promise.race( [
			Promise.resolve().then( callback ),
			new Promise( ( resolve, reject ) => {
				timer = setTimeout(
					() => reject( syncTimeoutError( duration, operation ) ),
					duration
				);
				timer.unref?.();
			} ),
		] );
	} finally {
		clearTimeout( timer );
	}
}

async function requestJson( baseUrl, path, options = {} ) {
	const timeoutMs = options.timeoutMs || DEFAULT_REQUEST_TIMEOUT_MS;
	const controller = new AbortController();
	let timedOut = false;
	const timer = setTimeout( () => {
		timedOut = true;
		controller.abort();
	}, timeoutMs );
	timer.unref?.();

	try {
		const response = await fetch(
			`${ trimTrailingSlash( baseUrl ) }/wp-json${ path }`,
			{
				signal: controller.signal,
				redirect: 'error',
				method: options.method || 'GET',
				headers: {
					Accept: 'application/json',
					...( options.body
						? { 'Content-Type': 'application/json' }
						: {} ),
					...authHeader( options.credentials ),
					...options.headers,
				},
				body: options.body ? JSON.stringify( options.body ) : undefined,
			}
		);

		const text = await response.text();
		let data = null;
		try {
			data = text ? JSON.parse( text ) : null;
		} catch ( parseError ) {
			const reason = "The site didn't answer with Cortext data.";
			const error = new Error(
				response.ok
					? reason
					: `Sync request failed: ${ response.status } ${ response.statusText }. ${ reason }`,
				{ cause: parseError }
			);
			error.status = response.status;
			throw error;
		}
		if ( ! response.ok ) {
			const message =
				data?.message ||
				`Sync request failed: ${ response.status } ${ response.statusText }`;
			const error = new Error( message );
			error.status = response.status;
			error.response = data;
			throw error;
		}
		return data;
	} catch ( error ) {
		if ( timedOut ) {
			throw syncTimeoutError( timeoutMs );
		}
		throw error;
	} finally {
		clearTimeout( timer );
	}
}

function snapshotTimeout( target ) {
	return target.timeoutMs || SNAPSHOT_REQUEST_TIMEOUT_MS;
}

async function captureSnapshot( target ) {
	return requestJson( target.baseUrl, '/cortext/v1/sync/snapshots/capture', {
		method: 'POST',
		credentials: target.credentials,
		headers: target.headers,
		timeoutMs: snapshotTimeout( target ),
	} );
}

async function downloadSnapshot( target, snapshotId ) {
	return requestJson(
		target.baseUrl,
		`/cortext/v1/sync/snapshots/${ encodeURIComponent( snapshotId ) }`,
		{
			credentials: target.credentials,
			headers: target.headers,
			timeoutMs: snapshotTimeout( target ),
		}
	);
}

async function uploadSnapshot( target, payload ) {
	return requestJson( target.baseUrl, '/cortext/v1/sync/snapshots', {
		method: 'POST',
		credentials: target.credentials,
		headers: target.headers,
		body: { payload },
		timeoutMs: snapshotTimeout( target ),
	} );
}

async function applySnapshot( target, snapshotId ) {
	return requestJson(
		target.baseUrl,
		`/cortext/v1/sync/snapshots/${ encodeURIComponent(
			snapshotId
		) }/apply`,
		{
			method: 'POST',
			credentials: target.credentials,
			headers: target.headers,
			timeoutMs: snapshotTimeout( target ),
		}
	);
}

// Copies media files one request at a time, ahead of the snapshot that
// references them, so no single request carries every file. The target says
// which files it lacks or holds with different bytes; oversized files never
// transfer, and the target reports them when a document needs one.
async function transferMedia( source, target, sourcePayload ) {
	const result = { accepted: [], conflicts: [], errors: [] };
	const candidates = ( sourcePayload?.entities?.media || [] )
		.filter( ( media ) => media?.uuid && media.sha256 && ! media.oversized )
		.map( ( { uuid, sha256: hash } ) => ( { uuid, sha256: hash } ) );
	if ( candidates.length === 0 ) {
		return { result };
	}
	const { needed } = await requestJson(
		target.baseUrl,
		'/cortext/v1/sync/media/status',
		{
			method: 'POST',
			credentials: target.credentials,
			headers: target.headers,
			body: { media: candidates },
			timeoutMs: snapshotTimeout( target ),
		}
	);
	for ( const uuid of needed || [] ) {
		try {
			const { media } = await requestJson(
				source.baseUrl,
				`/cortext/v1/sync/media/${ encodeURIComponent( uuid ) }`,
				{
					credentials: source.credentials,
					headers: source.headers,
					timeoutMs: snapshotTimeout( source ),
				}
			);
			const applied = await requestJson(
				target.baseUrl,
				'/cortext/v1/sync/media',
				{
					method: 'POST',
					credentials: target.credentials,
					headers: target.headers,
					body: { media },
					timeoutMs: snapshotTimeout( target ),
				}
			);
			for ( const key of Object.keys( result ) ) {
				result[ key ].push( ...( applied?.result?.[ key ] || [] ) );
			}
		} catch ( error ) {
			// A file that can't travel leaves only the documents that use it
			// unsynced. The snapshot import names them.
			result.errors.push( {
				uuid,
				code: error?.code || 'cortext_sync_media_transfer_failed',
				message:
					error?.message || "This media file couldn't be copied.",
			} );
		}
	}
	return { result };
}

function sha256( value ) {
	return createHash( 'sha256' ).update( value ).digest( 'hex' );
}

async function saveCrdt(
	target,
	uuid,
	doc,
	content,
	expectedDoc,
	expectedContent
) {
	return requestJson( target.baseUrl, '/cortext/v1/sync/crdt', {
		method: 'POST',
		credentials: target.credentials,
		headers: target.headers,
		body: {
			uuid,
			doc,
			content,
			expected_doc_hash: sha256( expectedDoc ),
			expected_content_hash: sha256( expectedContent ),
		},
		timeoutMs: target.timeoutMs,
	} );
}

async function acknowledgeRevisions( target, revisions ) {
	const combined = { acknowledged: [], stale: [], errors: [] };
	for (
		let offset = 0;
		offset < revisions.length;
		offset += REVISION_ACK_BATCH_SIZE
	) {
		const response = await requestJson(
			target.baseUrl,
			'/cortext/v1/sync/revisions/ack',
			{
				method: 'POST',
				credentials: target.credentials,
				headers: target.headers,
				body: {
					revisions: revisions.slice(
						offset,
						offset + REVISION_ACK_BATCH_SIZE
					),
				},
				timeoutMs: target.timeoutMs,
			}
		);
		for ( const key of Object.keys( combined ) ) {
			combined[ key ].push( ...( response?.[ key ] || [] ) );
		}
	}
	return combined;
}

async function getManifest( target ) {
	return requestJson( target.baseUrl, '/cortext/v1/sync/manifest', {
		credentials: target.credentials,
		headers: target.headers,
		timeoutMs: target.timeoutMs,
	} );
}

// Whether a manifest advertises CRDT content merging. Older or non-RTC
// instances omit the capability, so the merge step is skipped for them.
function manifestSupportsCrdt( manifest ) {
	return (
		Array.isArray( manifest?.capabilities ) &&
		manifest.capabilities.includes( 'crdt-cas' )
	);
}

function manifestSupportsRevisionAck( manifest ) {
	return (
		Array.isArray( manifest?.capabilities ) &&
		manifest.capabilities.includes( 'revision-ack' )
	);
}

function crdtBlobByUuid( payload, uuid ) {
	return documentByUuid( payload, uuid )?.crdt || '';
}

function documentByUuid( payload, uuid ) {
	const documents = payload?.entities?.documents || [];
	return documents.find( ( entity ) => entity && entity.uuid === uuid );
}

function documentLabel( remoteDocument, localDocument, uuid ) {
	return (
		String( remoteDocument?.title || localDocument?.title || '' ).trim() ||
		uuid
	);
}

function isSiteLocalReferenceKey( key ) {
	return (
		/^(?:id|ids|ref|refs)$/i.test( key ) ||
		/^(?:post|page|document|collection|row|field|media|attachment)(?:id|ids|ref|refs)$/i.test(
			key
		) ||
		/(?:Id|Ids|ID|IDs|Ref|Refs)$/.test( key ) ||
		/(?:^|[_-])(?:id|ids|ref|refs)$/i.test( key ) ||
		key === 'backgroundImage' ||
		key === 'bindings'
	);
}

function isUrlReferenceKey( key ) {
	return (
		/^(?:urls?|hrefs?|srcs?|srcset|links?|permalink|uri|action|formaction|poster|cite|data)$/i.test(
			key
		) || /(?:URLs?|Urls?|Hrefs?|Srcs?)$/.test( key )
	);
}

function decodeReferenceString( value ) {
	let decoded = String( value );
	for ( let pass = 0; pass < 3; pass += 1 ) {
		const next = decoded
			.replace( /\\([0-9a-f]{1,6})(?:\s)?/gi, ( match, hex ) => {
				const codePoint = Number.parseInt( hex, 16 );
				return codePoint <= 0x10ffff
					? String.fromCodePoint( codePoint )
					: match;
			} )
			.replace( /\\(["'\\/])/g, '$1' )
			.replace( /\\u([0-9a-f]{4})/gi, ( match, hex ) =>
				String.fromCodePoint( Number.parseInt( hex, 16 ) )
			)
			.replace( /\\x([0-9a-f]{2})/gi, ( match, hex ) =>
				String.fromCodePoint( Number.parseInt( hex, 16 ) )
			)
			.replace( /&#(?:x([0-9a-f]+)|(\d+));?/gi, ( match, hex, dec ) => {
				const codePoint = Number.parseInt( hex || dec, hex ? 16 : 10 );
				return Number.isSafeInteger( codePoint ) &&
					codePoint <= 0x10ffff
					? String.fromCodePoint( codePoint )
					: match;
			} )
			.replace(
				/&(amp|quot|apos|colon|sol|lpar|rpar);/gi,
				( match, name ) =>
					( {
						amp: '&',
						quot: '"',
						apos: "'",
						colon: ':',
						sol: '/',
						lpar: '(',
						rpar: ')',
					} )[ name.toLowerCase() ] || match
			)
			.replace( /(?:%[0-9a-f]{2})+/gi, ( encoded ) => {
				try {
					return decodeURIComponent( encoded );
				} catch {
					return encoded;
				}
			} );
		if ( next === decoded ) {
			break;
		}
		decoded = next;
	}
	return decoded;
}

function normalizedHostname( hostname ) {
	return String( hostname )
		.toLowerCase()
		.replace( /^\[|\]$/g, '' )
		.replace( /\.$/, '' );
}

function canonicalOrigin( url ) {
	const hostname = normalizedHostname( url.hostname );
	const host = isIP( hostname ) === 6 ? `[${ hostname }]` : hostname;
	return `${ url.protocol.toLowerCase() }//${ host }${
		url.port ? `:${ url.port }` : ''
	}`;
}

function normalizedSiteLocations( locations ) {
	const normalized = {
		origins: new Set(),
		hostnames: new Set(),
	};
	for ( const value of locations || [] ) {
		try {
			const url = new URL( value );
			normalized.origins.add( canonicalOrigin( url ) );
			normalized.hostnames.add( normalizedHostname( url.hostname ) );
		} catch {
			// An invalid origin cannot make a block safer.
		}
	}
	return normalized;
}

function isInstallationLocalHostname( hostname ) {
	const host = normalizedHostname( hostname );
	const ipVersion = isIP( host );
	if (
		host === 'localhost' ||
		( ipVersion === 0 && ! host.includes( '.' ) ) ||
		host.endsWith( '.localhost' ) ||
		host.endsWith( '.local' ) ||
		host.endsWith( '.localdomain' ) ||
		host.endsWith( '.internal' ) ||
		host.endsWith( '.lan' ) ||
		host.endsWith( '.home' )
	) {
		return true;
	}

	if ( ipVersion === 4 ) {
		const [ first, second ] = host.split( '.' ).map( Number );
		return (
			first === 0 ||
			first === 10 ||
			first === 127 ||
			( first === 100 && second >= 64 && second <= 127 ) ||
			( first === 169 && second === 254 ) ||
			( first === 172 && second >= 16 && second <= 31 ) ||
			( first === 192 && second === 168 ) ||
			( first === 198 && ( second === 18 || second === 19 ) ) ||
			first >= 224
		);
	}

	if ( ipVersion === 6 ) {
		if (
			host === '::' ||
			host === '::1' ||
			/^(?:fc|fd)/i.test( host ) ||
			/^fe[89a-f]/i.test( host ) ||
			/^ff/i.test( host )
		) {
			return true;
		}
		const mappedIpv4 = host.match(
			/^::(?:ffff:)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i
		);
		if ( mappedIpv4 ) {
			const high = Number.parseInt( mappedIpv4[ 1 ], 16 );
			const low = Number.parseInt( mappedIpv4[ 2 ], 16 );
			return isInstallationLocalHostname(
				`${ high >> 8 }.${ high & 0xff }.${ low >> 8 }.${ low & 0xff }`
			);
		}
		return false;
	}

	return false;
}

function urlCarriesLocalObjectReference( url ) {
	const decoded = decodeReferenceString(
		`${ url.pathname }${ url.search }${ url.hash }`
	);
	if (
		/\/cortext(?:\/|$)/i.test( url.pathname ) ||
		/\/(?:wp-json\/wp\/v2\/)?(?:crtxt_documents|crtxt_fields)\/\d+\b/i.test(
			decoded
		)
	) {
		return true;
	}
	if (
		url.searchParams.has( 'crtxt_document' ) ||
		url.searchParams.has( 'crtxt_field' )
	) {
		return true;
	}
	return [ 'crtxt_document', 'crtxt_field' ].includes(
		String( url.searchParams.get( 'post_type' ) || '' ).toLowerCase()
	);
}

function isInstallationDependentUrl( rawValue, siteLocations, fromAttribute ) {
	const value = decodeReferenceString( rawValue ).trim();
	if ( ! value || value.startsWith( '#' ) ) {
		return false;
	}
	if (
		( value.startsWith( '/' ) && ! value.startsWith( '//' ) ) ||
		value.startsWith( './' ) ||
		value.startsWith( '../' ) ||
		value.startsWith( '?' )
	) {
		return true;
	}

	let url;
	try {
		url = new URL( value.startsWith( '//' ) ? `https:${ value }` : value );
	} catch {
		// A URL-bearing HTML attribute without a scheme is relative to the site.
		return Boolean( fromAttribute );
	}

	const protocol = url.protocol.toLowerCase();
	if ( [ 'http:', 'https:', 'ws:', 'wss:' ].includes( protocol ) ) {
		return (
			isInstallationLocalHostname( url.hostname ) ||
			siteLocations.origins.has( canonicalOrigin( url ) ) ||
			siteLocations.hostnames.has( normalizedHostname( url.hostname ) ) ||
			urlCarriesLocalObjectReference( url )
		);
	}
	if ( [ 'mailto:', 'tel:', 'sms:' ].includes( protocol ) ) {
		return false;
	}
	return true;
}

// Block attributes can hide references inside rich-text or serialized strings.
// Until Cortext can translate those references through portable UUIDs, reject
// them instead of merging them into the other site.
function siteNeutralBlockString( value, siteLocations ) {
	const decoded = decodeReferenceString( value );
	if (
		/<\s*(?:script|style|meta|base|object|embed|iframe)\b/i.test(
			decoded
		) ||
		/\b(?:on[a-z]+|srcdoc)\s*=/i.test( decoded ) ||
		/@import\b/i.test( decoded ) ||
		/\b(?:-webkit-)?image-set\s*\(/i.test( decoded ) ||
		/\bdata-(?:crtxt|cortext)-[\w:-]+\s*=/i.test( decoded ) ||
		/\bdata-type\s*=\s*["']?crtxt_(?:document|field)\b/i.test( decoded ) ||
		/\bdata-(?:id|ref|post-id|page-id|document-id|collection-id|row-id|field-id|media-id|attachment-id)\s*=/i.test(
			decoded
		) ||
		/\b(?:post|page|document|collection|row|field|media|attachment)[_-]?(?:id|ids|ref|refs)\b["']?\s*[:=]\s*["']?\d+/i.test(
			decoded
		) ||
		/\b(?:id|ids|ref|refs)\b["']?\s*[:=]\s*["']?\d+(?:\s*,\s*\d+)*/i.test(
			decoded
		) ||
		/\b(?:wp-image|wp-attachment)-\d+\b/i.test( decoded )
	) {
		return false;
	}

	const serializedUrlReference =
		/\b(url|href|src|link|permalink|uri)\b["']?\s*[:=]\s*(?:"([^"]*)"|'([^']*)'|([^\s,}\]]+))/gi;
	for ( const match of decoded.matchAll( serializedUrlReference ) ) {
		if (
			isInstallationDependentUrl(
				match[ 2 ] ?? match[ 3 ] ?? match[ 4 ] ?? '',
				siteLocations,
				true
			)
		) {
			return false;
		}
	}

	const htmlUrlAttribute =
		/\b(href|src|srcset|imagesrcset|action|formaction|poster|cite|data|archive|background|classid|codebase|dynsrc|itemid|longdesc|lowsrc|manifest|ping|profile|usemap)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
	for ( const match of decoded.matchAll( htmlUrlAttribute ) ) {
		const raw = match[ 2 ] ?? match[ 3 ] ?? match[ 4 ] ?? '';
		const attribute = match[ 1 ].toLowerCase();
		const urls = [ 'srcset', 'imagesrcset' ].includes( attribute )
			? raw
					.split( ',' )
					.map(
						( candidate ) => candidate.trim().split( /\s+/ )[ 0 ]
					)
			: [ 'archive', 'ping' ].includes( attribute )
			? raw.trim().split( /\s+/ )
			: [ raw ];
		for ( const url of urls ) {
			if ( isInstallationDependentUrl( url, siteLocations, true ) ) {
				return false;
			}
		}
	}

	const cssUrl = /\burl\(\s*(?:"([^"]*)"|'([^']*)'|([^\s)'";]+))\s*\)/gi;
	for ( const match of decoded.matchAll( cssUrl ) ) {
		if (
			isInstallationDependentUrl(
				match[ 1 ] ?? match[ 2 ] ?? match[ 3 ] ?? '',
				siteLocations,
				true
			)
		) {
			return false;
		}
	}

	const absoluteUrl = /(?=((?:https?|wss?):\/\/[^\s"'<>`]+))/gi;
	for ( const match of decoded.matchAll( absoluteUrl ) ) {
		if ( isInstallationDependentUrl( match[ 1 ], siteLocations, false ) ) {
			return false;
		}
	}
	return true;
}

function siteNeutralBlockValue(
	value,
	key = '',
	siteLocations = normalizedSiteLocations( [] )
) {
	if ( key && isSiteLocalReferenceKey( key ) ) {
		return false;
	}
	if ( typeof value === 'string' ) {
		if (
			key &&
			isUrlReferenceKey( key ) &&
			isInstallationDependentUrl( value, siteLocations, true )
		) {
			return false;
		}
		return siteNeutralBlockString( value, siteLocations );
	}
	if ( Array.isArray( value ) ) {
		return value.every( ( entry ) =>
			siteNeutralBlockValue( entry, key, siteLocations )
		);
	}
	if ( value && typeof value === 'object' ) {
		return Object.entries( value ).every( ( [ childKey, entry ] ) =>
			siteNeutralBlockValue( entry, childKey, siteLocations )
		);
	}
	return true;
}

function siteNeutralBlockTree(
	blocks,
	siteLocations = normalizedSiteLocations( [] )
) {
	return (
		Array.isArray( blocks ) &&
		blocks.every( ( block ) => {
			if (
				! block ||
				typeof block !== 'object' ||
				! SITE_NEUTRAL_BLOCKS.has( block.name ) ||
				block.isValid === false ||
				( typeof block.originalContent === 'string' &&
					! siteNeutralBlockString(
						block.originalContent,
						siteLocations
					) ) ||
				! siteNeutralBlockValue( block.attributes, '', siteLocations )
			) {
				return false;
			}

			if ( block.innerBlocks === undefined ) {
				return true;
			}
			return siteNeutralBlockTree( block.innerBlocks, siteLocations );
		} )
	);
}

function blocksContainerId( blocks ) {
	if ( ! ( blocks instanceof Y.AbstractType ) ) {
		return null;
	}

	const typeId = Y.createRelativePositionFromTypeIndex( blocks, 0 )?.type;
	if (
		! typeId ||
		! Number.isInteger( typeId.client ) ||
		! Number.isInteger( typeId.clock )
	) {
		return null;
	}
	return { client: typeId.client, clock: typeId.clock };
}

function typeIdKey( type ) {
	const id = blocksContainerId( type );
	return id ? `${ id.client }:${ id.clock }` : null;
}

// Records the child-type bindings of every integrated Yjs map below `blocks`.
// Sequence additions are safe CRDT operations, but replacing a shared nested
// container on each peer makes those containers compete for the same map key.
function typeBindingGraph( root ) {
	const graph = new Map();
	const visited = new Set();

	function visit( type ) {
		if ( ! ( type instanceof Y.AbstractType ) ) {
			return;
		}
		const id = typeIdKey( type );
		if ( ! id || visited.has( id ) ) {
			return;
		}
		visited.add( id );

		const bindings = {};
		if ( type instanceof Y.Map ) {
			for ( const [ key, value ] of [ ...type.entries() ].sort(
				( a, b ) => a[ 0 ].localeCompare( b[ 0 ] )
			) ) {
				if ( value instanceof Y.AbstractType ) {
					bindings[ key ] = typeIdKey( value );
					visit( value );
				}
			}
		} else if ( type instanceof Y.Array ) {
			for ( let index = 0; index < type.length; index += 1 ) {
				visit( type.get( index ) );
			}
		}

		graph.set( id, bindings );
	}

	visit( root );
	return graph;
}

function sharedTypeBindingsMatch( first, second ) {
	for ( const [ id, bindings ] of first ) {
		const other = second.get( id );
		if ( other && ! isDeepStrictEqual( bindings, other ) ) {
			return false;
		}
	}
	return true;
}

function documentRootWithoutContent( record ) {
	const root = record.toJSON();
	delete root.blocks;
	delete root.content;
	return root;
}

function inspectCrdtBlob( blob, origins = [] ) {
	try {
		const siteLocations = normalizedSiteLocations( origins );
		const doc = docFromBlob( blob );
		const rootNames = [ ...doc.share.keys() ].sort();
		if ( ! isDeepStrictEqual( rootNames, [ 'document', 'state' ] ) ) {
			return null;
		}

		const record = doc.getMap( 'document' );
		const state = doc.getMap( 'state' );
		if (
			! ( record instanceof Y.Map ) ||
			! ( state instanceof Y.Map ) ||
			state.get( 'version' ) !== SUPPORTED_CRDT_DOC_VERSION
		) {
			return null;
		}

		const blocks = record.get( 'blocks' );
		const containerId = blocksContainerId( blocks );
		const blockJson = blocks?.toJSON();
		if (
			! containerId ||
			! siteNeutralBlockTree( blockJson, siteLocations )
		) {
			return null;
		}

		return {
			blocks: blockJson,
			containerId,
			typeBindings: typeBindingGraph( blocks ),
			root: documentRootWithoutContent( record ),
		};
	} catch {
		return null;
	}
}

function sameWrappedCrdtDocument( firstBlob, secondBlob ) {
	try {
		const firstDocument = JSON.parse( firstBlob )?.document;
		const secondDocument = JSON.parse( secondBlob )?.document;
		return (
			typeof firstDocument === 'string' &&
			firstDocument === secondDocument
		);
	} catch {
		return false;
	}
}

// A safe merge must operate on the same integrated Y.Array. Merely sharing
// some Yjs client clocks is insufficient because either peer may have replaced
// `document.blocks` independently. Non-content record properties must also be
// identical: the desktop only merges block content and cannot translate local
// author, media, taxonomy, or meta IDs.
function buildCrdtMerge( remoteBlob, localBlob, siteOrigins = [] ) {
	if ( ! remoteBlob || ! localBlob ) {
		return null;
	}

	const remote = inspectCrdtBlob( remoteBlob, siteOrigins );
	const local = inspectCrdtBlob( localBlob, siteOrigins );
	if (
		! remote ||
		! local ||
		! isDeepStrictEqual( remote.containerId, local.containerId ) ||
		! sharedTypeBindingsMatch( remote.typeBindings, local.typeBindings ) ||
		! isDeepStrictEqual( remote.root, local.root )
	) {
		return null;
	}

	try {
		const blob = mergeCrdtBlobs( [ remoteBlob, localBlob ] );
		const merged = inspectCrdtBlob( blob, siteOrigins );
		if (
			! merged ||
			! isDeepStrictEqual( merged.containerId, remote.containerId ) ||
			! sharedTypeBindingsMatch(
				merged.typeBindings,
				remote.typeBindings
			) ||
			! sharedTypeBindingsMatch(
				merged.typeBindings,
				local.typeBindings
			) ||
			! isDeepStrictEqual( merged.root, remote.root )
		) {
			return null;
		}
		return { blob, blocks: merged.blocks };
	} catch {
		return null;
	}
}

function mergeableCrdtUuids( remotePayload, localPayload, siteOrigins = [] ) {
	const remoteDocuments = remotePayload?.entities?.documents;
	const localDocuments = localPayload?.entities?.documents;
	if (
		! Array.isArray( remoteDocuments ) ||
		! Array.isArray( localDocuments )
	) {
		return [];
	}

	const localByUuid = new Map(
		localDocuments
			.filter( ( document ) => document?.uuid )
			.map( ( document ) => [ document.uuid, document ] )
	);
	return remoteDocuments
		.filter( ( remoteDocument ) => {
			const localDocument = localByUuid.get( remoteDocument?.uuid );
			if ( ! localDocument ) {
				return false;
			}
			if (
				remoteDocument.content === localDocument.content &&
				sameWrappedCrdtDocument(
					remoteDocument.crdt,
					localDocument.crdt
				)
			) {
				return false;
			}
			return Boolean(
				buildCrdtMerge(
					remoteDocument.crdt,
					localDocument.crdt,
					siteOrigins
				)
			);
		} )
		.map( ( document ) => document.uuid );
}

function entityOutsideContent( entity ) {
	const comparable = { ...entity };
	for ( const key of [
		'base_rev',
		'rev',
		'content',
		'crdt',
		'crdt_merge_available',
		'modified_gmt',
	] ) {
		delete comparable[ key ];
	}
	return comparable;
}

// A content merge may suppress the ordinary conflict copy only when every
// other wire field already agrees. Parent, order, collection, and field changes
// remain visible conflicts instead of being mislabeled as resolved CRDT edits.
function contentOnlyCrdtUuids( remotePayload, localPayload, candidateUuids ) {
	return candidateUuids.filter( ( uuid ) => {
		const remote = documentByUuid( remotePayload, uuid );
		const local = documentByUuid( localPayload, uuid );
		return Boolean(
			remote &&
				local &&
				isDeepStrictEqual(
					entityOutsideContent( remote ),
					entityOutsideContent( local )
				)
		);
	} );
}

async function serializeCrdtBlocks( options, blocks ) {
	if ( typeof options.serializeBlocks !== 'function' ) {
		throw new Error(
			"Cortext couldn't get this document ready to sync. Run sync again."
		);
	}

	let content;
	try {
		content = await withTimeout(
			() => options.serializeBlocks( blocks ),
			options.requestTimeoutMs,
			'Preparing this document for sync'
		);
	} catch ( error ) {
		if ( error?.code === 'CORTEXT_SYNC_TIMEOUT' ) {
			throw error;
		}
		throw new Error(
			'This document is still loading. Try syncing again in a moment.',
			{
				cause: error,
			}
		);
	}
	if ( typeof content !== 'string' ) {
		throw new Error(
			"Cortext couldn't get this document ready to sync. Run sync again."
		);
	}
	return content;
}

// The post content and persisted CRDT can drift after an out-of-band edit. A
// stale blob is never allowed to replace the canonical content captured in the
// snapshot.
async function currentCrdtUuids(
	remotePayload,
	localPayload,
	candidateUuids,
	options,
	siteOrigins = []
) {
	const current = [];
	for ( const uuid of candidateUuids ) {
		const remote = documentByUuid( remotePayload, uuid );
		const local = documentByUuid( localPayload, uuid );
		const remoteCrdt = inspectCrdtBlob( remote?.crdt, siteOrigins );
		const localCrdt = inspectCrdtBlob( local?.crdt, siteOrigins );
		if ( ! remoteCrdt || ! localCrdt ) {
			continue;
		}

		const [ remoteContent, localContent ] = await Promise.all( [
			serializeCrdtBlocks( options, remoteCrdt.blocks ),
			serializeCrdtBlocks( options, localCrdt.blocks ),
		] );
		if (
			remoteContent === remote.content &&
			localContent === local.content
		) {
			current.push( uuid );
		}
	}
	return current;
}

// Raw Gutenberg CRDT state contains site-local IDs and never crosses the wire.
// The marker only tells the receiving Codec to keep its local document ready
// for an out-of-band merge that the desktop has already deemed safe.
function payloadWithoutCrdt( payload, mergeableUuids = [] ) {
	const entities = payload?.entities;
	if ( ! entities || ! Array.isArray( entities.documents ) ) {
		return payload;
	}
	const mergeable = new Set( mergeableUuids );
	return {
		...payload,
		entities: {
			...entities,
			documents: entities.documents.map( ( document ) => {
				if ( ! document || typeof document !== 'object' ) {
					return document;
				}
				const withoutCrdt = { ...document };
				delete withoutCrdt.crdt;
				delete withoutCrdt.crdt_merge_available;
				return mergeable.has( document.uuid )
					? { ...withoutCrdt, crdt_merge_available: true }
					: withoutCrdt;
			} ),
		},
	};
}

function blockedCrdtUuids( applyResults ) {
	const uuids = new Set();
	for ( const apply of applyResults ) {
		for ( const conflict of apply?.result?.conflicts || [] ) {
			if ( conflict?.uuid && conflict.action !== 'merge_pending' ) {
				uuids.add( conflict.uuid );
			}
		}
		for ( const error of apply?.result?.errors || [] ) {
			if ( error?.uuid ) {
				uuids.add( error.uuid );
			}
		}
	}
	return uuids;
}

function applyErrors( applyResults ) {
	return applyResults.flatMap( ( apply ) => apply?.result?.errors || [] );
}

const ENTITY_LIST_BY_TYPE = {
	field: 'fields',
	document: 'documents',
	media: 'media',
};

function snapshotEntity( payload, type, uuid ) {
	const list = payload?.entities?.[ ENTITY_LIST_BY_TYPE[ type ] ] || [];
	return list.find( ( entity ) => entity?.uuid === uuid );
}

// A source advances its base only after the other peer explicitly confirms the
// exact revision that won there. The old base is sent as a CAS precondition so
// a late acknowledgement cannot overwrite a newer sync.
function revisionAcknowledgements( sourcePayload, ...peerApplies ) {
	const seen = new Set();
	const revisions = [];
	const acceptedEntries = peerApplies.flatMap(
		( apply ) => apply?.result?.accepted || []
	);
	for ( const accepted of acceptedEntries ) {
		const type = accepted?.type;
		const uuid = accepted?.uuid;
		const entity = snapshotEntity( sourcePayload, type, uuid );
		const base = entity?.base_rev;
		const rev = entity?.rev;
		const key = `${ type }\0${ uuid }\0${ rev }`;
		if (
			seen.has( key ) ||
			accepted?.rev !== rev ||
			typeof base !== 'string' ||
			( base !== '' && ! /^[a-f0-9]{64}$/.test( base ) ) ||
			! /^[a-f0-9]{64}$/.test( rev || '' )
		) {
			continue;
		}
		seen.add( key );
		revisions.push( {
			uuid,
			type,
			expected_base_rev: base,
			accepted_rev: rev,
		} );
	}
	return revisions;
}

// Builds the per-document merged CRDT blobs from both sides' snapshots. Pure, so
// it is unit-testable without the network.
function planCrdtMerges( {
	remotePayload,
	localPayload,
	candidateUuids,
	siteOrigins = [],
} ) {
	const plans = [];
	for ( const uuid of candidateUuids ) {
		const merged = buildCrdtMerge(
			crdtBlobByUuid( remotePayload, uuid ),
			crdtBlobByUuid( localPayload, uuid ),
			siteOrigins
		);
		if ( merged ) {
			plans.push( {
				uuid,
				doc: merged.blob,
				blocks: merged.blocks,
			} );
		}
	}
	return plans;
}

async function runManualSync( options = {} ) {
	const remoteUrl = String( options.remoteUrl || '' ).trim();
	if ( ! remoteUrl ) {
		throw new Error( 'Missing remoteUrl for Cortext sync.' );
	}
	const localUrl = String( options.localUrl || '' ).trim();
	if ( ! localUrl ) {
		throw new Error( 'Missing localUrl for Cortext sync.' );
	}
	const remoteBaseUrl = trimTrailingSlash( normalizeRemoteUrl( remoteUrl ) );

	const local = {
		baseUrl: trimTrailingSlash( localUrl ),
		headers: options.localHeaders,
		timeoutMs: options.requestTimeoutMs,
	};
	const remote = {
		baseUrl: remoteBaseUrl,
		credentials: options.remoteCredentials || {},
		timeoutMs: options.requestTimeoutMs,
	};
	const [ localManifest, remoteManifest ] = await Promise.all( [
		getManifest( local ),
		getManifest( remote ),
	] );
	if (
		! manifestSupportsRevisionAck( localManifest ) ||
		! manifestSupportsRevisionAck( remoteManifest )
	) {
		throw new Error(
			'Cortext is out of date on one of the sites. Update both sites, then run sync again.'
		);
	}
	const canMergeCrdt =
		manifestSupportsCrdt( localManifest ) &&
		manifestSupportsCrdt( remoteManifest );
	const siteOrigins = [ local.baseUrl, remote.baseUrl ];

	// Freeze both views of the graph before mutating either peer. Capturing the
	// local site after applying the remote snapshot would destroy the independent
	// pre-sync state needed for conflict detection and CRDT ancestry checks.
	const [ remoteCapture, localCapture ] = await Promise.all( [
		captureSnapshot( remote ),
		captureSnapshot( local ),
	] );
	const [ remoteSnapshot, localSnapshot ] = await Promise.all( [
		downloadSnapshot( remote, remoteCapture.snapshot_id ),
		downloadSnapshot( local, localCapture.snapshot_id ),
	] );
	const structuralCandidates = canMergeCrdt
		? mergeableCrdtUuids(
				remoteSnapshot.payload,
				localSnapshot.payload,
				siteOrigins
		  )
		: [];
	const currentUuids = await currentCrdtUuids(
		remoteSnapshot.payload,
		localSnapshot.payload,
		structuralCandidates,
		options,
		siteOrigins
	);
	const mergeableUuids = contentOnlyCrdtUuids(
		remoteSnapshot.payload,
		localSnapshot.payload,
		currentUuids
	);
	const preparedMerges = [];
	for ( const { uuid, doc, blocks } of planCrdtMerges( {
		remotePayload: remoteSnapshot.payload,
		localPayload: localSnapshot.payload,
		candidateUuids: mergeableUuids,
		siteOrigins,
	} ) ) {
		const content = await serializeCrdtBlocks( options, blocks );
		preparedMerges.push( {
			uuid,
			doc: blobWithContent( doc, content ),
			content,
			remoteDocument: documentByUuid( remoteSnapshot.payload, uuid ),
			localDocument: documentByUuid( localSnapshot.payload, uuid ),
		} );
	}

	const remoteMediaToLocal = await transferMedia(
		remote,
		local,
		remoteSnapshot.payload
	);
	const localMediaToRemote = await transferMedia(
		local,
		remote,
		localSnapshot.payload
	);

	const localStoredRemote = await uploadSnapshot(
		local,
		payloadWithoutCrdt( remoteSnapshot.payload, mergeableUuids )
	);
	const localApply = await applySnapshot(
		local,
		localStoredRemote.snapshot_id
	);

	const remoteStoredLocal = await uploadSnapshot(
		remote,
		payloadWithoutCrdt( localSnapshot.payload, mergeableUuids )
	);
	const remoteApply = await applySnapshot(
		remote,
		remoteStoredLocal.snapshot_id
	);
	const importErrors = applyErrors( [
		remoteMediaToLocal,
		localApply,
		localMediaToRemote,
		remoteApply,
	] );

	// Marked documents remain untouched during snapshot apply. Once both applies
	// finish, the prepared content and CRDT state can be saved together on each
	// peer. Without CRDT support, snapshot import uses conflict copies instead.
	let crdtMerges = 0;
	const crdtMergedUuids = [];
	const crdtErrors = [];
	const blockedUuids = blockedCrdtUuids( [ localApply, remoteApply ] );
	const hasUnscopedImportError = importErrors.some(
		( error ) => ! error?.uuid
	);
	const mergesToSave = preparedMerges.filter(
		( merge ) =>
			! hasUnscopedImportError && ! blockedUuids.has( merge.uuid )
	);
	if ( canMergeCrdt ) {
		for ( const {
			uuid,
			doc,
			content,
			remoteDocument,
			localDocument,
		} of mergesToSave ) {
			try {
				await saveCrdt(
					remote,
					uuid,
					doc,
					content,
					remoteDocument.crdt,
					remoteDocument.content
				);
				await saveCrdt(
					local,
					uuid,
					doc,
					content,
					localDocument.crdt,
					localDocument.content
				);
				crdtMerges += 1;
				crdtMergedUuids.push( uuid );
			} catch ( error ) {
				crdtErrors.push( {
					label: documentLabel( remoteDocument, localDocument, uuid ),
					error,
				} );
			}
		}
	}
	const localRevisions = revisionAcknowledgements(
		localSnapshot.payload,
		localMediaToRemote,
		remoteApply
	);
	const remoteRevisions = revisionAcknowledgements(
		remoteSnapshot.payload,
		remoteMediaToLocal,
		localApply
	);
	const [ localRevisionAck, remoteRevisionAck ] = await Promise.all( [
		acknowledgeRevisions( local, localRevisions ),
		acknowledgeRevisions( remote, remoteRevisions ),
	] );
	if ( crdtErrors.length > 0 ) {
		const failed = crdtErrors
			.map( ( failure ) => failure.label )
			.join( ', ' );
		throw new Error(
			`Cortext couldn't merge changes in ${ failed }. Run sync again.`,
			{ cause: crdtErrors[ 0 ].error }
		);
	}
	if (
		( localRevisionAck?.errors || [] ).length > 0 ||
		( remoteRevisionAck?.errors || [] ).length > 0
	) {
		throw new Error(
			"Your changes were synced, but Cortext couldn't update its sync history. Run sync again."
		);
	}
	if ( importErrors.length > 0 ) {
		throw new Error( "Some changes couldn't be synced. Run sync again." );
	}

	return {
		remote_capture: remoteCapture,
		local_apply: localApply,
		local_capture: localCapture,
		remote_upload: remoteStoredLocal,
		remote_apply: remoteApply,
		crdt_merges: crdtMerges,
		crdt_merged_uuids: crdtMergedUuids,
		local_revision_ack: localRevisionAck,
		remote_revision_ack: remoteRevisionAck,
	};
}

module.exports = {
	runManualSync,
	acknowledgeRevisions,
	planCrdtMerges,
	mergeableCrdtUuids,
	contentOnlyCrdtUuids,
	manifestSupportsCrdt,
	manifestSupportsRevisionAck,
	payloadWithoutCrdt,
	revisionAcknowledgements,
};
