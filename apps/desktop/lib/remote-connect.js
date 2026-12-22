const { normalizeRemoteUrl } = require( './remote-url' );

// Connects the app to a remote site through WordPress's own Application
// Password approval screen, so nobody has to create and paste a password.
// The approval redirects to a URL on the remote site itself; the app reads it
// before the redirect is followed, so the password never reaches a server log.
const APP_NAME = 'Cortext desktop';
const APP_ID = '7b0c7f3e-5d0e-4b6a-9a52-1f3c6a9e2d41';
const CALLBACK_PAGE = 'cortext-desktop-connected';

// Accepts what people type: `example.com`, `https://example.com/`, a subpath.
function siteAddress( input ) {
	const value = String( input || '' ).trim();
	if ( ! value ) {
		throw new Error( 'Enter the address of your Cortext site.' );
	}
	return normalizeRemoteUrl(
		/^[a-z][a-z0-9+.-]*:\/\//i.test( value ) ? value : `https://${ value }`
	).replace( /\/+$/, '' );
}

async function discoverAuthorizationEndpoint( siteUrl, fetchImpl = fetch ) {
	let index;
	try {
		const response = await fetchImpl( `${ siteUrl }/wp-json/`, {
			redirect: 'error',
			headers: { Accept: 'application/json' },
		} );
		index = response.ok ? await response.json() : null;
	} catch {
		index = null;
	}
	if ( ! index ) {
		throw new Error(
			"Couldn't reach a WordPress site at that address. Check it and try again."
		);
	}
	const endpoint =
		index?.authentication?.[ 'application-passwords' ]?.endpoints
			?.authorization;
	if ( typeof endpoint !== 'string' || ! endpoint ) {
		throw new Error(
			"This site doesn't allow apps to connect. Application Passwords need HTTPS and must not be turned off."
		);
	}
	return endpoint;
}

function authorizationRequest( endpoint, siteUrl ) {
	const successUrl = `${ siteUrl }/wp-admin/admin.php?page=${ CALLBACK_PAGE }`;
	const url = new URL( endpoint );
	url.searchParams.set( 'app_name', APP_NAME );
	url.searchParams.set( 'app_id', APP_ID );
	url.searchParams.set( 'success_url', successUrl );
	return { url: url.toString(), successUrl };
}

// Reads WordPress's redirect after approval or rejection, or returns null for
// any other navigation in the approval window.
function parseAuthorizationRedirect( value, successUrl ) {
	let url;
	try {
		url = new URL( value );
	} catch {
		return null;
	}
	const expected = new URL( successUrl );
	if (
		url.origin !== expected.origin ||
		url.pathname !== expected.pathname ||
		url.searchParams.get( 'page' ) !== CALLBACK_PAGE
	) {
		return null;
	}
	if ( url.searchParams.get( 'success' ) === 'false' ) {
		return { approved: false };
	}
	const username = url.searchParams.get( 'user_login' ) || '';
	const password = url.searchParams.get( 'password' ) || '';
	if ( ! username || ! password ) {
		return { approved: false };
	}
	return { approved: true, username, password };
}

module.exports = {
	siteAddress,
	discoverAuthorizationEndpoint,
	authorizationRequest,
	parseAuthorizationRedirect,
};
