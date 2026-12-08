import { create, toHTMLString } from '@wordpress/rich-text';

import { PERSON_ATTRIBUTE, PERSON_CLASS } from './constants';
import { cssUrl } from './icon';
import { cachedPeople, getPerson, subscribeToPeople } from './peopleDirectory';

const AVATAR_STYLE_ATTRIBUTE = 'data-cortext-person-avatars';
const PERSON_PATTERN = /data-crtxt-user=(["'])(\d+)\1/g;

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
	return cachedPeople()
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
