export function parseRawNonceError( options, next ) {
	if ( options.parse !== false ) {
		return next( options );
	}

	return next( options ).catch( async ( error ) => {
		if ( error?.status === 403 && typeof error.clone === 'function' ) {
			// apiFetch refreshes the nonce when it can read the REST error code.
			// Inspect a copy so callers can still read unrelated 403 responses.
			let data;
			try {
				data = await error.clone().json();
			} catch {
				throw error;
			}
			if ( data?.code === 'rest_cookie_invalid_nonce' ) {
				throw data;
			}
		}
		throw error;
	} );
}
