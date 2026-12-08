const fs = require( 'fs' );

const DEBOUNCE_MS = 300;

// The server reads `.md` files only. Hidden parts cover its own `.trash`
// folder, the temp files it writes before a rename, and folders like `.git`.
function isWatchedPath( relativePath ) {
	if ( typeof relativePath !== 'string' || relativePath === '' ) {
		return false;
	}
	const parts = relativePath.split( /[\\/]+/ ).filter( Boolean );
	return (
		parts.length > 0 &&
		parts.every( ( part ) => ! part.startsWith( '.' ) ) &&
		parts[ parts.length - 1 ].toLowerCase().endsWith( '.md' )
	);
}

function toFolderPath( relativePath ) {
	return relativePath
		.split( /[\\/]+/ )
		.filter( Boolean )
		.join( '/' );
}

// A response is worth telling the page about when a file changed a document,
// or the list of conflicts moved. `log` is a status per path from
// /folder/changes and a count per status from /folder/sync; both key the
// statuses or paths, so anything but `unchanged` is news.
function hasNews( response, previousConflicts ) {
	const log = response?.log || {};
	const statuses = Object.entries( log ).map( ( [ key, value ] ) =>
		typeof value === 'number' ? key : value
	);
	return (
		statuses.some( ( status ) => status !== 'unchanged' ) ||
		( response?.documents?.length ?? 0 ) > 0 ||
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
	fetch = globalThis.fetch,
	watch = fs.watch,
	debounceMs = DEBOUNCE_MS,
} ) {
	let watcher = null;
	let timer = null;
	let busy = false;
	let pending = new Set();
	let conflicts = [];
	let enabled = false;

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

	async function request( method, route, body ) {
		const response = await fetch(
			`${ origin }/wp-json/cortext/v1${ route }`,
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
		return data;
	}

	function report( response ) {
		const news = hasNews( response, conflicts );
		conflicts = response?.conflicts ?? [];
		if ( news ) {
			onChanged( {
				log: response.log ?? {},
				documents: response.documents ?? [],
				conflicts,
			} );
		}
		setEnabled( Boolean( response?.enabled ) );
	}

	function schedule() {
		clearTimeout( timer );
		timer = setTimeout( flush, debounceMs );
	}

	// One request at a time. Paths that arrive meanwhile wait for the next one.
	async function exclusive( task ) {
		busy = true;
		try {
			report( await task() );
		} catch ( error ) {
			console.error( '[cortext-desktop] markdown folder:', error );
			// Turned off from somewhere else: stop reporting files.
			if ( error?.code === 'cortext_folder_off' ) {
				setEnabled( false );
			}
		} finally {
			busy = false;
			if ( pending.size && watcher && ! timer ) {
				void flush();
			}
		}
	}

	async function flush() {
		timer = null;
		if ( busy || ! pending.size ) {
			return;
		}
		const paths = [ ...pending ];
		pending = new Set();
		await exclusive( () =>
			request( 'POST', '/folder/changes', { paths } )
		);
	}

	function onPath( relativePath ) {
		if ( ! isWatchedPath( relativePath ) ) {
			return;
		}
		pending.add( toFolderPath( relativePath ) );
		schedule();
	}

	function close() {
		clearTimeout( timer );
		timer = null;
		pending = new Set();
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
		try {
			watcher = startWatcher( watch, root, onPath );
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
		enabled = Boolean( state?.enabled );
		return state;
	}

	// Watches the folder and catches up on what changed while Cortext was
	// closed.
	async function resume( root ) {
		start( root );
		await exclusive( () => request( 'POST', '/folder/sync' ) );
	}

	// POST /folder writes or reads every file itself, so there is nothing to
	// catch up on afterwards.
	async function choose( folderPath ) {
		const state = await request( 'POST', '/folder', { path: folderPath } );
		report( state );
		if ( state?.enabled && state.path ) {
			start( state.path );
		}
		return state;
	}

	async function stop() {
		close();
		const state = await request( 'DELETE', '/folder' );
		report( state );
		return state;
	}

	return {
		choose,
		close,
		getState,
		isEnabled: () => enabled,
		isWatching: () => watcher !== null,
		resume,
		start,
		stop,
	};
}

module.exports = { createMarkdownFolder, isWatchedPath };
