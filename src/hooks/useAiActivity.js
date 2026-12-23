import apiFetch from '@wordpress/api-fetch';
import { useSyncExternalStore } from '@wordpress/element';

import { hasAiActivity } from '../settings';

const PATH = '/cortext/v1/ai-tools';
// The desktop app sends this when a tool connects, reads or leaves.
const CHANGE_EVENT = 'cortext-ai-tools-change';
// A tool that stops all of a sudden changes nothing the app can hear about.
const CHECK_MS = 30000;
// How long after its last answer a tool still counts as reading.
const READING_SECONDS = 8;

// One copy for the whole app: the sidebar, the document and Settings show the
// same activity.
let activity = null;
let checkTimer = null;
let readingTimer = null;
let latestRequest = 0;
// The app answers several requests at once, so each one waits for the changes
// before it.
let changes = Promise.resolve();
const listeners = new Set();

export const isReadingNow = ( session, now ) =>
	session.isRunning &&
	! session.isStopped &&
	now - session.last < READING_SECONDS;

/**
 * @param {Object}   connection Connection.
 * @param {Object[]} sessions   Sessions of every tool.
 * @return {?Object} The session waiting for the person's answer: one that's
 *                   running and wasn't let in for once.
 */
export const askingSession = ( connection, sessions ) =>
	connection.state === 'waiting'
		? sessions.find(
				( session ) =>
					session.connection === connection.id &&
					session.isRunning &&
					! session.isStopped &&
					! session.isOnce
		  )
		: undefined;

function show( { now, ...rest } ) {
	// Without changes the parts stay the same, so nothing renders again.
	const key = JSON.stringify( rest );
	const isReading = rest.sessions.some( ( session ) =>
		isReadingNow( session, now )
	);
	clearTimeout( readingTimer );
	if ( isReading ) {
		readingTimer = setTimeout(
			() => show( { ...rest, now: now + READING_SECONDS } ),
			READING_SECONDS * 1000
		);
	}
	if ( activity?.key === key && activity.isReading === isReading ) {
		return;
	}
	activity = { ...rest, now, isReading, key };
	listeners.forEach( ( listener ) => listener() );
}

function request( options ) {
	latestRequest += 1;
	const current = latestRequest;
	const response = changes.then( () => apiFetch( options ) );
	if ( options.method ) {
		changes = response.catch( () => {} );
	}
	return response.then( ( data ) => {
		if ( current === latestRequest ) {
			show( data );
		}
	} );
}

function refresh() {
	if ( document.visibilityState === 'visible' ) {
		request( { path: `${ PATH }/activity` } ).catch( () => {} );
	}
}

function subscribe( listener ) {
	if ( ! hasAiActivity() ) {
		return () => {};
	}
	listeners.add( listener );
	if ( listeners.size === 1 ) {
		refresh();
		window.addEventListener( CHANGE_EVENT, refresh );
		document.addEventListener( 'visibilitychange', refresh );
		checkTimer = setInterval( () => {
			if ( activity?.sessions.some( ( { isRunning } ) => isRunning ) ) {
				refresh();
			}
		}, CHECK_MS );
	}
	return () => {
		listeners.delete( listener );
		if ( listeners.size === 0 ) {
			window.removeEventListener( CHANGE_EVENT, refresh );
			document.removeEventListener( 'visibilitychange', refresh );
			clearInterval( checkTimer );
			clearTimeout( readingTimer );
		}
	};
}

/**
 * What the AI apps on this computer are doing in Cortext. Null until it's
 * known, and always on a site that isn't the desktop app's.
 */
export default function useAiActivity() {
	return useSyncExternalStore( subscribe, () => activity );
}

const change = ( kind, id, data ) =>
	request( { path: `${ PATH }/${ kind }/${ id }`, method: 'POST', data } );

export const updateConnection = ( id, data ) =>
	change( 'connections', id, data );
export const updateSession = ( id, data ) => change( 'sessions', id, data );
export const hideFromAi = ( id, hidden ) =>
	change( 'documents', id, { hidden } );
/**
 * @param {number} id Document.
 * @return {Promise<?Object>} The document whose hiding hides this one too.
 */
export const fetchHiddenWith = ( id ) =>
	apiFetch( { path: `${ PATH }/documents/${ id }` } ).then(
		( { hiddenWith } ) => hiddenWith
	);
export const removeConnection = ( id ) =>
	request( { path: `${ PATH }/connections/${ id }`, method: 'DELETE' } );
export const turnAi = ( enabled ) =>
	request( {
		path: `${ PATH }/activity`,
		method: 'PUT',
		data: { enabled },
	} );
export const clearActivity = () =>
	request( { path: `${ PATH }/activity`, method: 'DELETE' } );
