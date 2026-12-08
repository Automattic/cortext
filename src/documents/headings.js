import { create } from '@wordpress/rich-text';

/**
 * The document's headings in reading order, nested ones included (a heading
 * inside columns or a group counts too). Empty headings are left out, since
 * they give nothing to jump to.
 *
 * @param {Array<Object>} blocks Block tree from the block editor store.
 * @return {Array<{clientId: string, level: number, text: string}>} Headings.
 */
export function getDocumentHeadings( blocks ) {
	const headings = [];
	const walk = ( list ) => {
		for ( const block of list ) {
			if ( block.name === 'core/heading' ) {
				// `content` may be a RichTextData object, not a string.
				const text = create( {
					html: String( block.attributes.content ?? '' ),
				} ).text.trim();
				if ( text ) {
					headings.push( {
						clientId: block.clientId,
						level: block.attributes.level ?? 2,
						text,
					} );
				}
			}
			walk( block.innerBlocks ?? [] );
		}
	};
	walk( blocks );
	return headings;
}
