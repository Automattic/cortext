import assert from 'node:assert/strict';
import test from 'node:test';

import {
	authorizationRequest,
	discoverAuthorizationEndpoint,
	parseAuthorizationRedirect,
	siteAddress,
} from '../lib/remote-connect.js';

test( 'siteAddress accepts what people type', () => {
	assert.equal( siteAddress( 'example.com' ), 'https://example.com' );
	assert.equal(
		siteAddress( ' https://example.com/notes/ ' ),
		'https://example.com/notes'
	);
	assert.throws( () => siteAddress( '' ), /Enter the address/ );
	assert.throws( () => siteAddress( 'http://example.com' ), /HTTPS/ );
} );

test( 'discoverAuthorizationEndpoint reads the approval screen from the REST index', async () => {
	const endpoint = 'https://example.com/wp-admin/authorize-application.php';
	const index = {
		authentication: {
			'application-passwords': { endpoints: { authorization: endpoint } },
		},
	};
	const respond =
		( body, ok = true ) =>
		async () => ( { ok, json: async () => body } );

	assert.equal(
		await discoverAuthorizationEndpoint(
			'https://example.com',
			respond( index )
		),
		endpoint
	);
	await assert.rejects(
		() =>
			discoverAuthorizationEndpoint(
				'https://example.com',
				respond( {} )
			),
		/doesn't allow apps to connect/
	);
	await assert.rejects(
		() =>
			discoverAuthorizationEndpoint( 'https://example.com', async () => {
				throw new TypeError( 'fetch failed' );
			} ),
		/Couldn't reach a WordPress site/
	);
} );

test( 'the approval comes back on the remote site and is read before loading', () => {
	const { url, successUrl } = authorizationRequest(
		'https://example.com/wp-admin/authorize-application.php',
		'https://example.com'
	);
	const request = new URL( url );
	assert.equal( request.searchParams.get( 'success_url' ), successUrl );
	assert.ok( successUrl.startsWith( 'https://example.com/wp-admin/' ) );

	const approved = new URL( successUrl );
	approved.searchParams.set( 'site_url', 'https://example.com' );
	approved.searchParams.set( 'user_login', 'ana' );
	approved.searchParams.set( 'password', 'abcd efgh ijkl' );
	assert.deepEqual(
		parseAuthorizationRedirect( approved.toString(), successUrl ),
		{
			approved: true,
			username: 'ana',
			password: 'abcd efgh ijkl',
		}
	);

	const rejected = new URL( successUrl );
	rejected.searchParams.set( 'success', 'false' );
	assert.deepEqual(
		parseAuthorizationRedirect( rejected.toString(), successUrl ),
		{
			approved: false,
		}
	);

	// Logging in and other pages pass through untouched.
	assert.equal(
		parseAuthorizationRedirect(
			'https://example.com/wp-login.php?redirect_to=x',
			successUrl
		),
		null
	);
	assert.equal(
		parseAuthorizationRedirect(
			`https://evil.example/wp-admin/admin.php?page=cortext-desktop-connected&password=x`,
			successUrl
		),
		null
	);
} );
