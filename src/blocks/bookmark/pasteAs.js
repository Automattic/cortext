// Pure helpers for the "Paste as" menu, kept apart from the component so
// they can be tested without an editor.
import { getBlockVariations } from '@wordpress/blocks';
import { isURL } from '@wordpress/url';

/**
 * The pasted text when it is a single http(s) link, else null.
 *
 * @param {string} text Plain text from the clipboard.
 * @return {?string} The link, trimmed.
 */
export function getPastedLink( text ) {
	const trimmed = ( text ?? '' ).trim();
	if (
		! trimmed ||
		/\s/.test( trimmed ) ||
		! /^https?:\/\//i.test( trimmed ) ||
		! isURL( trimmed )
	) {
		return null;
	}
	return trimmed;
}

/**
 * Whether a provider the embed block knows (YouTube, X…) recognizes the
 * link. The menu then suggests Embed first instead of Bookmark.
 *
 * @param {string} url Pasted link.
 * @return {boolean} True for a known embed provider.
 */
export function isKnownEmbed( url ) {
	return (
		getBlockVariations( 'core/embed' )?.some( ( { patterns } ) =>
			patterns?.some( ( pattern ) => pattern.test( url ) )
		) ?? false
	);
}

export const PASTE_AS_OPTIONS = [ 'url', 'bookmark', 'embed' ];

/**
 * The option the menu starts on.
 *
 * @param {string} url Pasted link.
 * @return {string} One of PASTE_AS_OPTIONS.
 */
export function getDefaultPasteAsOption( url ) {
	return isKnownEmbed( url ) ? 'embed' : 'bookmark';
}
