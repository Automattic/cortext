/**
 * What visitors see of a document. `RowsController` and `PublicPlaces`
 * hold the server side of the same rules.
 */

import apiFetch from '@wordpress/api-fetch';
import { useEffect, useState, useSyncExternalStore } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import { addQueryArgs } from '@wordpress/url';

export const VISIBILITY_PUBLIC = 'public';
export const VISIBILITY_THROUGH = 'through';
export const VISIBILITY_UNTITLED = 'untitled';
export const VISIBILITY_PRIVATE = 'private';

// Counts the times this session changed what visitors see: something was
// published, unpublished, archived, trashed or restored. A record lists its
// collections as they were when it was fetched, so after any of those the
// status button asks for them again.
let changes = 0;
const listeners = new Set();

export function notePublicChange() {
	changes++;
	listeners.forEach( ( listener ) => listener() );
}

function subscribe( listener ) {
	listeners.add( listener );
	return () => listeners.delete( listener );
}

function rawTitle( record ) {
	return typeof record?.title === 'string'
		? record.title
		: record?.title?.raw ?? '';
}

/**
 * Works out what visitors see of a document.
 *
 * @param {?Object} record Saved document record, or a row of a table.
 * @return {{kind: string, isUntitled: boolean, publicIn: Object[], shows: Object[]}} Its
 *         visibility, the public collections it's in, and the collections it shows.
 */
export function visibilityOf( record ) {
	const publicIn = ( record?.cortext_public_places?.in ?? [] ).filter(
		( collection ) => collection.public
	);
	const shows = record?.cortext_public_places?.shows ?? [];
	const isUntitled = rawTitle( record ).trim() === '';
	const result = { isUntitled, publicIn, shows };

	if ( record?.status === 'publish' ) {
		return { ...result, kind: VISIBILITY_PUBLIC };
	}
	if ( publicIn.length > 0 ) {
		if ( record.status === 'private' ) {
			return { ...result, kind: VISIBILITY_THROUGH };
		}
		// A new page stays a draft, which public lists leave out, until it
		// has a title.
		if ( record.status === 'draft' && isUntitled ) {
			return { ...result, kind: VISIBILITY_UNTITLED };
		}
	}
	return { ...result, kind: VISIBILITY_PRIVATE };
}

/**
 * `visibilityOf()` for a component, up to date with what was published and
 * unpublished since the record was fetched.
 *
 * @param {?Object} record Saved document record.
 */
export function useVisibility( record ) {
	const seenChanges = useSyncExternalStore( subscribe, () => changes );
	const [ latest, setLatest ] = useState( null );
	const id = record?.id;
	const fetched = record?.cortext_public_places;

	useEffect( () => {
		if ( ! id || seenChanges === 0 ) {
			return undefined;
		}
		let isCurrent = true;
		apiFetch( {
			path: addQueryArgs( `/wp/v2/crtxt_documents/${ id }`, {
				context: 'edit',
				_fields: 'id,cortext_public_places',
			} ),
		} )
			.then( ( response ) => {
				if ( isCurrent ) {
					setLatest( {
						fetched,
						places: response.cortext_public_places,
					} );
				}
			} )
			// The record's own list stays, and the next change asks again.
			.catch( () => {} );
		return () => {
			isCurrent = false;
		};
	}, [ fetched, id, seenChanges ] );

	// A record fetched or saved later brings a newer list.
	return visibilityOf(
		latest && latest.fetched === fetched
			? { ...record, cortext_public_places: latest.places }
			: record
	);
}

export function visibilityLabel( { kind, publicIn } ) {
	switch ( kind ) {
		case VISIBILITY_PUBLIC:
			return __( 'Public', 'cortext' );
		case VISIBILITY_UNTITLED:
			return __( 'Private until it has a title', 'cortext' );
		case VISIBILITY_THROUGH:
			return publicIn.length === 1
				? sprintf(
						/* translators: %s: name of the public collection where visitors see the document */
						__( 'Public through %s', 'cortext' ),
						publicIn[ 0 ].title
				  )
				: sprintf(
						/* translators: %d: number of public collections where visitors see the document */
						_n(
							'Public through %d collection',
							'Public through %d collections',
							publicIn.length,
							'cortext'
						),
						publicIn.length
				  );
		default:
			return __( 'Private', 'cortext' );
	}
}

/**
 * What a table says about a row, or null when visitors see it the way they
 * see the rest of the collection.
 *
 * @param {Object} row          Row of the table.
 * @param {number} collectionId Collection the table lists.
 */
export function rowDifference( row, collectionId ) {
	const visibility = visibilityOf( row );
	const isListedInPublic = visibility.publicIn.some(
		( { id } ) => id === Number( collectionId )
	);
	const isPublic =
		visibility.kind === VISIBILITY_PUBLIC ||
		visibility.kind === VISIBILITY_THROUGH;
	return isPublic === isListedInPublic ? null : visibility;
}

function titles( collections ) {
	return collections.map( ( { title } ) => title ).join( ', ' );
}

/**
 * What visitors still see of a document that isn't public by itself: its row
 * in public collections, and the public collections it shows.
 *
 * @param {Object} visibility From `visibilityOf()`.
 * @return {string[]} One sentence for each.
 */
export function stillPublicMessages( visibility ) {
	const { kind, isUntitled, publicIn, shows } = visibility;
	const shown = shows.filter( ( collection ) => collection.public );
	const messages = [];
	if ( kind === VISIBILITY_THROUGH ) {
		messages.push(
			isUntitled
				? sprintf(
						/* translators: %s: names of public collections, separated by commas */
						__(
							'Visitors still see it as “(untitled)” in %s.',
							'cortext'
						),
						titles( publicIn )
				  )
				: sprintf(
						/* translators: %s: names of public collections, separated by commas */
						__(
							'Visitors still see its title and properties in %s.',
							'cortext'
						),
						titles( publicIn )
				  )
		);
	}
	if ( shown.length > 0 ) {
		messages.push(
			sprintf(
				/* translators: %s: names of collections, separated by commas */
				_n(
					'The collection it shows is still public: %s.',
					'The collections it shows are still public: %s.',
					shown.length,
					'cortext'
				),
				titles( shown )
			)
		);
	}
	return messages;
}

// WordPress makes the address when a document stops being a draft, from its ID
// when it has no title, and keeps it. One that had a title before has words.
function hasNumberAddress( { slug } ) {
	return ! slug || /^[\d-]+$/.test( slug );
}

/**
 * What happens when a document is published without a title.
 *
 * @param {Object} visibility From `visibilityOf()`.
 * @param {Object} record     Saved document record.
 */
export function untitledPublishWarning( visibility, record ) {
	const { kind, publicIn } = visibility;
	const sentences = [
		hasNumberAddress( record )
			? __(
					"It has no title. If you publish it now, its page won't show one and its address will use a number.",
					'cortext'
			  )
			: __(
					"It has no title. If you publish it now, its page won't show one.",
					'cortext'
			  ),
	];
	// Visitors already see the others there.
	if ( kind === VISIBILITY_UNTITLED ) {
		sentences.push(
			sprintf(
				/* translators: %s: names of public collections, separated by commas */
				__( 'Visitors will see it as “(untitled)” in %s.', 'cortext' ),
				titles( publicIn )
			)
		);
	}
	return sentences.join( ' ' );
}

/**
 * What to know about a document that was just published, when it has no title.
 *
 * @param {Object} record Document record after publishing it.
 * @return {string[]} One sentence for each.
 */
export function untitledPublicMessages( record ) {
	const { isUntitled, publicIn } = visibilityOf( record );
	if ( ! isUntitled ) {
		return [];
	}
	const messages = [
		hasNumberAddress( record )
			? __(
					"It has no title, so its page doesn't show one and its address uses a number.",
					'cortext'
			  )
			: __( "It has no title, so its page doesn't show one.", 'cortext' ),
	];
	if ( publicIn.length > 0 ) {
		messages.push(
			sprintf(
				/* translators: %s: names of public collections, separated by commas */
				__( 'Visitors see it as “(untitled)” in %s.', 'cortext' ),
				titles( publicIn )
			)
		);
	}
	return messages;
}

/**
 * Explains a document's visibility in full.
 *
 * @param {Object}  visibility           From `visibilityOf()`.
 * @param {Object}  options
 * @param {string}  options.status       Status of the document.
 * @param {boolean} options.isCollection Whether it's a collection.
 * @param {boolean} options.hasPassword  Whether its page asks for a password.
 * @return {string[]} Paragraphs.
 */
export function visibilityDescription(
	visibility,
	{ status, isCollection = false, hasPassword = false }
) {
	const { kind, isUntitled, publicIn, shows } = visibility;
	if ( status === 'trash' ) {
		return [ __( "Visitors can't see documents in Trash.", 'cortext' ) ];
	}
	if ( status === 'crtxt_archived' ) {
		return [ __( "Visitors can't see archived documents.", 'cortext' ) ];
	}

	if ( kind === VISIBILITY_PUBLIC ) {
		const lines = [];
		if ( hasPassword ) {
			lines.push(
				isUntitled
					? __(
							'Anyone on the web can open this document, and needs its password to read it.',
							'cortext'
					  )
					: __(
							'Anyone on the web can see its title, and needs its password to read it.',
							'cortext'
					  )
			);
		} else {
			lines.push(
				isCollection
					? __(
							'Anyone on the web can open this collection. Visitors see its documents too.',
							'cortext'
					  )
					: __(
							'Anyone on the web can open this document.',
							'cortext'
					  )
			);
		}
		if ( publicIn.length > 0 ) {
			lines.push(
				isUntitled
					? sprintf(
							/* translators: %s: names of public collections, separated by commas */
							__(
								'Visitors also see it as “(untitled)” in %s.',
								'cortext'
							),
							titles( publicIn )
					  )
					: sprintf(
							/* translators: %s: names of public collections, separated by commas */
							__(
								'Visitors also see its title and properties in %s.',
								'cortext'
							),
							titles( publicIn )
					  )
			);
		}
		return lines;
	}

	const shown = stillPublicMessages( { ...visibility, kind: null } );
	if ( kind === VISIBILITY_THROUGH && isUntitled ) {
		return [
			sprintf(
				/* translators: %s: names of public collections, separated by commas */
				__(
					"Visitors see it as “(untitled)” in %s, with the properties shown there. They can't open it, so its text stays private.",
					'cortext'
				),
				titles( publicIn )
			),
			...shown,
		];
	}
	if ( kind === VISIBILITY_THROUGH ) {
		return [
			publicIn.length === 1
				? sprintf(
						/* translators: %s: name of a public collection */
						__(
							"Visitors see its title and the properties %s shows. They can't open it, so its text stays private.",
							'cortext'
						),
						publicIn[ 0 ].title
				  )
				: sprintf(
						/* translators: %s: names of public collections, separated by commas */
						__(
							"Visitors see its title and the properties these collections show: %s. They can't open it, so its text stays private.",
							'cortext'
						),
						titles( publicIn )
				  ),
			...shown,
		];
	}

	const lines = [];
	if ( kind === VISIBILITY_UNTITLED ) {
		lines.push(
			sprintf(
				/* translators: %s: names of public collections, separated by commas */
				__( 'Once it has a title, visitors see it in %s.', 'cortext' ),
				titles( publicIn )
			)
		);
	} else {
		lines.push(
			isCollection
				? __( "Visitors can't see this collection.", 'cortext' )
				: __( "Visitors can't see this document.", 'cortext' )
		);
	}
	lines.push( ...shown );
	const publishedAlong = shows.filter(
		( collection ) => ! collection.public
	);
	if ( isCollection ) {
		lines.push(
			__( 'Publishing it shows visitors its documents too.', 'cortext' )
		);
	} else if ( publishedAlong.length > 0 ) {
		lines.push(
			sprintf(
				/* translators: %s: names of collections, separated by commas */
				_n(
					'Publishing it also publishes the collection it shows, with its documents: %s.',
					'Publishing it also publishes the collections it shows, with their documents: %s.',
					publishedAlong.length,
					'cortext'
				),
				titles( publishedAlong )
			)
		);
	}
	return lines;
}
