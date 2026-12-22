const { spawn } = require( 'child_process' );
const path = require( 'path' );
const readline = require( 'readline' );
const { phpExecutable } = require( './runtime' );

// How long to wait for the messages in progress. They take well under a second.
const HOLD_TIMEOUT_MS = 10000;

// Keeps AI tools connected to the site from reading or changing it until the
// returned function runs. They wait meanwhile. The lock belongs to a PHP
// process because Node can't take one, and both sides need the same kind.
async function holdSite( { appDir, siteRoot, timeoutMs = HOLD_TIMEOUT_MS } ) {
	const child = spawn(
		phpExecutable( appDir ),
		[ path.join( appDir, 'runtime/mcp/hold.php' ), siteRoot ],
		{ stdio: [ 'pipe', 'pipe', 'inherit' ], windowsHide: true }
	);
	const exited = new Promise( ( resolve ) => {
		child.once( 'close', resolve );
	} );

	let timer;
	try {
		await new Promise( ( resolve, reject ) => {
			// PHP can print warnings of its own, so wait for the exact line.
			readline
				.createInterface( { input: child.stdout } )
				.on( 'line', ( line ) => line === 'held' && resolve() );
			child.once( 'error', reject );
			child.once( 'exit', () =>
				reject( new Error( 'The site could not be held.' ) )
			);
			timer = setTimeout(
				() => reject( new Error( 'An AI tool is using the site.' ) ),
				timeoutMs
			);
		} );
	} catch ( error ) {
		child.kill();
		throw error;
	} finally {
		clearTimeout( timer );
	}

	return async () => {
		child.stdin.end();
		await exited;
	};
}

module.exports = { holdSite };
