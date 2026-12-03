import { registerBlockType } from '@wordpress/blocks';

import metadata from './block.json';
import { deferredEdit } from '../deferredEdit';
import transforms from './transforms';

registerBlockType( metadata.name, {
	...metadata,
	edit: deferredEdit( metadata.name ),
	save: () => null,
	transforms,
} );
