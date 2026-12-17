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
	const remembered = rememberShown( undefined, {
		scheme: 'dark',
		preference: 'auto',
		...gazetteDark,
	} );

	assert.deepEqual( remembered, {
		preference: 'auto',
		colors: { dark: gazetteDark },
	} );
	assert.deepEqual(
		rememberShown( remembered, {
			scheme: 'light',
			preference: 'auto',
			background: '#fff',
			text: '#000',
			muted: '#666',
		} ).colors,
		{
			dark: gazetteDark,
			light: { background: '#fff', text: '#000', muted: '#666' },
		}
	);
} );

test( 'keeps the preference the page has, even while it previews the other scheme', () => {
	// Following the system, with Appearance previewing dark.
	assert.equal(
		rememberShown( undefined, { scheme: 'dark', preference: 'auto' } )
			.preference,
		'auto'
	);
	assert.equal(
		rememberShown( undefined, { scheme: 'light', preference: 'dark' } )
			.preference,
		'dark'
	);
	assert.equal(
		rememberShown( undefined, { scheme: 'light', preference: 'sepia' } )
			.preference,
		'auto'
	);
} );

test( 'leaves what it knew when the page shows no scheme', () => {
	const remembered = { preference: 'dark', colors: {} };

	assert.equal( rememberShown( remembered, null ), remembered );
	assert.equal(
		rememberShown( remembered, { scheme: undefined } ),
		remembered
	);
} );

test( 'only explains the wait when the site is set up or updated', () => {
	assert.match( launchMessage( 'setup' ).status, /Setting up/ );
	assert.match( launchMessage( 'update' ).status, /Updating/ );
	assert.deepEqual( launchMessage( null ), { status: '', note: '' } );
} );
