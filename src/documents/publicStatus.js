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
export const VISIBILITY_ON_PAGES = 'pages';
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
 * @return {{kind: string, isUntitled: boolean, publicIn: Object[], shows: Object[], pages: ?Object[]}} Its
 *         visibility, the public collections it's in, the collections it shows
 *         and, for a collection without a page of its own, the published
 *         documents where visitors see it.
 */
export function visibilityOf( record ) {
	const publicIn = ( record?.cortext_public_places?.in ?? [] ).filter(
		( collection ) => collection.public
	);
	const shows = record?.cortext_public_places?.shows ?? [];
	const isUntitled = rawTitle( record ).trim() === '';
	const pages = record?.cortext_public_places?.pages ?? null;
	const result = { isUntitled, publicIn, shows, pages };

	if ( record?.status === 'publish' && pages ) {
		return {
			...result,
			kind: pages.length > 0 ? VISIBILITY_ON_PAGES : VISIBILITY_PRIVATE,
		};
	}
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
 * Whether visitors see anything of a document.
 *
 * @param {Object} visibility From `visibilityOf()`.
 */
export function isSeenByVisitors( visibility ) {
	return [
		VISIBILITY_PUBLIC,
		VISIBILITY_THROUGH,
		VISIBILITY_ON_PAGES,
	].includes( visibility.kind );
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

export function visibilityLabel( { kind, publicIn, pages } ) {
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
		case VISIBILITY_ON_PAGES:
			return pages.length === 1
				? sprintf(
						/* translators: %s: name of the public document that shows the collection */
						__( 'Public through %s', 'cortext' ),
						pages[ 0 ].title
				  )
				: sprintf(
						/* translators: %d: number of public documents that show the collection */
						_n(
							'Public through %d document',
							'Public through %d documents',
							pages.length,
							'cortext'
						),
						pages.length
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
	return isSeenByVisitors( visibility ) === isListedInPublic
		? null
		: visibility;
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

// What makes a document public without a page of its own, and how to stop it.
function throughLines( { kind, isUntitled, publicIn, pages } ) {
	const isOnPages = kind === VISIBILITY_ON_PAGES;
	const places = isOnPages ? pages : publicIn;
	const names = titles( places );
	const isOne = places.length === 1;
	let through;
	if ( isOnPages ) {
		through = isOne
			? /* translators: %s: name of a public document */
			  __( 'Public through the document %s.', 'cortext' )
			: /* translators: %s: names of public documents, separated by commas */
			  __( 'Public through these documents: %s.', 'cortext' );
	} else {
		through = isOne
			? /* translators: %s: name of a public collection */
			  __( 'Public through the collection %s.', 'cortext' )
			: /* translators: %s: names of public collections, separated by commas */
			  __( 'Public through these collections: %s.', 'cortext' );
	}
	let seen = __(
		"Visitors can see its title and properties there, but can't open it. Its text stays private.",
		'cortext'
	);
	if ( isOnPages ) {
		seen = __(
			'Visitors can see it there, but it has no page of its own.',
			'cortext'
		);
	} else if ( isUntitled ) {
		seen = __(
			"Visitors can see it there as “(untitled)”, with its properties, but can't open it. Its text stays private.",
			'cortext'
		);
	}
	return [
		sprintf( through, names ),
		seen,
		isOne
			? sprintf(
					/* translators: %1$s: name of a public document or collection, twice */
					__(
						'To make it private, take it out of %1$s or make %1$s private.',
						'cortext'
					),
					names
			  )
			: __(
					'To make it private, take it out of them or make them private.',
					'cortext'
			  ),
	];
}

/**
 * Says what anyone on the web can do with a document. The first line reads
 * after "Anyone on the web".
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
		return [ __( "Can't see documents in Trash", 'cortext' ) ];
	}
	if ( status === 'crtxt_archived' ) {
		return [ __( "Can't see archived documents", 'cortext' ) ];
	}

	if ( kind === VISIBILITY_PUBLIC ) {
		let line = isCollection
			? __(
					'Public. Visitors can open it and see its documents.',
					'cortext'
			  )
			: __( 'Public. Visitors can open and read it.', 'cortext' );
		if ( hasPassword ) {
			line = isUntitled
				? __(
						'Public. Visitors can open it, and need its password to read it.',
						'cortext'
				  )
				: __(
						'Public. Visitors can see its title, and need its password to read it.',
						'cortext'
				  );
		}
		const lines = [ line ];
		if ( publicIn.length > 0 ) {
			lines.push(
				isUntitled
					? sprintf(
							/* translators: %s: names of public collections, separated by commas */
							__(
								'They can also see it as “(untitled)” in %s.',
								'cortext'
							),
							titles( publicIn )
					  )
					: sprintf(
							/* translators: %s: names of public collections, separated by commas */
							__(
								'They can also see its title and properties in %s.',
								'cortext'
							),
							titles( publicIn )
					  )
			);
		}
		return lines;
	}

	const shown = stillPublicMessages( { ...visibility, kind: null } );
	if ( kind === VISIBILITY_THROUGH || kind === VISIBILITY_ON_PAGES ) {
		return [ ...throughLines( visibility ), ...shown ];
	}

	const lines = [ __( "Can't see it", 'cortext' ) ];
	if ( kind === VISIBILITY_UNTITLED ) {
		lines.push(
			sprintf(
				/* translators: %s: names of public collections, separated by commas */
				__( 'Once it has a title, visitors see it in %s.', 'cortext' ),
				titles( publicIn )
			)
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
