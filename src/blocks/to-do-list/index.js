// To-dos are `core/list-item` blocks with a `checked` attribute; items
// without it are plain bullets. The saved `<li>` matches core's, so the state
// lives only in the block comment and a list reads as a bulleted list
// anywhere Cortext isn't running. The attribute has to exist before the
// first parse, otherwise the parser drops it and the state is lost, which is
// why this loads with the block types (see `../../components/registerBlocks`).
//
// The editor UI is in `./edit`, the public markup in
// `includes/Frontend/ToDoListRenderer.php`.
import { createBlock } from '@wordpress/blocks';
import { addFilter } from '@wordpress/hooks';

/**
 * Typing this at the start of a paragraph, followed by a space, starts a
 * to-do list.
 */
export const TO_DO_PREFIX = '[]';

/**
 * Whether a list item is a to-do (ticked or not) rather than a bullet.
 *
 * @param {Object} attributes List item attributes.
 * @return {boolean} True for to-dos.
 */
export function isToDo( attributes ) {
	return typeof attributes?.checked === 'boolean';
}

/**
 * A list holding one unticked to-do.
 *
 * @param {string} content Item text.
 * @return {Object} A `core/list` block.
 */
export function createToDoList( content = '' ) {
	return createBlock( 'core/list', {}, [
		createBlock( 'core/list-item', { content, checked: false } ),
	] );
}

addFilter(
	'blocks.registerBlockType',
	'cortext/to-do-list',
	( settings, name ) => {
		if ( name === 'core/list-item' ) {
			return {
				...settings,
				attributes: {
					...settings.attributes,
					checked: { type: 'boolean' },
				},
			};
		}

		if ( name === 'core/list' ) {
			return {
				...settings,
				transforms: {
					...settings.transforms,
					from: [
						...( settings.transforms?.from ?? [] ),
						{
							type: 'prefix',
							prefix: TO_DO_PREFIX,
							transform: createToDoList,
						},
					],
				},
			};
		}

		return settings;
	}
);
