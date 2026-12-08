// Pure helpers for pasting blocks copied in Notion, kept apart from the
// component so they can be tested without an editor.

/**
 * The clipboard type Notion keeps its own records of copied blocks under.
 * Its HTML leaves out most of what the blocks are, so the records are what
 * gets converted. Matches `ClipboardBlocks::MIME_TYPE` on the server.
 */
export const NOTION_BLOCKS_TYPE = 'text/_notion-blocks-v3-production';

/**
 * Notion's records of the copied blocks, or null for any other paste.
 *
 * @param {?DataTransfer} clipboardData The paste's clipboard.
 * @return {?string} The records, as Notion wrote them.
 */
export function getNotionBlocks( clipboardData ) {
	return clipboardData?.getData( NOTION_BLOCKS_TYPE ) || null;
}

/**
 * Whether a paste lands where blocks go: rich text, or a selection of
 * blocks. Fields such as property inputs keep their own paste.
 *
 * @param {?EventTarget} target Where the paste happened.
 * @return {boolean} True for editable content.
 */
export function isBlockPasteTarget( target ) {
	return !! target?.isContentEditable;
}

/**
 * A paste of the given content, as core's paste handling reads it. It
 * returns null where the browser won't build one with its own clipboard.
 *
 * @param {Object} content      Clipboard content.
 * @param {string} content.html HTML, block markup included.
 * @param {string} content.text Plain text.
 * @return {?ClipboardEvent} The event, ready to dispatch.
 */
export function createPasteEvent( { html, text } ) {
	const clipboardData = new window.DataTransfer();
	clipboardData.setData( 'text/html', html );
	clipboardData.setData( 'text/plain', text );
	const event = new window.ClipboardEvent( 'paste', {
		bubbles: true,
		cancelable: true,
		clipboardData,
	} );
	return event.clipboardData ? event : null;
}
