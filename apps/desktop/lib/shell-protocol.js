const fs = require( 'fs' );

const SHELL_SCHEME = 'cortext-shell';
const LOADING_URL = `${ SHELL_SCHEME }://app/loading`;
const ERROR_URL = `${ SHELL_SCHEME }://app/error`;
const RESPONSE_HEADERS = {
	'Content-Security-Policy':
		"default-src 'none'; style-src 'unsafe-inline'; img-src data:",
	'Content-Type': 'text/html; charset=utf-8',
	'X-Content-Type-Options': 'nosniff',
};

function registerShellScheme( protocol ) {
	protocol.registerSchemesAsPrivileged( [
		{
			scheme: SHELL_SCHEME,
			privileges: {
				secure: true,
				standard: true,
			},
		},
	] );
}

const HTML_ESCAPES = {
	'&': '&amp;',
	'<': '&lt;',
	'>': '&gt;',
	'"': '&quot;',
	"'": '&#39;',
};

// Fills a page's `{{name}}` slots. Each value is escaped, and a slot with no
// value is left empty.
function renderShellPage( template, values = {} ) {
	return template.replace( /\{\{(\w+)\}\}/g, ( match, name ) =>
		String( values[ name ] ?? '' ).replace(
			/[&<>"']/g,
			( character ) => HTML_ESCAPES[ character ]
		)
	);
}

// `pageValues` returns what the pages show for this launch. It's asked on every
// request, so an error page uses the look read since the loading page.
function installShellProtocol(
	runtimeSession,
	{ loadingPage, errorPage, pageValues = () => ( {} ) }
) {
	const pages = new Map( [
		[ LOADING_URL, fs.readFileSync( loadingPage, 'utf8' ) ],
		[ ERROR_URL, fs.readFileSync( errorPage, 'utf8' ) ],
	] );

	runtimeSession.protocol.handle( SHELL_SCHEME, ( request ) => {
		const template = pages.get( request.url );
		if ( template === undefined ) {
			return new Response( 'Not found', {
				status: 404,
				headers: {
					'Content-Type': 'text/plain; charset=utf-8',
					'X-Content-Type-Options': 'nosniff',
				},
			} );
		}
		return new Response( renderShellPage( template, pageValues() ), {
			status: 200,
			headers: RESPONSE_HEADERS,
		} );
	} );
}

// A shell page that fails to load must not stop Cortext from starting.
async function loadShellPage( win, url ) {
	try {
		await win.loadURL( url );
	} catch ( error ) {
		console.error( `[cortext-desktop] failed to load ${ url }:`, error );
	}
}

module.exports = {
	ERROR_URL,
	LOADING_URL,
	SHELL_SCHEME,
	installShellProtocol,
	loadShellPage,
	registerShellScheme,
	renderShellPage,
};
