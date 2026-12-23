const fs = require( 'node:fs' );
const path = require( 'node:path' );

/**
 * Tells the page when an AI tool connects, reads or leaves. The connections
 * run outside the app and note what they do in files next to the site (see
 * runtime/mcp/ledger.php), so watching them saves asking over and over.
 *
 * @param {Object}   options
 * @param {string}   options.siteRoot Folder that holds the desktop site.
 * @param {Function} options.onChange Called after changes, at most once per
 *                                    `waitMs`.
 * @param {number}   options.waitMs   Time to gather changes.
 * @return {Function} Stops watching.
 */
function watchAiTools( { siteRoot, onChange, waitMs = 300 } ) {
	const folder = path.join( siteRoot, '.ai-tools' );
	fs.mkdirSync( folder, { recursive: true, mode: 0o700 } );
	let timer = null;
	const watcher = fs.watch( folder, { persistent: false }, () => {
		timer ??= setTimeout( () => {
			timer = null;
			onChange();
		}, waitMs );
	} );
	watcher.on( 'error', ( error ) =>
		console.error( '[cortext-desktop] AI tools:', error )
	);
	return () => {
		clearTimeout( timer );
		watcher.close();
	};
}

module.exports = { watchAiTools };
