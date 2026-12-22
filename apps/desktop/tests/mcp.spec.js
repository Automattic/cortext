/**
 * Checks the connection for AI tools against the real snapshot: the MCP
 * Adapter it includes, and the PHP that ships with the app.
 *
 * Requires `apps/desktop/snapshot.zip`, like the launch test.
 */
const { test, expect } = require( '@playwright/test' );
const { execFileSync, spawn } = require( 'node:child_process' );
const { mkdtempSync, rmSync } = require( 'node:fs' );
const os = require( 'node:os' );
const path = require( 'node:path' );
const readline = require( 'node:readline' );
const { phpExecutable } = require( '../lib/runtime' );
const { ensureSiteFromSnapshot } = require( '../lib/site-refresh' );

const APP_PATH = path.resolve( __dirname, '..' );

test( 'an AI tool can use the site with Cortext closed', async () => {
	const siteRoot = mkdtempSync(
		path.join( os.tmpdir(), 'cortext-desktop-mcp-' )
	);
	let relay = null;

	try {
		await ensureSiteFromSnapshot( {
			snapshotZip: path.join( APP_PATH, 'snapshot.zip' ),
			siteRoot,
			version: '0.0.0',
		} );
		relay = spawn( phpExecutable( APP_PATH ), [
			path.join( APP_PATH, 'runtime/mcp/relay.php' ),
			siteRoot,
		] );
		const answers = readline
			.createInterface( { input: relay.stdout } )
			[ Symbol.asyncIterator ]();
		const ask = async ( id, method, params = {} ) => {
			relay.stdin.write(
				JSON.stringify( { jsonrpc: '2.0', id, method, params } ) + '\n'
			);
			return JSON.parse( ( await answers.next() ).value );
		};

		const introduction = await ask( 1, 'initialize', {
			protocolVersion: '2025-11-25',
			capabilities: {},
			clientInfo: { name: 'cortext-e2e', version: '1' },
		} );
		expect( introduction.result.capabilities ).toHaveProperty( 'tools' );

		const toolNames = async () =>
			( await ask( 2, 'tools/list' ) ).result.tools.map(
				( { name } ) => name
			);
		const readTools = [
			'cortext-documents-query',
			'cortext-document-get',
			'cortext-collections-query',
			'cortext-collection-documents-query',
		];
		expect( await toolNames() ).toEqual( readTools );

		// Abilities need a user, and this one answers with the local admin.
		const answer = await ask( 3, 'tools/call', {
			name: 'cortext-documents-query',
			arguments: {},
		} );
		expect( answer.result.isError ).toBeFalsy();
		expect(
			JSON.parse( answer.result.content[ 0 ].text ).items.length
		).toBeGreaterThan( 0 );

		const create = {
			name: 'cortext-document-create',
			arguments: { title: 'From an AI tool' },
		};
		expect( await ask( 4, 'tools/call', create ) ).toHaveProperty(
			'error'
		);

		// Same as the switch in Settings.
		execFileSync( phpExecutable( APP_PATH ), [
			'-r',
			`putenv( 'CORTEXT_DESKTOP_RUNTIME_ORIGIN=http://127.0.0.1:1' );
			require $argv[1];
			Cortext\\Abilities\\AiTools::set_can_change( true );`,
			path.join( siteRoot, 'wordpress/wp-load.php' ),
		] );
		expect( await toolNames() ).toEqual(
			expect.arrayContaining( [ ...readTools, create.name ] )
		);
		const created = await ask( 5, 'tools/call', create );
		expect( created.result.isError ).toBeFalsy();
		expect( created.result.content[ 0 ].text ).not.toContain( '127.0.0.1' );
	} finally {
		relay?.kill();
		rmSync( siteRoot, { recursive: true, force: true, maxRetries: 3 } );
	}
} );
