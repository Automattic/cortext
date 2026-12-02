// A to-do list is a `core/list` with `toDo: true`, and its to-dos are
// `core/list-item` blocks with a `checked` attribute; items without it are
// plain bullets. The list attribute gives the to-do list its own icon and
// lets the inserter and "Transform" tell the two lists apart; the item
// attribute draws the checkbox. The saved markup matches core's, so both live
// only in the block comments and a to-do list reads as a bulleted list
// anywhere Cortext isn't running. The attributes have to exist before the
// first parse, otherwise the parser drops them and the state is lost, which
// is why this loads with the block types (see
// `../../components/registerBlocks`).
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
	return createBlock( 'core/list', { toDo: true }, [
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
				attributes: {
					...settings.attributes,
					toDo: { type: 'boolean' },
				},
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
