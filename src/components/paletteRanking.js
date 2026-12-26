/**
 * Which documents and commands the palette shows for a search, and in what
 * order.
 */

import { _x } from '@wordpress/i18n';

const MIN_INITIALS = 2;
const TIERS = [ 'initials', 'exact', 'words' ];
// Commands that share a rank go from the safest to run by mistake to the
// one that changes the open document.
const CATEGORIES = [ 'view', 'action', 'edit' ];
// Goes before the others that match as well: it's what "new" mostly means.
const MOST_USED = 'cortext/action/new-document';
// Commands that remove something or change who can see it. A couple of
// letters and Enter must not run them, so they need their name typed.
const NEEDS_NAME = [
	'cortext/action/trash',
	'cortext/action/archive',
	'cortext/action/publish',
	'cortext/action/unpublish',
	'cortext/action/remove-icon',
	'cortext/action/remove-cover',
	// Removes the favorite when there is one.
	'cortext/action/favorite',
];
const MIN_NAME_LETTERS = 3;

function normalize( text ) {
	return String( text ?? '' )
		.normalize( 'NFD' )
		.replace( /\p{M}/gu, '' )
		.toLowerCase()
		.trim();
}

function words( text ) {
	return normalize( text )
		.split( /[^\p{L}\p{N}]+/u )
		.filter( Boolean );
}

/**
 * The initials that find a command, with and without its small words: "gtt"
 * and "gt" for "Go to Trash".
 *
 * @param {string} label Command label in the current language.
 * @return {string[]} Lowercase initials.
 */
export function initialsOf( label ) {
	const small = words(
		_x(
			'a an the to in of from this',
			"Small words the command palette skips in a command's initials, so typing “gt” finds “Go to Trash”. Replace them with your language's articles and short prepositions, separated by spaces.",
			'cortext'
		)
	);
	const all = words( label );
	const main = all.filter( ( word ) => ! small.includes( word ) );
	return [ all, main ]
		.map( ( list ) => list.map( ( word ) => [ ...word ][ 0 ] ).join( '' ) )
		.filter( ( initials ) => initials.length >= MIN_INITIALS );
}

/**
 * How a command matches a search: by all of its initials, by its whole name,
 * or because every word typed starts one of its words or keywords. Initials
 * and very short searches don't find the ones in `NEEDS_NAME`.
 *
 * @param {Object} command Registered command.
 * @param {string} search  Current search.
 * @return {?string} 'initials', 'exact', 'words' or null.
 */
export function commandMatch( command, search ) {
	const typedWords = words( search );
	if ( typedWords.length === 0 ) {
		return null;
	}
	const needsName = NEEDS_NAME.includes( command.name );
	if (
		! needsName &&
		initialsOf( command.label ).includes( normalize( search ) )
	) {
		return 'initials';
	}
	const nameWords = words( command.searchLabel ?? command.label );
	if ( nameWords.join( ' ' ) === typedWords.join( ' ' ) ) {
		return 'exact';
	}
	if ( needsName && typedWords.join( '' ).length < MIN_NAME_LETTERS ) {
		return null;
	}
	const candidates = [
		...nameWords,
		...( command.keywords ?? [] ).flatMap( words ),
	];
	return typedWords.every( ( word ) =>
		candidates.some( ( candidate ) => candidate.startsWith( word ) )
	)
		? 'words'
		: null;
}

/**
 * The commands that match a search, best first. The order doesn't depend on
 * when each command was registered.
 *
 * @param {Object[]} commands Registered commands.
 * @param {string}   search   Current search.
 * @return {{command: Object, match: string}[]} Matches in order.
 */
export function rankCommands( commands, search ) {
	const byRank = ( ranks, a, b ) => ranks.indexOf( a ) - ranks.indexOf( b );
	return commands
		.map( ( command ) => ( {
			command,
			match: commandMatch( command, search ),
		} ) )
		.filter( ( { match } ) => match )
		.sort(
			( a, b ) =>
				byRank( TIERS, a.match, b.match ) ||
				byRank( CATEGORIES, a.command.category, b.command.category ) ||
				Number( b.command.name === MOST_USED ) -
					Number( a.command.name === MOST_USED ) ||
				( a.command.name < b.command.name ? -1 : 1 )
		);
}

/**
 * Whether a document's title has the search in it.
 *
 * @param {Object} document Document.
 * @param {string} search   Current search.
 * @return {boolean} Whether it does.
 */
export function titleHas( document, search ) {
	return normalize( document.title ).includes( normalize( search ) );
}

/**
 * Splits the documents around the commands. A document named exactly like the
 * search goes first, then a command matched by its initials or whole name,
 * then documents whose title starts with the search, then the other commands
 * and the rest of the documents, in the order the server sent them.
 *
 * @param {Object[]} documents Documents found for the search.
 * @param {string}   search    Current search.
 * @param {?string}  bestMatch How the best command matches, if any does.
 * @return {{before: Object[], after: Object[], hasExact: boolean}} Documents
 *         to list before and after the commands.
 */
export function splitDocuments( documents, search, bestMatch ) {
	const typed = normalize( search );
	const hasTitle = ( test ) => ( document ) =>
		test( normalize( document.title ) );
	const isExact = hasTitle( ( title ) => title === typed );
	const goesFirst =
		bestMatch === 'initials' || bestMatch === 'exact'
			? isExact
			: hasTitle( ( title ) => title.startsWith( typed ) );
	return {
		before: documents.filter( goesFirst ),
		after: documents.filter( ( document ) => ! goesFirst( document ) ),
		hasExact: documents.some( isExact ),
	};
}
