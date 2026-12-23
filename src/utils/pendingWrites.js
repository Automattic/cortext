const pendingWrites = new Set();

/**
 * API middleware that keeps track of the requests that change something, so
 * the desktop app can wait for them before it stops the server.
 *
 * @param {Object}   options Request options.
 * @param {Function} next    Next middleware.
 * @return {Promise} The request.
 */
export function trackPendingWrites( options, next ) {
	const request = next( options );
	if ( ( options.method ?? 'GET' ).toUpperCase() === 'GET' ) {
		return request;
	}
	pendingWrites.add( request );
	const settle = () => pendingWrites.delete( request );
	request.then( settle, settle );
	return request;
}

/**
 * Waits for the changes already on their way to the server, saved or not.
 */
export async function waitForPendingWrites() {
	await Promise.allSettled( [ ...pendingWrites ] );
}
