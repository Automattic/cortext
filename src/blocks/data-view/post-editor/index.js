/**
 * Registers `cortext/data-view` in the WordPress post and site editors.
 *
 * This entry loads only on `enqueue_block_editor_assets`, which the Cortext
 * app never fires, so it never meets the app's own registration in
 * `src/blocks/data-view/index.js`.
 */
import '../../../components/collectionsBlockCategory';

import { registerBlockType } from '@wordpress/blocks';

import metadata from '../block.json';
import save from '../save';
import Edit from './edit';

registerBlockType( metadata.name, {
	...metadata,
	edit: Edit,
	save,
} );
