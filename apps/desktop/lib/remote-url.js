const LOOPBACK_HOSTS = new Set( [ 'localhost', '127.0.0.1', '[::1]' ] );

function normalizeRemoteUrl( value ) {
	const input = String( value || '' ).trim();
	let parsed;
	try {
		parsed = new URL( input );
	} catch {
		throw new Error( 'Enter a valid remote site URL.' );
	}
	if ( parsed.username || parsed.password ) {
		throw new Error(
			'Remove the username and password from the remote site URL.'
		);
	}

	if (
		parsed.protocol !== 'https:' &&
		! (
			parsed.protocol === 'http:' &&
			LOOPBACK_HOSTS.has( parsed.hostname.toLowerCase() )
		)
	) {
		throw new Error( 'Remote site URL must use HTTPS.' );
	}

	const suffixStarts = [ input.indexOf( '?' ), input.indexOf( '#' ) ].filter(
		( index ) => index >= 0
	);
	return suffixStarts.length > 0
		? input.slice( 0, Math.min( ...suffixStarts ) )
		: input;
}

function assertSecureRemoteUrl( value ) {
	normalizeRemoteUrl( value );
}

module.exports = { assertSecureRemoteUrl, normalizeRemoteUrl };
