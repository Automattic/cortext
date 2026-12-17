import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire( import.meta.url );
const {
	DEFAULT_COLORS,
	launchMessage,
	rememberShown,
	shellColors,
	shellScheme,
} = require( '../lib/shell-appearance' );

const gazetteDark = {
	background: 'rgb(28, 26, 22)',
	text: 'rgb(242, 234, 220)',
	muted: 'rgba(242, 234, 220, 0.6)',
};

test( 'follows the system until a scheme is picked', () => {
	assert.equal( shellScheme( undefined, false ), 'light' );
	assert.equal( shellScheme( undefined, true ), 'dark' );
	assert.equal( shellScheme( { preference: 'auto' }, true ), 'dark' );
	assert.equal( shellScheme( { preference: 'light' }, true ), 'light' );
	assert.equal( shellScheme( { preference: 'dark' }, false ), 'dark' );
	assert.equal( shellScheme( { preference: 'sepia' }, false ), 'light' );
} );

test( 'uses the Cortext look until it has seen another one', () => {
	assert.deepEqual( shellColors( undefined, 'dark' ), DEFAULT_COLORS.dark );
	assert.deepEqual(
		shellColors( { colors: { dark: gazetteDark } }, 'dark' ),
		gazetteDark
	);
	assert.deepEqual(
		shellColors( { colors: { dark: gazetteDark } }, 'light' ),
		DEFAULT_COLORS.light
	);
} );

test( 'keeps only colors it can put in a stylesheet', () => {
	assert.deepEqual(
		shellColors(
			{
				colors: {
					light: {
						background: 'red; } body { display: none',
						text: '#123',
						muted: 'url(https://example.test)',
					},
				},
			},
			'light'
		),
		{ ...DEFAULT_COLORS.light, text: '#123' }
	);
} );

test( 'remembers the colors of the scheme the app showed', () => {
	const remembered = rememberShown(
		undefined,
		{ scheme: 'dark', preference: 'auto', ...gazetteDark },
		true
	);

	assert.deepEqual( remembered, {
		preference: 'auto',
		colors: { dark: gazetteDark },
	} );
	assert.deepEqual(
		rememberShown(
			remembered,
			{
				scheme: 'light',
				preference: 'auto',
				background: '#fff',
				text: '#000',
				muted: '#666',
			},
			false
		).colors,
		{
			dark: gazetteDark,
			light: { background: '#fff', text: '#000', muted: '#666' },
		}
	);
} );

test( 'works out a scheme picked since the page loaded', () => {
	const shown = ( scheme, preference ) => ( { scheme, preference } );

	// Picked dark while the system is light.
	assert.equal(
		rememberShown( undefined, shown( 'dark', 'auto' ), false ).preference,
		'dark'
	);
	// Went back to following a dark system.
	assert.equal(
		rememberShown( undefined, shown( 'dark', 'light' ), true ).preference,
		'auto'
	);
	// Still on the light pick, whatever the system shows.
	assert.equal(
		rememberShown( undefined, shown( 'light', 'light' ), true ).preference,
		'light'
	);
} );

test( 'leaves what it knew when the page shows no scheme', () => {
	const remembered = { preference: 'dark', colors: {} };

	assert.equal( rememberShown( remembered, null, false ), remembered );
	assert.equal(
		rememberShown( remembered, { scheme: undefined }, false ),
		remembered
	);
} );

test( 'only explains the wait when the site is being set up', () => {
	assert.match(
		launchMessage( {
			hasSite: false,
			siteVersion: null,
			appVersion: '0.8.0',
		} ).status,
		/Setting up/
	);
	assert.match(
		launchMessage( {
			hasSite: true,
			siteVersion: '0.7.0',
			appVersion: '0.8.0',
		} ).status,
		/Updating/
	);
	assert.deepEqual(
		launchMessage( {
			hasSite: true,
			siteVersion: '0.8.0',
			appVersion: '0.8.0',
		} ),
		{ status: '', note: '' }
	);
} );
