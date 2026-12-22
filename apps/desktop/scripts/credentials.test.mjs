import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
	createCredentialsStore,
	isCompletePairing,
} from '../lib/credentials.js';

// Stand-in for Electron's safeStorage: reversible, not real encryption.
const fakeEncryptor = {
	encryptString: ( value ) =>
		Buffer.from( value, 'utf8' ).toString( 'base64' ),
	decryptString: ( buffer ) =>
		Buffer.from( String( buffer ), 'base64' ).toString( 'utf8' ),
};

function tempStore() {
	const dir = fs.mkdtempSync( path.join( os.tmpdir(), 'cortext-creds-' ) );
	return {
		filePath: path.join( dir, 'nested', 'cortext-sync.json' ),
		dir,
	};
}

test( 'saving then loading round-trips the pairing', () => {
	const { filePath } = tempStore();
	const store = createCredentialsStore( {
		filePath,
		encryptor: fakeEncryptor,
	} );

	store.save( {
		remoteUrl: ' https://cloud.example/ ',
		username: ' editor ',
		applicationPassword: 'abcd efgh ijkl',
	} );

	const loaded = store.load();
	assert.equal( loaded.remoteUrl, 'https://cloud.example/' );
	assert.equal( loaded.username, 'editor' );
	assert.equal( loaded.applicationPassword, 'abcd efgh ijkl' );
} );

test( 'saving removes query and fragment text from the remote URL', () => {
	const { filePath } = tempStore();
	const store = createCredentialsStore( {
		filePath,
		encryptor: fakeEncryptor,
	} );

	store.save( {
		remoteUrl: 'https://cloud.example/cortext?from=desktop#connect',
		username: 'editor',
		applicationPassword: 'secret',
	} );

	assert.equal( store.load().remoteUrl, 'https://cloud.example/cortext' );
} );

test( 'public view never exposes the password', () => {
	const { filePath } = tempStore();
	const store = createCredentialsStore( {
		filePath,
		encryptor: fakeEncryptor,
	} );

	const view = store.save( {
		remoteUrl: 'https://cloud.example',
		username: 'editor',
		applicationPassword: 'secret',
	} );

	assert.equal( view.hasPassword, true );
	assert.equal( view.applicationPassword, undefined );
	assert.equal( view.remoteUrl, 'https://cloud.example' );
} );

test( 'loading a missing store returns null', () => {
	const { filePath } = tempStore();
	const store = createCredentialsStore( {
		filePath,
		encryptor: fakeEncryptor,
	} );

	assert.equal( store.load(), null );
	assert.equal( store.publicView().hasPassword, false );
} );

test( 'clear removes the persisted pairing', () => {
	const { filePath } = tempStore();
	const store = createCredentialsStore( {
		filePath,
		encryptor: fakeEncryptor,
	} );

	store.save( {
		remoteUrl: 'https://cloud.example',
		applicationPassword: 'x',
	} );
	store.clear();

	assert.equal( store.load(), null );
} );

test( 'saving rejects remote sites that would expose the password', () => {
	const { filePath } = tempStore();
	const store = createCredentialsStore( {
		filePath,
		encryptor: fakeEncryptor,
	} );

	assert.throws(
		() =>
			store.save( {
				remoteUrl: 'http://cloud.example',
				username: 'editor',
				applicationPassword: 'secret',
			} ),
		/must use HTTPS/
	);
	assert.equal( store.load(), null );
} );

test( 'saving rejects credentials embedded in the remote URL', () => {
	const { filePath } = tempStore();
	const store = createCredentialsStore( {
		filePath,
		encryptor: fakeEncryptor,
	} );

	assert.throws(
		() =>
			store.save( {
				remoteUrl: 'https://url-user:url-password@cloud.example',
				username: 'editor',
				applicationPassword: 'secret',
			} ),
		/Remove the username and password/
	);
	assert.equal( store.load(), null );
} );

test( 'loading rejects legacy pairings with credentials in the URL', () => {
	const { filePath } = tempStore();
	const store = createCredentialsStore( {
		filePath,
		encryptor: fakeEncryptor,
	} );
	fs.mkdirSync( path.dirname( filePath ), { recursive: true } );
	fs.writeFileSync(
		filePath,
		fakeEncryptor.encryptString(
			JSON.stringify( {
				remoteUrl: 'https://url-user:url-password@cloud.example',
				username: 'editor',
				applicationPassword: 'secret',
			} )
		)
	);

	assert.equal( store.load(), null );
	assert.deepEqual( store.publicView(), {
		remoteUrl: '',
		username: '',
		hasPassword: false,
	} );
} );

test( 'saving allows an explicit HTTP loopback development site', () => {
	const { filePath } = tempStore();
	const store = createCredentialsStore( {
		filePath,
		encryptor: fakeEncryptor,
	} );

	store.save( {
		remoteUrl: 'http://127.0.0.1:9500',
		username: 'editor',
		applicationPassword: 'secret',
	} );

	assert.equal( store.load().remoteUrl, 'http://127.0.0.1:9500' );
} );

test( 'saving the same target preserves an existing password', () => {
	const { filePath } = tempStore();
	const store = createCredentialsStore( {
		filePath,
		encryptor: fakeEncryptor,
	} );
	store.save( {
		remoteUrl: 'https://cloud.example/',
		username: 'editor',
		applicationPassword: 'keep-secret',
	} );

	store.save( {
		remoteUrl: 'https://cloud.example',
		username: 'editor',
	} );

	assert.deepEqual( store.load(), {
		remoteUrl: 'https://cloud.example',
		username: 'editor',
		applicationPassword: 'keep-secret',
	} );
} );

test( 'changing the remote site or username clears the old password', () => {
	for ( const change of [
		{ remoteUrl: 'https://new.example', username: 'editor' },
		{ remoteUrl: 'https://cloud.example', username: 'another-user' },
	] ) {
		const { filePath } = tempStore();
		const store = createCredentialsStore( {
			filePath,
			encryptor: fakeEncryptor,
		} );
		store.save( {
			remoteUrl: 'https://cloud.example',
			username: 'editor',
			applicationPassword: 'old-secret',
		} );

		const view = store.save( change );

		assert.equal( store.load().applicationPassword, '' );
		assert.equal( view.hasPassword, false );
	}
} );

test( 'password replacement and clearing are explicit', () => {
	const { filePath } = tempStore();
	const store = createCredentialsStore( {
		filePath,
		encryptor: fakeEncryptor,
	} );
	store.save( {
		remoteUrl: 'https://cloud.example',
		username: 'editor',
		applicationPassword: 'old-secret',
	} );

	store.save( {
		remoteUrl: 'https://cloud.example',
		username: 'editor',
		applicationPassword: 'new-secret',
	} );
	assert.equal( store.load().applicationPassword, 'new-secret' );

	const view = store.save( {
		remoteUrl: 'https://cloud.example',
		username: 'editor',
		clearApplicationPassword: true,
	} );
	assert.equal( store.load().applicationPassword, '' );
	assert.equal( view.hasPassword, false );
} );

test( 'main-process pairing validation requires a username', () => {
	assert.equal(
		isCompletePairing( {
			remoteUrl: 'https://cloud.example',
			applicationPassword: 'secret',
		} ),
		false
	);
	assert.equal(
		isCompletePairing( {
			remoteUrl: 'https://cloud.example',
			username: 'editor',
			applicationPassword: 'secret',
		} ),
		true
	);
} );
