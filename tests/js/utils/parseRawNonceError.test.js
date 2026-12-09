import apiFetch from '@wordpress/api-fetch';

import { parseRawNonceError } from '../../../src/utils/parseRawNonceError.js';

test( 'a raw list request refreshes its stale nonce and keeps pagination headers', async () => {
	const path = '/wp/v2/pages?parent=42&_locale=user';
	apiFetch.nonceMiddleware = apiFetch.createNonceMiddleware( 'stale' );
	apiFetch.nonceEndpoint = '/nonce';
	apiFetch.use( apiFetch.nonceMiddleware );
	apiFetch.use( parseRawNonceError );
	const calls = [];
	const response = {
		ok: true,
		headers: { get: () => '1' },
		json: async () => [ { id: 43 } ],
	};
	const fetch = globalThis.fetch;
	globalThis.fetch = jest.fn( async ( url, options ) => {
		calls.push( [ url, options?.headers?.[ 'X-WP-Nonce' ] ] );
		if ( url === '/nonce' ) {
			return { ok: true, text: async () => 'fresh' };
		}
		if ( options.headers[ 'X-WP-Nonce' ] === 'stale' ) {
			return {
				ok: false,
				status: 403,
				clone: () => ( {
					json: async () => ( { code: 'rest_cookie_invalid_nonce' } ),
				} ),
			};
		}
		return response;
	} );

	try {
		const result = await apiFetch( { path, parse: false } );
		expect( calls ).toEqual( [
			[ path, 'stale' ],
			[ '/nonce', undefined ],
			[ path, 'fresh' ],
		] );
		expect( result ).toBe( response );
		expect( result.headers.get( 'X-WP-Total' ) ).toBe( '1' );
		expect( await result.json() ).toEqual( [ { id: 43 } ] );
	} finally {
		globalThis.fetch = fetch;
	}
} );

test( 'other HTTP errors keep their original response and readable body', async () => {
	for ( const [ status, body ] of [
		[ 403, '{"code":"rest_forbidden"}' ],
		[ 403, 'Forbidden' ],
		[ 500, '{"code":"rest_cookie_invalid_nonce"}' ],
	] ) {
		const response = {
			status,
			clone: () => ( { json: async () => JSON.parse( body ) } ),
			text: jest.fn( async () => body ),
		};
		await expect(
			parseRawNonceError( { parse: false }, () =>
				Promise.reject( response )
			)
		).rejects.toBe( response );
		expect( response.text ).not.toHaveBeenCalled();
		expect( await response.text() ).toBe( body );
	}
} );
