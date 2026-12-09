import { decodeEntities } from '@wordpress/html-entities';

import { propertyText } from '../../utils/propertyText';

/**
 * The text a property reference shows: the property's value, or its name as
 * a placeholder when the value is empty.
 *
 * Text properties are saved HTML-encoded (`a < b` as `a &lt; b`), and the
 * snapshot goes in as plain text, so decode it first.
 *
 * @param {Object} field  Field from `mapField` or `systemFields`.
 * @param {Object} record Edited row record.
 * @return {{text: string, empty: boolean}} Snapshot to save in the text.
 */
export function propertySnapshot( field, record ) {
	const text = decodeEntities( propertyText( field, record ) );
	return text ? { text, empty: false } : { text: field.label, empty: true };
}
