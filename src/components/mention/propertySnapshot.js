import { decodeEntities } from '@wordpress/html-entities';
import { escapeHTML } from '@wordpress/escape-html';

import { propertyMarkup } from '../../utils/propertyMarkup';
import { propertyText } from '../../utils/propertyText';

/**
 * A reference that shows the property's name, faded: for an empty value, and
 * in a template, where each row fills in its own.
 *
 * @param {Object} field Property from `propertyField` or `systemPropertyFields`, or a table column built on one.
 * @return {{text: string, html: string, empty: boolean}} Snapshot.
 */
export function propertyPlaceholder( field ) {
	return {
		text: field.label,
		html: escapeHTML( field.label ),
		empty: true,
	};
}

/**
 * What a property reference shows: the property's value, drawn like the
 * properties panel draws it, or its name as a placeholder when the value is
 * empty. `text` is the plain version, for previews.
 *
 * Text properties are saved HTML-encoded (`a < b` as `a &lt; b`), and the
 * preview goes in as plain text, so decode it first.
 *
 * @param {Object} field  Property from `propertyField` or `systemPropertyFields`, or a table column built on one.
 * @param {Object} record Edited row record.
 * @return {{text: string, html: string, empty: boolean}} Snapshot.
 */
export function propertySnapshot( field, record ) {
	const html = propertyMarkup( field, record );
	if ( ! html ) {
		return propertyPlaceholder( field );
	}
	return {
		text: decodeEntities( propertyText( field, record ) ),
		html,
		empty: false,
	};
}
