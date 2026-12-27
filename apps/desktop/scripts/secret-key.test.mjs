import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire( import.meta.url );
const Module = require( 'node:module' );

function load( { available = true, password = 'mac', saved, settings } = {} ) {
	const stored = settings ?? { secretKey: saved };
	const safeStorage = {
		isAsyncEncryptionAvailable: async () => available,
		encryptStringAsync: async ( value ) =>
			Buffer.from( `${ password }:${ value }` ),
		decryptStringAsync: async ( buffer ) => {
			const [ usedPassword, value ] = buffer.toString().split( ':' );
			if ( usedPassword !== password ) {
				throw new Error( 'wrong password' );
			}
			return { result: value, shouldReEncrypt: false };
		},
	};
	const file = require.resolve( '../lib/secret-key.js' );
	delete require.cache[ file ];
	const originalLoad = Module._load;
	Module._load = ( request, ...rest ) => {
		if ( request === 'electron' ) {
			return { safeStorage };
		}
		if ( request === './settings' ) {
			return {
				get: ( key ) => stored[ key ],
				set: ( key, value ) => ( stored[ key ] = value ),
			};
		}
		return originalLoad( request, ...rest );
	};
	try {
		return { getSecretKey: require( file ).getSecretKey, stored };
	} finally {
		Module._load = originalLoad;
	}
}

test( 'the key is the same on every launch and is only saved encrypted', async () => {
	const first = load();
	const key = await first.getSecretKey();
	assert.equal( Buffer.from( key, 'base64' ).length, 32 );
	assert.ok( ! JSON.stringify( first.stored ).includes( key ) );

	const second = load( { settings: first.stored } );
	assert.equal( await second.getSecretKey(), key );
} );

test( 'a keychain that lost its password gets a new key', async () => {
	const { stored, getSecretKey } = load();
	const key = await getSecretKey();
	const next = load( { password: 'new', settings: stored } );
	const nextKey = await next.getSecretKey();
	assert.notEqual( nextKey, key );
	assert.equal( await next.getSecretKey(), nextKey );
} );

test( 'without the keychain there is no key, and the saved one is kept', async () => {
	const { stored, getSecretKey } = load( {
		available: false,
		saved: 'saved-before',
	} );
	assert.equal( await getSecretKey(), null );
	assert.equal( stored.secretKey, 'saved-before' );
} );
