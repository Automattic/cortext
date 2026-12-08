/**
 * Cortext additions to the WordPress post and site editors: the
 * `cortext/property` block bindings source and the `cortext/data-view`
 * block, which register themselves on import, and the "Collection" Query
 * Loop.
 */
import { registerBlockVariation } from '@wordpress/blocks';
import { addFilter } from '@wordpress/hooks';

import './blocks/property-bindings';
import {
	collectionVariation,
	withCollectionPicker,
} from './collection-query/variation';
import './blocks/data-view/post-editor';

registerBlockVariation( 'core/query', collectionVariation );
addFilter(
	'editor.BlockEdit',
	'cortext/collection-query-picker',
	withCollectionPicker
);
