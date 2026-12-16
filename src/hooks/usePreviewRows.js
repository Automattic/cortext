import apiFetch from '@wordpress/api-fetch';
import { useEffect, useMemo, useState } from '@wordpress/element';
import { addQueryArgs } from '@wordpress/url';

const ROWS_PATH = '/cortext/v1/rows';
// Wait this long before asking, so arrowing through results doesn't send a
// request for every one passed over.
export const FETCH_DELAY_MS = 80;
// A kept answer shows at once; after this long it is also asked for again,
// so edits made since show up.
const FRESH_MS = 30000;
const CACHE_LIMIT = 40;

// path => { body, error, at }
const answers = new Map();
// path => Promise, so two tables of one collection share a request.
const pending = new Map();

export function forgetPreviewRows() {
	answers.clear();
	pending.clear();
}

function remember( path, answer ) {
	answers.delete( path );
	answers.set( path, answer );
	if ( answers.size > CACHE_LIMIT ) {
		answers.delete( answers.keys().next().value );
	}
}

function rowsPath( args ) {
	return addQueryArgs( ROWS_PATH, { context: 'edit', ...args } );
}

function isFresh( answer ) {
	return Boolean( answer ) && Date.now() - answer.at < FRESH_MS;
}

function request( path ) {
	if ( ! pending.has( path ) ) {
		pending.set(
			path,
			apiFetch( { path } )
				.then(
					( body ) => ( { body, error: null, at: Date.now() } ),
					( error ) => ( { body: null, error, at: Date.now() } )
				)
				.then( ( answer ) => {
					pending.delete( path );
					remember( path, answer );
					return answer;
				} )
		);
	}
	return pending.get( path );
}

/**
 * A few rows of a collection for a command palette preview, from the rows
 * endpoint. Answers are kept for the session, so coming back to a result
 * paints at once.
 *
 * @param {?Object} args Rows endpoint arguments; null asks for nothing.
 * @return {{body: ?Object, error: ?unknown}} The endpoint's answer.
 */
export default function usePreviewRows( args ) {
	const path = useMemo( () => ( args ? rowsPath( args ) : null ), [ args ] );
	const [ state, setState ] = useState( () => ( {
		path,
		answer: answers.get( path ) ?? null,
	} ) );

	useEffect( () => {
		if ( ! path ) {
			return undefined;
		}
		const known = answers.get( path );
		setState( { path, answer: known ?? null } );
		if ( isFresh( known ) ) {
			return undefined;
		}

		let cancelled = false;
		const timer = window.setTimeout(
			() =>
				request( path ).then( ( answer ) => {
					if ( ! cancelled ) {
						setState( { path, answer } );
					}
				} ),
			// Something already asked; no point waiting.
			known || pending.has( path ) ? 0 : FETCH_DELAY_MS
		);
		return () => {
			cancelled = true;
			window.clearTimeout( timer );
		};
	}, [ path ] );

	// Until the effect catches up, a new path has only what is kept for it.
	const answer =
		state.path === path ? state.answer : answers.get( path ) ?? null;
	return { body: answer?.body ?? null, error: answer?.error ?? null };
}

/**
 * Asks for rows a preview is likely to show next, so they are kept by the
 * time it does. Rows kept and still fresh aren't asked for again.
 *
 * @param {Object} args Rows endpoint arguments.
 */
export function preloadPreviewRows( args ) {
	const path = rowsPath( args );
	if ( ! isFresh( answers.get( path ) ) ) {
		request( path );
	}
}
