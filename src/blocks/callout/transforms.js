import { cloneSanitizedBlock, createBlock } from '@wordpress/blocks';
import { RichText } from '@wordpress/block-editor';

const CALLOUT = 'cortext/callout';
const NEW_CALLOUT_ATTRIBUTES = { backgroundColor: 'gray-tint' };

// A quote's citation lives outside its inner blocks; keep it as a closing
// paragraph, the way core does when a quote is ungrouped.
function quoteContent( { citation }, innerBlocks ) {
	return RichText.isEmpty( citation )
		? innerBlocks
		: [
				...innerBlocks,
				createBlock( 'core/paragraph', { content: citation } ),
		  ];
}

export const CALLOUT_TRANSFORMS = {
	from: [
		// Containers hand over their content instead of ending up inside
		// the callout. These come before the wildcard so they win.
		{
			type: 'block',
			blocks: [ 'core/quote' ],
			transform: ( attributes, innerBlocks ) =>
				createBlock(
					CALLOUT,
					NEW_CALLOUT_ATTRIBUTES,
					quoteContent( attributes, innerBlocks )
				),
		},
		{
			type: 'block',
			blocks: [ 'core/group' ],
			transform: ( attributes, innerBlocks ) =>
				createBlock( CALLOUT, NEW_CALLOUT_ATTRIBUTES, innerBlocks ),
		},
		{
			// "Turn into" for any other selection, the same wrap core/group
			// offers. A callout is left out: wrapping one in another callout
			// is never what someone turning it into a callout means, and its
			// presets already change it in place. Cloning keeps the
			// originals from being moved out of the new callout when the
			// editor replaces them.
			type: 'block',
			isMultiBlock: true,
			blocks: [ '*' ],
			isMatch: ( attributes, blocks ) =>
				! blocks.some( ( block ) => block.name === CALLOUT ),
			__experimentalConvert( blocks ) {
				return createBlock(
					CALLOUT,
					NEW_CALLOUT_ATTRIBUTES,
					blocks.map( ( block ) => cloneSanitizedBlock( block ) )
				);
			},
		},
	],
	to: [
		{
			type: 'block',
			blocks: [ 'core/quote' ],
			transform: ( attributes, innerBlocks ) =>
				createBlock( 'core/quote', {}, innerBlocks ),
		},
		{
			type: 'block',
			blocks: [ 'core/group' ],
			transform: ( attributes, innerBlocks ) =>
				createBlock( 'core/group', {}, innerBlocks ),
		},
	],
	// Core offers "Ungroup" for this: the content stays, the box goes.
	ungroup: ( attributes, innerBlocks ) => innerBlocks,
};
