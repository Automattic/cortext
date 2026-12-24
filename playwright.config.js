/**
 * Playwright config for Cortext e2e tests.
 *
 * Extends the @wordpress/scripts default config. Resolves WP_BASE_URL from:
 *   1. env var (CI sets this explicitly)
 *   2. .wp-env.override.json WP_HOME, then port (per-worktree local dev)
 *   3. wp-env default 8889 (Playground has no separate tests env)
 */

// Resolve before requiring the base config, which reads WP_BASE_URL at load time.
function resolveBaseURL() {
	if ( process.env.WP_BASE_URL ) {
		return process.env.WP_BASE_URL;
	}
	try {
		const override = require( './.wp-env.override.json' );
		if ( override.config?.WP_HOME ) {
			return override.config.WP_HOME;
		}
		if ( override.port ) {
			return `http://localhost:${ override.port }`;
		}
	} catch {
		// File is gitignored; absent on CI.
	}
	return 'http://localhost:8889';
}

process.env.WP_BASE_URL = resolveBaseURL();

const { defineConfig } = require( '@playwright/test' );
const baseConfig = require( '@wordpress/scripts/config/playwright.config.js' );

module.exports = defineConfig( {
	...baseConfig,
	testDir: './tests/e2e/specs',
	globalSetup: require.resolve( './tests/e2e/global-setup.js' ),
	// wp-env is started explicitly by the developer / CI.
	webServer: undefined,
	// Shard by test rather than by file so one large spec doesn't pin a
	// shard. Still one worker: tests share a single WordPress database.
	fullyParallel: true,
	retries: process.env.CI ? 1 : 0,
	use: {
		...baseConfig.use,
		video: 'off',
		// Tracing every test to keep only the failures makes them all slower.
		trace: 'on-first-retry',
	},
} );
