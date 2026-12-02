import { registerBlockType } from '@wordpress/blocks';
import { InnerBlocks } from '@wordpress/block-editor';
import { comment } from '@wordpress/icons';

import metadata from './block.json';
import { deferredEdit } from '../deferredEdit';
import { CALLOUT_TRANSFORMS } from './transforms';
import { CALLOUT_VARIATIONS } from './variations';

// PHP wraps the saved inner blocks with the box and icon on render (see
// `includes/Block/Callout.php`), so only the content lives in post_content.
registerBlockType( metadata.name, {
	...metadata,
	icon: comment,
	edit: deferredEdit( metadata.name ),
	save: () => <InnerBlocks.Content />,
	transforms: CALLOUT_TRANSFORMS,
	variations: CALLOUT_VARIATIONS,
} );
