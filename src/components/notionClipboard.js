// Pure helpers for pasting blocks copied in Notion, kept apart from the
// component so they can be tested without an editor.

/**
 * The clipboard type Notion keeps its own records of copied blocks under.
 * Its HTML leaves out most of what the blocks are, so the records are what
 * gets converted. Matches `ClipboardBlocks::MIME_TYPE` on the server.
 */
export const NOTION_BLOCKS_TYPE = 'text/_notion-blocks-v3-production';

/**
 * Where Notion keeps the records when the blocks were selected by dragging
 * over their text. The records come inside the selection, already cut to
 * where it starts and ends.
 */
export const NOTION_TEXT_SELECTION_TYPE = 'text/_notion-multi-text-production';

/**
 * Notion's records of the copied blocks, or null for any other paste,
 * including a few words from one line of Notion, which is only text.
 *
 * @param {?DataTransfer} clipboardData The paste's clipboard.
 * @return {?string} The records, as JSON.
 */
export function getNotionBlocks( clipboardData ) {
	const blocks = clipboardData?.getData( NOTION_BLOCKS_TYPE );
	if ( blocks ) {
		return blocks;
	}
	try {
		const { blockSelection } = JSON.parse(
			clipboardData.getData( NOTION_TEXT_SELECTION_TYPE )
		);
		return blockSelection ? JSON.stringify( blockSelection ) : null;
	} catch {
		return null;
	}
}

/**
 * Whether the copied blocks are a single line of text, which a title can
 * take as its own.
 *
 * @param {string} blocks Notion's records of the copied blocks.
 * @return {boolean} True for one text block with nothing inside.
 */
export function isLineOfText( blocks ) {
	try {
		const [ entry, ...others ] = JSON.parse( blocks ).blocks;
		const { value } = entry.blockSubtree.block[ entry.blockId ];
		const record = value.value ?? value;
		return (
			! others.length &&
			! record.content?.length &&
			[ 'text', 'header', 'sub_header', 'sub_sub_header' ].includes(
				record.type
			)
		);
	} catch {
		return false;
	}
}

/**
 * Where a paste of blocks goes: `cursor` for core to place it, `start` or
 * `end` of the document's body, or null for a paste that isn't the
 * document's, as in a field or a dialog.
 *
 * @param {Element} target              Where the paste happened.
 * @param {string}  blocks              Notion's records of the copied blocks.
 * @param {Object}  editor              The editor at the time.
 * @param {boolean} editor.isInCanvas   Whether the target is in the canvas.
 * @param {boolean} editor.hasSelection Whether a block is selected.
 * @return {?string} The place.
 */
export function getPastePlace( target, blocks, { isInCanvas, hasSelection } ) {
	if (
		target.closest( '[data-type="core/post-title"]' ) &&
		! isLineOfText( blocks )
	) {
		return 'start';
	}
	if ( isInCanvas && ( target.isContentEditable || hasSelection ) ) {
		return 'cursor';
	}
	return hasSelection ||
		target.isContentEditable ||
		target.closest( 'input, textarea, select, [role="dialog"]' )
		? null
		: 'end';
}

/**
 * The attribute each block that shows a file keeps its address in. A pasted
 * image can be turned into a cover or a media and text block.
 */
export const FILE_ATTRIBUTES = {
	'core/image': 'url',
	'core/video': 'src',
	'core/audio': 'src',
	'core/file': 'href',
	'core/cover': 'url',
	'core/media-text': 'mediaUrl',
};

/**
 * Whether an address is the one a paste leaves for a file Notion hosts,
 * until the file is copied. Matches `ClipboardBlocks::file_at()` on the
 * server.
 *
 * @param {?string} url Address in a block.
 * @return {boolean} True while the file is only in Notion.
 */
export function isNotionFile( url ) {
	return /^https:\/\/www\.notion\.so\/(image|signed)\/[^/?#]+\?table=block&id=[^&#]+&cache=v2$/.test(
		url ?? ''
	);
}

/**
 * The attributes that point a block at its file's copy, as an import
 * writes them.
 *
 * @param {string} name     Block name.
 * @param {Object} file     Copy in the media library.
 * @param {number} file.id  Attachment ID.
 * @param {string} file.url Address.
 * @return {Object} Block attributes.
 */
export function getCopyAttributes( name, { id, url } ) {
	return {
		[ name === 'core/media-text' ? 'mediaId' : 'id' ]: id,
		[ FILE_ATTRIBUTES[ name ] ]: url,
		...( name === 'core/image' && { sizeSlug: 'full' } ),
		...( name === 'core/file' && { textLinkHref: url } ),
	};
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
