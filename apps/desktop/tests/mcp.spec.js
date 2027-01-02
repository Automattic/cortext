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

// Does the same as the switch in Settings.
function turn( siteRoot, on ) {
	execFileSync( phpExecutable( APP_PATH ), [
		'-r',
		`putenv( 'CORTEXT_DESKTOP_RUNTIME_ORIGIN=http://127.0.0.1:1' );
		require $argv[1];
		\\Cortext\\Abilities\\AiTools::turn( '1' === $argv[2] );`,
		path.join( siteRoot, 'wordpress/wp-load.php' ),
		on ? '1' : '0',
	] );
}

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

		const { result } = await ask( 2, 'tools/list' );
		expect( result.tools.map( ( { name } ) => name ) ).toEqual( [
			'cortext-documents-query',
			'cortext-document-get',
			'cortext-collections-query',
			'cortext-collection-documents-query',
		] );

		const query = ( id ) =>
			ask( id, 'tools/call', {
				name: 'cortext-documents-query',
				arguments: {},
			} );
		const expectRefusal = ( { result: refusal } ) => {
			expect( refusal.isError ).toBe( true );
			expect( refusal.content ).toHaveLength( 1 );
			expect( refusal.content[ 0 ].text ).toContain( 'is turned off' );
		};
		expectRefusal( await query( 'before' ) );
		turn( siteRoot, true );

		// Abilities need a user, and this one answers with the local admin.
		const answer = await query( 3 );
		expect( answer.result.isError ).toBeFalsy();
		expect(
			JSON.parse( answer.result.content[ 0 ].text ).items.length
		).toBeGreaterThan( 0 );

		// The abilities that make changes can't be called by name either.
		const refused = await ask( 4, 'tools/call', {
			name: 'cortext-document-create',
			arguments: { title: 'From an AI tool' },
		} );
		expect( refused.error.message ).toContain( 'Tool not found' );

		turn( siteRoot, false );
		expectRefusal( await query( 'after' ) );
	} finally {
		relay?.kill();
		rmSync( siteRoot, { recursive: true, force: true, maxRetries: 3 } );
	}
} );
