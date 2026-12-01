const fs = require( 'fs' );
const path = require( 'path' );
const { execFileSync } = require( 'child_process' );

const baseGlobalSetup = require( '@wordpress/scripts/config/playwright/global-setup.js' );
const { RequestUtils } = require( '@wordpress/e2e-test-utils-playwright' );

/**
 * Turns the guided tour off for the admin user every spec shares, so its steps
 * don't show up over the screens under test. The tour spec uses its own users.
 *
 * @param {string} storageStatePath
 * @param {string} baseURL
 */
async function turnTourOff( storageStatePath, baseURL ) {
	const requestUtils = await RequestUtils.setup( {
		baseURL,
		storageStatePath,
	} );
	await requestUtils.rest( {
		method: 'PUT',
		path: '/cortext/v1/tour',
		data: { off: true, done: [] },
	} );
	await requestUtils.request.dispose();
}

const projectRoot = path.resolve( __dirname, '../..' );

function readWpEnvPort( configPath ) {
	try {
		const resolvedPath = path.resolve( projectRoot, configPath );
		const config = JSON.parse( fs.readFileSync( resolvedPath, 'utf8' ) );
		return config.port ? Number( config.port ) : null;
	} catch {
		return null;
	}
}

function baseUrlPort( baseURL ) {
	try {
		const { port, protocol } = new URL( baseURL );
		if ( port ) {
			return Number( port );
		}
		return protocol === 'https:' ? 443 : 80;
	} catch {
		return null;
	}
}

function resolveWpEnvConfig( baseURL ) {
	if ( process.env.WP_ENV_CONFIG ) {
		return process.env.WP_ENV_CONFIG;
	}

	const port = baseUrlPort( baseURL );
	if ( port && port === readWpEnvPort( '.wp-env.test.json' ) ) {
		return '.wp-env.test.json';
	}

	if ( port && port === readWpEnvPort( '.wp-env.override.json' ) ) {
		return null;
	}

	if ( port && port === readWpEnvPort( '.wp-env.json' ) ) {
		return null;
	}

	return false;
}

function runWpCli( args, wpEnvConfig, options = {} ) {
	const wpEnvBin = path.join(
		projectRoot,
		'node_modules',
		'.bin',
		process.platform === 'win32' ? 'wp-env.cmd' : 'wp-env'
	);
	const configArgs = wpEnvConfig ? [ '--config', wpEnvConfig ] : [];

	execFileSync( wpEnvBin, [ ...configArgs, 'run', 'cli', 'wp', ...args ], {
		cwd: projectRoot,
		stdio: 'inherit',
		...options,
	} );
}

function deactivateLocalAutologin( wpEnvConfig ) {
	try {
		runWpCli( [ 'plugin', 'deactivate', 'dev-autologin' ], wpEnvConfig, {
			stdio: 'ignore',
		} );
	} catch {
		// The local dev-autologin plugin only exists in some wp-env overrides.
	}
}

function flushRewriteRules( wpEnvConfig ) {
	runWpCli( [ 'rewrite', 'flush' ], wpEnvConfig );
}

/**
 * @param {import('@playwright/test').FullConfig} config
 * @return {Promise<void>}
 */
async function globalSetup( config ) {
	await baseGlobalSetup( config );
	const { storageState, baseURL } = config.projects[ 0 ].use;

	const wpEnvConfig = resolveWpEnvConfig( baseURL );
	if ( wpEnvConfig !== false ) {
		deactivateLocalAutologin( wpEnvConfig );
		flushRewriteRules( wpEnvConfig );
	}

	if ( typeof storageState !== 'string' || ! baseURL ) {
		return;
	}

	await turnTourOff( storageState, baseURL );
}

module.exports = globalSetup;
