import { registerBlockType } from '@wordpress/blocks';
import { plugins } from '@wordpress/icons';

import metadata from './block.json';
import { deferredEdit } from '../deferredEdit';
import { registerInstalledVariations } from './library';

registerBlockType( metadata.name, {
	...metadata,
	icon: plugins,
	edit: deferredEdit( metadata.name ),
	save: () => null,
} );

registerInstalledVariations();
