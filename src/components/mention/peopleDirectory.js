import apiFetch from '@wordpress/api-fetch';
import { addQueryArgs } from '@wordpress/url';

// Workspace members as the mentions and the person property show them. Kept
// apart from the mention markup helpers so a cell editor can search people
// without loading rich text.

const PEOPLE_PATH = '/cortext/v1/people';
export const PEOPLE_PER_PAGE = 5;

// The endpoint takes at most this many ids per lookup.
const INCLUDE_CHUNK = 100;

// One cache for the session, shared by the canvas and the peek, so a person
// is fetched once however many editors show them.
const people = new Map();
const pendingIds = new Set();
const listeners = new Set();

function notify() {
	listeners.forEach( ( listener ) => listener() );
}

function remember( list ) {
	let changed = false;
	( Array.isArray( list ) ? list : [] ).forEach( ( person ) => {
		const id = Number( person?.id );
		if ( ! id ) {
			return;
		}
		const current = people.get( id );
		if (
			current?.name !== person.name ||
			current?.avatar !== person.avatar
		) {
			people.set( id, {
				id,
				name: String( person.name ?? '' ),
				avatar: String( person.avatar ?? '' ),
			} );
			changed = true;
		}
	} );
	if ( changed ) {
		notify();
	}
}

export function getPerson( id ) {
	return people.get( Number( id ) );
}

export function subscribeToPeople( listener ) {
	listeners.add( listener );
	return () => listeners.delete( listener );
}

// Members who can read `documentId` and match `search`. Without a document
// there is nobody to scope to, so there are no suggestions.
export async function searchPeople(
	search,
	documentId,
	perPage = PEOPLE_PER_PAGE
) {
	if ( ! documentId ) {
		return [];
	}
	const results = await apiFetch( {
		path: addQueryArgs( PEOPLE_PATH, {
			search,
			document: documentId,
			per_page: perPage,
		} ),
	} ).catch( () => [] ); // No suggestions on failure, like documents.
	remember( results );
	return Array.isArray( results ) ? results : [];
}

// Fetches the people not in the cache yet. Failed ids are dropped from the
// pending set so a later call can retry them.
export async function loadPeople( ids ) {
	const missing = [ ...new Set( ids.map( Number ) ) ].filter(
		( id ) => id > 0 && ! people.has( id ) && ! pendingIds.has( id )
	);
	if ( missing.length === 0 ) {
		return;
	}
	const chunks = [];
	for ( let i = 0; i < missing.length; i += INCLUDE_CHUNK ) {
		chunks.push( missing.slice( i, i + INCLUDE_CHUNK ) );
	}
	await Promise.all(
		chunks.map( async ( chunk ) => {
			chunk.forEach( ( id ) => pendingIds.add( id ) );
			try {
				remember(
					await apiFetch( {
						path: addQueryArgs( PEOPLE_PATH, { include: chunk } ),
					} )
				);
			} catch {
				// Keep the saved names; the next change retries.
			} finally {
				chunk.forEach( ( id ) => pendingIds.delete( id ) );
			}
		} )
	);
}

export function cachedPeople() {
	return [ ...people.values() ];
}
