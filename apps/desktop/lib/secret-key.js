const crypto = require( 'crypto' );
const { safeStorage } = require( 'electron' );
const settings = require( './settings' );

// 32 random bytes in base64.
const KEY_PATTERN = /^[A-Za-z0-9+/]{43}=$/;

async function save( key ) {
	const encrypted = await safeStorage.encryptStringAsync( key );
	settings.set( 'secretKey', encrypted.toString( 'base64' ) );
}

// The key this profile's secrets are encrypted with in the database. It's kept
// in the settings, encrypted with a password that macOS keeps in the keychain.
// Returns null when the keychain can't be used, and keeps the saved key: the
// next launch may be able to read it.
async function getSecretKey() {
	try {
		if ( ! ( await safeStorage.isAsyncEncryptionAvailable() ) ) {
			return null;
		}
		const saved = settings.get( 'secretKey' );
		if ( saved ) {
			try {
				const { result, shouldReEncrypt } =
					await safeStorage.decryptStringAsync(
						Buffer.from( saved, 'base64' )
					);
				if ( KEY_PATTERN.test( result ) ) {
					if ( shouldReEncrypt ) {
						await save( result );
					}
					return result;
				}
			} catch {
				// The keychain has another password now, so this key is lost.
			}
		}
		const key = crypto.randomBytes( 32 ).toString( 'base64' );
		await save( key );
		return key;
	} catch ( error ) {
		console.error(
			'[cortext-desktop] could not use the keychain:',
			error.message
		);
		return null;
	}
}

module.exports = { getSecretKey };
