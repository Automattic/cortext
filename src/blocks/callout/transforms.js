import { cloneSanitizedBlock, createBlock } from '@wordpress/blocks';

export const CALLOUT_TRANSFORMS = {
	from: [
		{
			// "Turn into" for any selection, the same wrap core/group offers.
			// Cloning keeps the originals from being moved out of the new
			// callout when the editor replaces them.
			type: 'block',
			isMultiBlock: true,
			blocks: [ '*' ],
			// A callout switches between its presets instead of getting
			// another callout around it.
			isMatch: ( attributes, blocks ) =>
				! blocks.some( ( { name } ) => name === 'cortext/callout' ),
			__experimentalConvert( blocks ) {
				return createBlock(
					'cortext/callout',
					{ backgroundColor: 'gray-tint' },
					blocks.map( ( block ) => cloneSanitizedBlock( block ) )
				);
			},
		},
	],
	to: [
		{
			type: 'block',
			blocks: [ 'core/group' ],
			transform: ( attributes, innerBlocks ) =>
				createBlock( 'core/group', {}, innerBlocks ),
		},
	],
};
