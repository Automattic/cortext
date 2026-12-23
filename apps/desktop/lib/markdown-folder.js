const fs = require( 'fs' );
const path = require( 'path' );

const DEBOUNCE_MS = 300;
// A bit over what a file has to stay the same to count as saved.
const SETTLE_MS = 2500;

// The server does long work a bit per request, and answers one request at a
// time: the pause lets the ones from the page in between.
const PAUSE_MS = 50;

// During long work the page hears what changed this often: every time, it
// loads its lists again.
const NEWS_MS = 3000;

// A request can fail because of one document, which the server leaves out
// after it brings it down twice. So ask again, but not forever.
const RETRIES = 5;
const RETRY_MS = 1000;

// The server touches this file when a save left files to write.
const ID_FILE = '.cortext';

// What the server says about files that didn't change anything in the page.
const QUIET = [ 'unchanged', 'written', 'hidden', 'missing' ];

// The lists of IDs the page hears about: documents that changed, images with a
// new look, and the documents that show those.
const TOLD = [ 'documents', 'images', 'looks' ];

// Hidden parts cover the server's own `.trash` folder, the temp files it
// writes before a rename, and folders like `.git` or `.obsidian`.
function isVisiblePath( relativePath ) {
	if ( typeof relativePath !== 'string' ) {
		return false;
	}
	const parts = relativePath.split( /[\\/]+/ ).filter( Boolean );
	return (
		parts.length > 0 && parts.every( ( part ) => ! part.startsWith( '.' ) )
	);
}

// Files the server keeps for itself by name, though they may be hidden: the
// order of a folder's documents, and templates.
function isOwnPath( relativePath, own ) {
	const parts = String( relativePath )
		.split( /[\\/]+/ )
		.filter( Boolean );
	return (
		parts.some( ( part ) => own.includes( part ) ) &&
		parts.every(
			( part ) => own.includes( part ) || ! part.startsWith( '.' )
		)
	);
}

// The server reads `.md` files only.
function isWatchedPath( relativePath ) {
	return (
		isVisiblePath( relativePath ) &&
		relativePath.toLowerCase().endsWith( '.md' )
	);
}

// Images are told apart by their extension; the server says which ones it
// takes.
function isImagePath( relativePath, types ) {
	return (
		isVisiblePath( relativePath ) &&
		types.includes( path.extname( relativePath ).slice( 1 ).toLowerCase() )
	);
}

function isOtherFile( absolutePath ) {
	try {
		return ! fs.statSync( absolutePath ).isDirectory();
	} catch {
		return false;
	}
}

function toFolderPath( relativePath ) {
	return relativePath
		.split( /[\\/]+/ )
		.filter( Boolean )
		.join( '/' );
}

// A response is worth telling the page about when a file changed a document,
// an image has a new look, or the list of conflicts moved. `log` counts files
// by what happened.
function hasNews( response, previousConflicts ) {
	return (
		Object.keys( response?.log || {} ).some(
			( status ) => ! QUIET.includes( status )
		) ||
		TOLD.some( ( name ) => ( response?.[ name ]?.length ?? 0 ) > 0 ) ||
		JSON.stringify( response?.conflicts ?? [] ) !==
			JSON.stringify( previousConflicts )
	);
}

function startWatcher( watch, root, onPath ) {
	const listener = ( _event, filename ) => {
		if ( filename ) {
			onPath( filename.toString() );
		}
	};
	try {
		return watch( root, { recursive: true }, listener );
	} catch ( error ) {
		// Node before 20 can't watch recursively on Linux. Watch the top level
		// rather than nothing; the next launch's catch-up reads the rest.
		if ( error?.code !== 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM' ) {
			throw error;
		}
		return watch( root, listener );
	}
}

function createMarkdownFolder( {
	origin,
	authHeader,
	authToken,
	onChanged = () => {},
	onEnabledChange = () => {},
	onProgress = () => {},
	fetch = globalThis.fetch,
	watch = fs.watch,
	isFile = isOtherFile,
	debounceMs = DEBOUNCE_MS,
	settleMs = SETTLE_MS,
	now = Date.now,
} ) {
	let watcher = null;
	let folderRoot = null;
	let timer = null;
	let busy = false;
	let pending = new Set();
	let conflicts = [];
	let own = [];
	let types = [];
	let enabled = false;
	let left = 0;
	let total = 0;
	let doing = '';
	let asked = false;
	let isWorking = false;
	let news = null;
	let toldAt = 0;
	let failures = 0;
	let unsettled = new Set();
	let settleTimer = null;

	function setEnabled( value ) {
		if ( value === enabled ) {
			return;
		}
		enabled = value;
		if ( ! enabled ) {
			close();
		}
		onEnabledChange( enabled );
	}

	// The site has plain permalinks, so `/wp-json/` isn't there: it answers
	// with a page.
	async function request( method, route, body ) {
		const response = await fetch(
			`${ origin }/index.php?rest_route=/cortext/v1${ route }`,
			{
				method,
				headers: {
					[ authHeader ]: authToken,
					...( body ? { 'Content-Type': 'application/json' } : {} ),
				},
				body: body ? JSON.stringify( body ) : undefined,
			}
		);
		const data = await response.json().catch( () => null );
		if ( ! response.ok ) {
			const error = new Error(
				data?.message ||
					`Request failed with status ${ response.status }`
			);
			error.code = data?.code;
			throw error;
		}
		if ( ! data ) {
			throw new Error( 'Cortext gave no answer about the folder' );
		}
		return data;
	}

	function report( response ) {
		own = response?.own ?? own;
		types = response?.types ?? types;
		left = response?.left ?? 0;
		if ( response?.doing !== doing ) {
			// Reading what's in the folder starts once every file is written.
			doing = response?.doing;
			total = 0;
		}
		if ( hasNews( response, conflicts ) ) {
			news = {
				log: { ...news?.log, ...response.log },
				...Object.fromEntries(
					TOLD.map( ( name ) => [
						name,
						[
							...new Set( [
								...( news?.[ name ] ?? [] ),
								...( response[ name ] ?? [] ),
							] ),
						],
					] )
				),
			};
		}
		conflicts = response?.conflicts ?? [];
		lookAgain( response?.unsettled ?? [] );
		if ( news && ( left === 0 || now() - toldAt >= NEWS_MS ) ) {
			onChanged( { ...news, conflicts } );
			news = null;
			toldAt = now();
		}
		setEnabled( Boolean( response?.enabled ) );
		reportProgress();
	}

	// Files another app may still be saving. Nothing says when it's done if
	// it already was, so they're asked about again.
	function lookAgain( paths ) {
		if ( ! watcher || ! paths.length ) {
			return;
		}
		paths.forEach( ( item ) => unsettled.add( item ) );
		clearTimeout( settleTimer );
		settleTimer = setTimeout( () => {
			unsettled.forEach( ( item ) => pending.add( item ) );
			unsettled = new Set();
			if ( ! busy && ! timer ) {
				schedule();
			}
		}, settleMs );
	}

	// How the long work goes: `done` from 0 to 1, what's `left`, and whether
	// it's `writing` or `reading`. Null once there's none.
	function reportProgress() {
		if ( left === 0 ) {
			if ( isWorking ) {
				onProgress( null );
			}
			isWorking = false;
			total = 0;
			return;
		}
		total = Math.max( total, left );
		isWorking = true;
		onProgress( { done: 1 - left / total, left, doing } );
	}

	function schedule( delay = debounceMs ) {
		clearTimeout( timer );
		timer = setTimeout( flush, delay );
	}

	// One request at a time. Paths that arrive meanwhile wait for the next one.
	async function exclusive( task, paths = [] ) {
		busy = true;
		try {
			report( await task() );
			failures = 0;
		} catch ( error ) {
			console.error( '[cortext-desktop] markdown folder:', error );
			failures++;
			if ( error?.code === 'cortext_folder_off' ) {
				// Turned off from somewhere else: stop reporting files.
				setEnabled( false );
			} else if ( failures < RETRIES ) {
				paths.forEach( ( item ) => pending.add( item ) );
				asked = true;
			} else {
				// The work stays where it was for the next launch, or change.
				failures = 0;
				left = 0;
				reportProgress();
			}
		} finally {
			busy = false;
			if ( watcher && ! timer && hasMore() ) {
				schedule( failures > 0 ? RETRY_MS : PAUSE_MS );
			}
		}
	}

	function hasMore() {
		return pending.size > 0 || left > 0 || asked;
	}

	async function flush() {
		timer = null;
		if ( busy || ! hasMore() ) {
			return;
		}
		const paths = [ ...pending ];
		pending = new Set();
		asked = false;
		await exclusive(
			() =>
				paths.length
					? request( 'POST', '/folder/changes', { paths } )
					: request( 'POST', '/folder/work' ),
			paths
		);
	}

	function onPath( root, relativePath ) {
		if ( relativePath === ID_FILE ) {
			asked = true;
		} else if (
			isWatchedPath( relativePath ) ||
			isOwnPath( relativePath, own ) ||
			isImagePath( relativePath, types ) ||
			// A folder moved, renamed or deleted: macOS names it, not the
			// files in it. One that's gone can't be told from another file.
			( isVisiblePath( relativePath ) &&
				! isFile( path.join( root, relativePath ) ) )
		) {
			pending.add( toFolderPath( relativePath ) );
		} else {
			return;
		}
		// During long work the next request is already on its way.
		if ( ! busy && ! ( timer && left > 0 ) ) {
			schedule();
		}
	}

	function close() {
		clearTimeout( timer );
		clearTimeout( settleTimer );
		timer = null;
		unsettled = new Set();
		pending = new Set();
		asked = false;
		left = 0;
		reportProgress();
		if ( watcher ) {
			try {
				watcher.close();
			} catch ( error ) {
				console.error( '[cortext-desktop] markdown folder:', error );
			}
			watcher = null;
		}
	}

	function start( root ) {
		close();
		folderRoot = root;
		try {
			watcher = startWatcher( watch, root, ( changed ) =>
				onPath( root, changed )
			);
			watcher.on?.( 'error', ( error ) => {
				console.error( '[cortext-desktop] markdown folder:', error );
				close();
			} );
		} catch ( error ) {
			console.error( `[cortext-desktop] can't watch ${ root }:`, error );
			watcher = null;
		}
	}

	async function getState() {
		const state = await request( 'GET', '/folder' );
		conflicts = state?.conflicts ?? [];
		own = state?.own ?? own;
		types = state?.types ?? types;
		enabled = Boolean( state?.enabled );
		return state;
	}

	// Watches the folder and catches up on what changed while Cortext was
	// closed.
	async function resume( root ) {
		start( root );
		await exclusive( () => request( 'POST', '/folder/sync' ) );
	}

	// POST /folder starts writing and reading every file; the rest follows,
	// watching meanwhile.
	async function choose( folderPath ) {
		const state = await request( 'POST', '/folder', { path: folderPath } );
		if ( state?.enabled && state.path ) {
			start( state.path );
		}
		report( state );
		if ( watcher && left > 0 ) {
			schedule( PAUSE_MS );
		}
		return state;
	}

	async function stop() {
		close();
		folderRoot = null;
		const state = await request( 'DELETE', '/folder' );
		report( state );
		return state;
	}

	// The absolute path of a file of the folder, or null for one that isn't
	// there, is hidden or is somewhere else.
	function find( relativePath ) {
		if ( ! folderRoot || ! isVisiblePath( relativePath ) ) {
			return null;
		}
		const file = path.join( folderRoot, relativePath );
		return isFile( file ) ? file : null;
	}

	return {
		choose,
		close,
		find,
		getState,
		isEnabled: () => enabled,
		isWatching: () => watcher !== null,
		resume,
		start,
		stop,
	};
}

module.exports = { createMarkdownFolder, isWatchedPath };
