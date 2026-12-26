let holds = 0;

function warn( event ) {
	event.preventDefault();
	event.returnValue = '';
}

/**
 * Makes the browser ask before the page closes or reloads, for work that
 * would be lost with it. The warning lasts until everything that asked for it
 * is done, wherever in the app the user is by then.
 *
 * @return {Function} Call it once the work is done.
 */
export function warnBeforeLeaving() {
	if ( holds === 0 ) {
		window.addEventListener( 'beforeunload', warn );
	}
	holds += 1;
	let isDone = false;
	return () => {
		if ( isDone ) {
			return;
		}
		isDone = true;
		holds -= 1;
		if ( holds === 0 ) {
			window.removeEventListener( 'beforeunload', warn );
		}
	};
}
