import { decodeEntities } from '@wordpress/html-entities';
import { __, sprintf } from '@wordpress/i18n';

/**
 * Returns a title as the text to show. Titles are stored as HTML, so "R&D" can
 * be saved as "R&amp;D". The result is plain text: render it as text, and never
 * save it or use it as HTML.
 *
 * @param {?Object|string} title Title object from REST, or a stored title.
 * @return {string} Title text, or an empty string.
 */
export function titleText( title ) {
	return decodeTitle( storedTitle( title ) );
}

// HTML also reads some old entity names without their semicolon, which would
// turn "Sales&regions" into "Sales®ions". Only whole entities are decoded.
function decodeTitle( html ) {
	return html.replace(
		/&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]*);/gi,
		( entity ) => {
			const text = decodeEntities( entity );
			// "&notes;" isn't an entity, but it starts like "&not".
			return text.length > 1 && text.endsWith( ';' ) ? entity : text;
		}
	);
}

function storedTitle( title ) {
	return typeof title === 'string'
		? title
		: title?.raw || title?.rendered || '';
}

/**
 * Returns what to save for a title edited from its `titleText()`. A title stored
 * with entities keeps them.
 *
 * @param {string}         text  Text the person typed.
 * @param {?Object|string} title Title it replaces.
 * @return {string} Title to save.
 */
export function editedTitle( text, title ) {
	if ( titleText( title ) === storedTitle( title ) ) {
		return text;
	}
	return text
		.replace( /&/g, '&amp;' )
		.replace( /</g, '&lt;' )
		.replace( />/g, '&gt;' );
}

/**
 * Resolve a display title from a raw record. Core-data may return title
 * objects, plain strings, or nothing; every sidebar list should fall back to
 * the same `(untitled)` label.
 *
 * @param {?Object} record Document record (page, collection, or favorite).
 * @return {string} Trimmed display title, or `(untitled)` if blank.
 */
export function documentTitle( record ) {
	if ( ! record ) {
		return __( '(untitled)', 'cortext' );
	}
	const title = record.title;
	if ( typeof title === 'string' ) {
		return titleText( title ).trim() || __( '(untitled)', 'cortext' );
	}
	// The rendered title comes through `the_title`, which turns quotes and
	// "6x4" into entities.
	return (
		decodeTitle( title?.rendered ?? '' ).trim() ||
		titleText( title ).trim() ||
		__( '(untitled)', 'cortext' )
	);
}

/**
 * Returns the collection label shown under a row title.
 *
 * @param {?Object} doc Document summary from `/cortext/v1/documents`.
 * @return {string} Localized collection label, or an empty string.
 */
export function collectionHint( doc ) {
	const collectionTitle = titleText( doc?.collection?.title ).trim();
	if ( ! collectionTitle ) {
		return '';
	}
	return sprintf(
		/* translators: %s: collection title */
		__( 'in %s', 'cortext' ),
		collectionTitle
	);
}
