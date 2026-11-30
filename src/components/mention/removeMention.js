import { store as blockEditorStore } from '@wordpress/block-editor';
import {
	RichTextData,
	create,
	remove,
	toHTMLString,
} from '@wordpress/rich-text';

import { MENTION_FORMAT } from './constants';

// Mentions can't be edited from inside, so rich text keeps each one as a
// single replacement character.
function mentionIndexes( value, documentId ) {
	return value.replacements.flatMap( ( replacement, index ) =>
		replacement?.type === MENTION_FORMAT &&
		replacement.attributes?.id === String( documentId )
			? [ index ]
			: []
	);
}

/**
 * Removes the one mention of a document from rich-text HTML, along with the
 * space after it. Returns null when there is no mention to remove, or more
 * than one and it isn't clear which.
 *
 * @param {string} html       Rich-text HTML.
 * @param {number} documentId Mentioned document.
 * @return {string|null} The HTML without the mention.
 */
export function withoutMention( html, documentId ) {
	const value = create( { html } );
	const indexes = mentionIndexes( value, documentId );
	if ( indexes.length !== 1 ) {
		return null;
	}
	const start = indexes[ 0 ];
	let end = start + 1;
	if ( value.text[ end ] === ' ' || value.text[ end ] === '\u00a0' ) {
		end += 1;
	}
	return toHTMLString( { value: remove( value, start, end ) } );
}

/**
 * Removes the mention of a document from a block's text, if the block still
 * has exactly one.
 *
 * @param {Object} registry   Data registry of the editor holding the block.
 * @param {string} clientId   Block the mention was inserted in.
 * @param {number} documentId Mentioned document.
 */
export function removeMentionFromBlock( registry, clientId, documentId ) {
	const block = registry.select( blockEditorStore ).getBlock( clientId );
	if ( ! block ) {
		return;
	}
	for ( const [ key, attribute ] of Object.entries( block.attributes ) ) {
		const isRichText = attribute instanceof RichTextData;
		if ( ! isRichText && typeof attribute !== 'string' ) {
			continue;
		}
		const html = withoutMention( String( attribute ), documentId );
		if ( html !== null ) {
			registry
				.dispatch( blockEditorStore )
				.updateBlockAttributes( clientId, {
					[ key ]: isRichText
						? RichTextData.fromHTMLString( html )
						: html,
				} );
			return;
		}
	}
}
