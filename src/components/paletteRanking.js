import { defaultFilter } from 'cmdk';

// cmdk re-scores and re-sorts every item on each keystroke. For server-side
// search results (the documents group) that means the highlighted item can
// hop around the list as the user types. Pin all document commands to a
// constant score so cmdk keeps the server's order and stops shuffling them.
// The pinned score sits between cmdk's scores for a word match (0.89 and up)
// and a loose match, so an action the search names ranks above documents
// that only mention it.
export const DOCUMENT_RESULT_SCORE = 0.5;

/**
 * Whether cmdk ranks an action above the pinned document results for a
 * search.
 *
 * @param {string}   label    The action's searchable label.
 * @param {string}   search   The current search.
 * @param {string[]} keywords The action's keywords.
 * @return {boolean} True when the action scores above the documents.
 */
export function outranksDocuments( label, search, keywords ) {
	return defaultFilter( label, search, keywords ) > DOCUMENT_RESULT_SCORE;
}
