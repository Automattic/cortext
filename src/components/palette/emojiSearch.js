/**
 * Emoji search for the palette, over the `@emoji-mart/data` set the icon
 * picker bundles.
 */

// Same chunk as the icon picker's, so the data loads once for both.
export function loadEmojiData() {
	return import(
		/* webpackChunkName: "emoji-mart-data" */ '@emoji-mart/data'
	).then( ( module ) => module.default );
}

// Splits names and ids into the words a search can start with.
function words( text ) {
	return text
		.toLowerCase()
		.split( /[\s_\-:]+/ )
		.filter( Boolean );
}

// How well an emoji matches one search word: 0 when a word of its name
// starts with it, 1 when its name contains it, 2 when a keyword starts
// with it, or null when it doesn't match.
function matchScore( emoji, term ) {
	if (
		[ ...words( emoji.name ), ...words( emoji.id ) ].some( ( word ) =>
			word.startsWith( term )
		)
	) {
		return 0;
	}
	if ( emoji.name.toLowerCase().includes( term ) ) {
		return 1;
	}
	if (
		( emoji.keywords ?? [] ).some( ( keyword ) =>
			keyword.toLowerCase().startsWith( term )
		)
	) {
		return 2;
	}
	return null;
}

/**
 * Finds emoji by name and keywords. Every word of the search has to match;
 * name matches come before keyword matches, and ties keep the picker's
 * order. An empty search lists the first emoji of that order.
 *
 * @param {Object} data   `@emoji-mart/data`.
 * @param {string} search What the user typed.
 * @param {number} limit  Most emoji to return.
 * @return {Array<{id: string, name: string, native: string}>} Matches.
 */
export function searchEmojis( data, search, limit = 20 ) {
	const terms = words( search );
	const matches = [];
	for ( const category of data?.categories ?? [] ) {
		for ( const id of category.emojis ) {
			const emoji = data.emojis[ id ];
			const native = emoji?.skins?.[ 0 ]?.native;
			if ( ! native ) {
				continue;
			}
			let score = 0;
			for ( const term of terms ) {
				const termScore = matchScore( emoji, term );
				if ( termScore === null ) {
					score = null;
					break;
				}
				score += termScore;
			}
			if ( score === null ) {
				continue;
			}
			matches.push( { id, name: emoji.name, native, score } );
		}
	}

	return matches
		.sort( ( a, b ) => a.score - b.score )
		.slice( 0, limit )
		.map( ( { id, name, native } ) => ( { id, name, native } ) );
}
