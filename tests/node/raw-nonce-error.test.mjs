import assert from 'node:assert/strict';
import { test } from 'node:test';
import apiFetch from '@wordpress/api-fetch';

import { parseRawNonceError } from '../../src/utils/parseRawNonceError.js';

test( 'a raw list request refreshes its stale nonce and keeps pagination headers', async ( t ) => {
	const path = '/wp/v2/pages?parent=42&_locale=user';
	apiFetch.nonceMiddleware = apiFetch.createNonceMiddleware( 'stale' );
	apiFetch.nonceEndpoint = '/nonce';
	apiFetch.use( apiFetch.nonceMiddleware );
	apiFetch.use( parseRawNonceError );
	const calls = [];
	t.mock.method( globalThis, 'fetch', async ( url, options ) => {
		calls.push( [ url, options?.headers?.[ 'X-WP-Nonce' ] ] );
		if ( url === '/nonce' ) {
			return new Response( 'fresh' );
		}
		if ( options.headers[ 'X-WP-Nonce' ] === 'stale' ) {
			return Response.json(
				{ code: 'rest_cookie_invalid_nonce' },
				{ status: 403 }
			);
		}
		return Response.json( [ { id: 43 } ], {
			headers: { 'X-WP-Total': '1' },
		} );
	} );

	const result = await apiFetch( { path, parse: false } );
	assert.deepEqual( calls, [
		[ path, 'stale' ],
		[ '/nonce', undefined ],
		[ path, 'fresh' ],
	] );
	assert.equal( result.headers.get( 'X-WP-Total' ), '1' );
	assert.deepEqual( await result.json(), [ { id: 43 } ] );
} );

test( 'other HTTP errors keep their original response and readable body', async () => {
	for ( const [ status, body ] of [
		[ 403, '{"code":"rest_forbidden"}' ],
		[ 403, 'Forbidden' ],
		[ 500, '{"code":"rest_cookie_invalid_nonce"}' ],
	] ) {
		const response = new Response( body, { status } );
		await assert.rejects(
			parseRawNonceError( { parse: false }, () =>
				Promise.reject( response )
			),
			( error ) => error === response
		);
		assert.equal( await response.text(), body );
	}
} );
