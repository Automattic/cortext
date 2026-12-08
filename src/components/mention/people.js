import apiFetch from '@wordpress/api-fetch';
import { create, toHTMLString } from '@wordpress/rich-text';
import { addQueryArgs } from '@wordpress/url';

import { PERSON_ATTRIBUTE, PERSON_CLASS } from './constants';
import { cssUrl } from './icon';

const PEOPLE_PATH = '/cortext/v1/people';
const AVATAR_STYLE_ATTRIBUTE = 'data-cortext-person-avatars';
const PERSON_PATTERN = /data-crtxt-user=(["'])(\d+)\1/g;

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
export async function searchPeople( search, documentId ) {
	if ( ! documentId ) {
		return [];
	}
	const results = await apiFetch( {
		path: addQueryArgs( PEOPLE_PATH, {
			search,
			document: documentId,
			per_page: PEOPLE_PER_PAGE,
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

export function collectPersonIdsFromHTML( html ) {
	if ( typeof html !== 'string' || ! html.includes( PERSON_ATTRIBUTE ) ) {
		return [];
	}
	const ids = new Set();
	for ( const match of html.matchAll( PERSON_PATTERN ) ) {
		ids.add( Number.parseInt( match[ 2 ], 10 ) );
	}
	return [ ...ids ].filter( ( id ) => id > 0 );
}

// Swaps saved names for current ones. Returns the html untouched when nothing
// changed, so callers can skip the block update.
export function rewritePersonSnapshots( html, lookup = getPerson ) {
	if (
		typeof html !== 'string' ||
		! html.includes( PERSON_ATTRIBUTE ) ||
		typeof document === 'undefined'
	) {
		return { html, changed: false };
	}

	const template = document.createElement( 'template' );
	template.innerHTML = html;
	let changed = false;
	template.content
		.querySelectorAll( `span[${ PERSON_ATTRIBUTE }]` )
		.forEach( ( span ) => {
			const name = lookup( span.getAttribute( PERSON_ATTRIBUTE ) )?.name;
			if ( name && span.textContent !== name ) {
				span.textContent = name;
				changed = true;
			}
		} );

	return changed
		? {
				html: toHTMLString( {
					value: create( { html: template.innerHTML } ),
				} ),
				changed: true,
		  }
		: { html, changed: false };
}

export function personAvatarRules() {
	return [ ...people.values() ]
		.filter( ( person ) => person.avatar )
		.map(
			( person ) =>
				`.${ PERSON_CLASS }[${ PERSON_ATTRIBUTE }="${
					person.id
				}"]{--cortext-mention-avatar:${ cssUrl( person.avatar ) }}`
		)
		.join( '\n' );
}

// Avatars live in a stylesheet instead of on the mention. Rich text reads the
// mention's attributes back into the block on every edit, so an inline style
// would end up saved in the content.
export function retainPersonAvatarStyles( ownerDocument ) {
	const head = ownerDocument?.head;
	if ( ! head ) {
		return () => {};
	}

	let style = head.querySelector( `style[${ AVATAR_STYLE_ATTRIBUTE }]` );
	if ( ! style ) {
		style = ownerDocument.createElement( 'style' );
		style.setAttribute( AVATAR_STYLE_ATTRIBUTE, '' );
		head.appendChild( style );
	}
	const render = () => {
		const rules = personAvatarRules();
		if ( style.textContent !== rules ) {
			style.textContent = rules;
		}
	};
	render();
	const unsubscribe = subscribeToPeople( render );

	return () => {
		unsubscribe();
		style.remove();
	};
}
