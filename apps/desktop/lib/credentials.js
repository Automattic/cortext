const fs = require( 'fs' );
const path = require( 'path' );
const { normalizeRemoteUrl } = require( './remote-url' );

function isCompletePairing( pairing = {} ) {
	return Boolean(
		String( pairing.remoteUrl || '' ).trim() &&
			String( pairing.username || '' ).trim() &&
			String( pairing.applicationPassword || '' ).trim()
	);
}

function pairingTarget( remoteUrl, username ) {
	let normalizedUrl = String( remoteUrl || '' ).trim();
	try {
		const parsed = new URL( normalizedUrl );
		parsed.hash = '';
		normalizedUrl = `${ parsed.origin }${ parsed.pathname.replace(
			/\/+$/,
			''
		) }`;
	} catch {
		// Validation reports malformed URLs before a pairing is persisted.
	}
	return `${ normalizedUrl }\n${ String( username || '' ).trim() }`;
}

// Stores the remote pairing (site URL, username, Application Password) encrypted
// at rest. The encryptor is injected so this is testable outside Electron; in the
// app it is Electron's safeStorage, which is backed by the OS keychain.
//
// encryptor: { encryptString( string ) => Buffer, decryptString( Buffer ) => string }
function createCredentialsStore( { filePath, encryptor } ) {
	function load() {
		try {
			if ( ! fs.existsSync( filePath ) ) {
				return null;
			}
			const data = JSON.parse(
				encryptor.decryptString( fs.readFileSync( filePath ) )
			);
			if ( ! data || typeof data !== 'object' || Array.isArray( data ) ) {
				return null;
			}
			const remoteUrlInput = String( data.remoteUrl || '' ).trim();
			return {
				remoteUrl: remoteUrlInput
					? normalizeRemoteUrl( remoteUrlInput )
					: '',
				username: String( data.username || '' ).trim(),
				applicationPassword: String( data.applicationPassword || '' ),
			};
		} catch {
			return null;
		}
	}

	function save( pairing = {} ) {
		const existing = load() || {};
		const remoteUrlInput = String( pairing.remoteUrl || '' ).trim();
		const remoteUrl = remoteUrlInput
			? normalizeRemoteUrl( remoteUrlInput )
			: '';
		const username = String( pairing.username || '' ).trim();
		const sameTarget =
			pairingTarget( existing.remoteUrl, existing.username ) ===
			pairingTarget( remoteUrl, username );
		let applicationPassword = sameTarget
			? existing.applicationPassword || ''
			: '';
		if ( pairing.clearApplicationPassword === true ) {
			applicationPassword = '';
		} else if ( String( pairing.applicationPassword || '' ) ) {
			applicationPassword = String( pairing.applicationPassword );
		}
		const data = {
			remoteUrl,
			username,
			applicationPassword,
		};
		fs.mkdirSync( path.dirname( filePath ), { recursive: true } );
		fs.writeFileSync(
			filePath,
			encryptor.encryptString( JSON.stringify( data ) )
		);
		return publicView( data );
	}

	function clear() {
		try {
			if ( fs.existsSync( filePath ) ) {
				fs.unlinkSync( filePath );
			}
		} catch {
			// Nothing persisted to remove.
		}
	}

	// The password never leaves the main process; the renderer only learns
	// whether one is set.
	function publicView( data ) {
		const pairing = data || load() || {};
		return {
			remoteUrl: pairing.remoteUrl || '',
			username: pairing.username || '',
			hasPassword: Boolean( pairing.applicationPassword ),
		};
	}

	return { load, save, clear, publicView };
}

module.exports = { createCredentialsStore, isCompletePairing };
