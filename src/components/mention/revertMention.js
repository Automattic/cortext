import { store as blockEditorStore } from '@wordpress/block-editor';
import {
	RichTextData,
	create,
	insert,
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
 * Puts back the text a mention replaced: swaps the one mention of a document
 * for `text`. The space after the mention stays, so later words don't run
 * into it. Returns null when there is no mention to swap, or more than one
 * and it isn't clear which.
 *
 * @param {string} html       Rich-text HTML.
 * @param {number} documentId Mentioned document.
 * @param {string} text       Text to put in its place.
 * @return {{html: string, index: number}|null} The HTML with the text back,
 *                                              and where the mention was.
 */
export function mentionToText( html, documentId, text ) {
	const value = create( { html } );
	const indexes = mentionIndexes( value, documentId );
	if ( indexes.length !== 1 ) {
		return null;
	}
	const [ index ] = indexes;
	return {
		html: toHTMLString( {
			value: insert( value, text, index, index + 1 ),
		} ),
		index,
	};
}

/**
 * The text typed from the `#` up to the caret, read before a completion
 * replaces it.
 *
 * @param {Object} registry Data registry of the editor holding the block.
 * @return {{clientId: string, text: string}} Block and typed text.
 */
export function typedTrigger( registry ) {
	const { getBlock, getSelectionStart } = registry.select( blockEditorStore );
	const { clientId, attributeKey, offset } = getSelectionStart();
	const attribute = getBlock( clientId )?.attributes?.[ attributeKey ];
	const before = create( { html: String( attribute ?? '' ) } ).text.slice(
		0,
		offset
	);
	const trigger = before.lastIndexOf( '#' );
	return { clientId, text: trigger === -1 ? '' : before.slice( trigger ) };
}

/**
 * Swaps the mention of a document in a block back to the text it replaced,
 * if the block still has exactly one. A caret after the mention moves with
 * the text, so it stays where the user left it.
 *
 * @param {Object} registry   Data registry of the editor holding the block.
 * @param {string} clientId   Block the mention was inserted in.
 * @param {number} documentId Mentioned document.
 * @param {string} text       Text the mention replaced.
 */
export function revertMentionInBlock( registry, clientId, documentId, text ) {
	const block = registry.select( blockEditorStore ).getBlock( clientId );
	if ( ! block ) {
		return;
	}
	for ( const [ key, attribute ] of Object.entries( block.attributes ) ) {
		const isRichText = attribute instanceof RichTextData;
		if ( ! isRichText && typeof attribute !== 'string' ) {
			continue;
		}
		const reverted = mentionToText( String( attribute ), documentId, text );
		if ( reverted === null ) {
			continue;
		}
		const { getSelectionStart, getSelectionEnd } =
			registry.select( blockEditorStore );
		const { selectionChange, updateBlockAttributes } =
			registry.dispatch( blockEditorStore );
		const start = getSelectionStart();
		const end = getSelectionEnd();
		updateBlockAttributes( clientId, {
			[ key ]: isRichText
				? RichTextData.fromHTMLString( reverted.html )
				: reverted.html,
		} );
		const shift = ( selection ) =>
			selection.clientId === clientId &&
			selection.attributeKey === key &&
			selection.offset > reverted.index
				? selection.offset + text.length - 1
				: selection.offset;
		if ( start.clientId === clientId && start.attributeKey === key ) {
			selectionChange( clientId, key, shift( start ), shift( end ) );
		}
		return;
	}
}
