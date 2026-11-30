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
 * @return {{clientId: string, attributeKey: string, text: string}} Where the
 *         text was typed, and the text.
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
	return {
		clientId,
		attributeKey,
		text: trigger === -1 ? '' : before.slice( trigger ),
	};
}

/**
 * Swaps the mention of a document back to the text it replaced, if the
 * attribute it was typed in still has exactly one. A caret after the mention
 * moves with the text, so it stays where the user left it.
 *
 * @param {Object} registry   Data registry of the editor holding the block.
 * @param {Object} typed      Where and what was typed, from `typedTrigger`.
 * @param {number} documentId Mentioned document.
 */
export function revertMentionInBlock( registry, typed, documentId ) {
	const { clientId, attributeKey, text } = typed;
	const { getBlock, getSelectionStart, getSelectionEnd } =
		registry.select( blockEditorStore );
	const attribute = getBlock( clientId )?.attributes?.[ attributeKey ];
	if ( attribute === undefined ) {
		return;
	}
	const reverted = mentionToText( String( attribute ), documentId, text );
	if ( reverted === null ) {
		return;
	}
	const { selectionChange, updateBlockAttributes } =
		registry.dispatch( blockEditorStore );
	updateBlockAttributes( clientId, {
		[ attributeKey ]:
			attribute instanceof RichTextData
				? RichTextData.fromHTMLString( reverted.html )
				: reverted.html,
	} );
	// Updating the text leaves the stored selection where it was.
	const start = getSelectionStart();
	if ( start.clientId !== clientId || start.attributeKey !== attributeKey ) {
		return;
	}
	const end = getSelectionEnd();
	const shift = ( { offset } ) =>
		offset > reverted.index ? offset + text.length - 1 : offset;
	selectionChange( clientId, attributeKey, shift( start ), shift( end ) );
}
