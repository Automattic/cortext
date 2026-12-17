import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire( import.meta.url );
const {
	ERROR_URL,
	LOADING_URL,
	SHELL_SCHEME,
	installShellProtocol,
	loadShellPage,
	registerShellScheme,
	renderShellPage,
} = require( '../lib/shell-protocol' );

test( 'registers only the required shell scheme privileges', () => {
	let schemes;
	registerShellScheme( {
		registerSchemesAsPrivileged( value ) {
			schemes = value;
		},
	} );

	assert.deepEqual( schemes, [
		{
			scheme: SHELL_SCHEME,
			privileges: {
				secure: true,
				standard: true,
			},
		},
	] );
} );

test( 'serves only the loading and error pages with the shell CSP', async () => {
	const tempRoot = mkdtempSync(
		path.join( os.tmpdir(), 'cortext-shell-protocol-' )
	);
	const loadingPage = path.join( tempRoot, 'loading.html' );
	const errorPage = path.join( tempRoot, 'error.html' );
	writeFileSync( loadingPage, '<h1>Loading</h1>' );
	writeFileSync( errorPage, '<h1>Error</h1>' );
	let handler;

	try {
		installShellProtocol(
			{
				protocol: {
					handle( scheme, installedHandler ) {
						assert.equal( scheme, SHELL_SCHEME );
						handler = installedHandler;
					},
				},
			},
			{ loadingPage, errorPage }
		);

		for ( const [ url, expected ] of [
			[ LOADING_URL, '<h1>Loading</h1>' ],
			[ ERROR_URL, '<h1>Error</h1>' ],
		] ) {
			const response = await handler( { url } );
			assert.equal( response.status, 200 );
			assert.equal( await response.text(), expected );
			assert.equal(
				response.headers.get( 'content-security-policy' ),
				"default-src 'none'; style-src 'unsafe-inline'; img-src data:"
			);
			assert.equal(
				response.headers.get( 'x-content-type-options' ),
				'nosniff'
			);
		}

		for ( const url of [
			`${ LOADING_URL }?unexpected=1`,
			`${ SHELL_SCHEME }://app/not-found`,
			`${ SHELL_SCHEME }://other/loading`,
		] ) {
			const response = await handler( { url } );
			assert.equal( response.status, 404 );
		}
	} finally {
		rmSync( tempRoot, { recursive: true, force: true } );
	}
} );

test( 'fills a page with this launch’s values, escaped', async () => {
	const tempRoot = mkdtempSync(
		path.join( os.tmpdir(), 'cortext-shell-protocol-' )
	);
	const loadingPage = path.join( tempRoot, 'loading.html' );
	const errorPage = path.join( tempRoot, 'error.html' );
	writeFileSync( loadingPage, '<p style="color: {{text}}">{{status}}</p>' );
	writeFileSync( errorPage, '<p>{{status}}</p>' );
	let handler;
	let status = 'Setting up';

	try {
		installShellProtocol(
			{
				protocol: {
					handle( scheme, installedHandler ) {
						handler = installedHandler;
					},
				},
			},
			{
				loadingPage,
				errorPage,
				pageValues: () => ( { status, text: '#fff' } ),
			}
		);

		let response = await handler( { url: LOADING_URL } );
		assert.equal(
			await response.text(),
			'<p style="color: #fff">Setting up</p>'
		);

		status = 'Updating';
		response = await handler( { url: ERROR_URL } );
		assert.equal( await response.text(), '<p>Updating</p>' );
	} finally {
		rmSync( tempRoot, { recursive: true, force: true } );
	}
} );

test( 'escapes values and empties slots it has no value for', () => {
	assert.equal(
		renderShellPage( '<p>{{status}}</p><p>{{note}}</p>', {
			status: '<b>"Tom" & Jerry\'s</b>',
		} ),
		'<p>&lt;b&gt;&quot;Tom&quot; &amp; Jerry&#39;s&lt;/b&gt;</p><p></p>'
	);
} );

test( 'fills every slot of the real loading and error pages', () => {
	const { launchMessage, shellColors } = require( '../lib/shell-appearance' );
	const values = {
		colorScheme: 'light',
		...shellColors( undefined, 'light' ),
		...launchMessage( 'setup' ),
		icon: 'data:image/png;base64,AAAA',
	};

	for ( const page of [ 'loading.html', 'error.html' ] ) {
		const html = renderShellPage(
			readFileSync(
				path.join( import.meta.dirname, '..', page ),
				'utf8'
			),
			values
		);
		assert.doesNotMatch( html, /\{\{/, page );
		assert.match( html, /background: #ffffff;/, page );
	}
} );

test( 'logs a shell page that fails to load instead of throwing', async ( t ) => {
	const logged = t.mock.method( console, 'error', () => {} );
	const win = {
		loadURL: async () => {
			throw new Error( 'ERR_UNEXPECTED (-9)' );
		},
	};

	await loadShellPage( win, LOADING_URL );
	assert.equal( logged.mock.callCount(), 1 );
} );
