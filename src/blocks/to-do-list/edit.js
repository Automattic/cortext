// Editor half of the to-do list (see `./index` for the data model).
//
// The checkbox is drawn by CSS in the item's start gutter, so clicking there
// ticks it; Mod+Enter ticks it from the keyboard, and the toolbar's Done
// button is the accessible control. A list's "To-do list" toolbar button and
// "Transform" menu switch it between a to-do list and a plain one, and every
// list keeps its items in step with that (see `listChanges`).
import { __ } from '@wordpress/i18n';
import { createHigherOrderComponent } from '@wordpress/compose';
import {
	BlockControls,
	store as blockEditorStore,
} from '@wordpress/block-editor';
import { registerBlockVariation } from '@wordpress/blocks';
import { ToolbarButton } from '@wordpress/components';
import { useDispatch, useRegistry, useSelect } from '@wordpress/data';
import { useEffect, useRef } from '@wordpress/element';
import { addFilter } from '@wordpress/hooks';
import { check, list } from '@wordpress/icons';
import { isKeyboardEvent } from '@wordpress/keycodes';

import { isToDo } from '.';
import { toDoIcon, toDoListIcon } from '../../components/cortextIcons';

/**
 * The list item Enter added next to a to-do. Depending on where the caret
 * was, the editor inserts an empty item before or after it, or splits it and
 * copies its attributes to the second half, so the new item can come out as
 * a bullet or as a ticked to-do. Callers make it an unticked to-do.
 *
 * Enter on an empty item moves it out of its list instead, so the list is
 * read before and after Enter by its own ID, never through the item.
 *
 * @param {Object}   select Block editor selectors.
 * @param {string}   listId The list the to-do was in when Enter was pressed.
 * @param {string[]} before The list's item order before Enter.
 * @return {string|undefined} Client ID of the new item, if Enter added one.
 */
export function itemAddedByEnter( select, listId, before ) {
	const order = select.getBlockOrder( listId );
	if ( order.length !== before.length + 1 ) {
		return undefined;
	}
	return order.find( ( id ) => ! before.includes( id ) );
}

/**
 * Attributes that turn a list's items into to-dos, or back into bullets.
 *
 * @param {Object[]} items   The list's `core/list-item` blocks.
 * @param {boolean}  toToDos Whether to make them to-dos.
 * @return {Object} Attributes keyed by client ID, for `updateBlockAttributes`.
 */
export function toggleListAttributes( items, toToDos ) {
	return Object.fromEntries(
		items
			.filter( ( item ) => isToDo( item.attributes ) !== toToDos )
			.map( ( item ) => [
				item.clientId,
				{ checked: toToDos ? false : undefined },
			] )
	);
}

/**
 * What has to change to keep a list and its items in step.
 *
 * - When the list was just switched (toolbar, "Transform", undo), its items
 *   follow: they become unticked to-dos, or bullets.
 * - Otherwise, a to-do list turns any bullet that lands in it, from the
 *   in-between inserter, a paste or a drop, into an unticked to-do.
 * - A plain list whose items are all to-dos becomes a to-do list. That's the
 *   nested list Tab creates under a to-do, which core makes without the list
 *   attribute but with copies of the item's attributes.
 *
 * @param {Object[]} items   The list's `core/list-item` blocks.
 * @param {boolean}  toDo    Whether the list is a to-do list now.
 * @param {boolean}  wasToDo Whether it was at the last check.
 * @return {{list?: Object, items?: Object}} Attributes for the list, and for
 *                                           items keyed by client ID.
 */
export function listChanges( items, toDo, wasToDo ) {
	if ( toDo !== wasToDo ) {
		return { items: toggleListAttributes( items, toDo ) };
	}
	if ( toDo ) {
		return { items: toggleListAttributes( items, true ) };
	}
	if (
		items.length &&
		items.every( ( item ) => isToDo( item.attributes ) )
	) {
		return { list: { toDo: true } };
	}
	return {};
}

function useListSync( clientId, toDo ) {
	const registry = useRegistry();
	const items = useSelect(
		( select ) => select( blockEditorStore ).getBlocks( clientId ),
		[ clientId ]
	);
	const wasToDo = useRef( toDo );

	useEffect( () => {
		const changes = listChanges( items, toDo, wasToDo.current );
		wasToDo.current = toDo;
		const itemIds = Object.keys( changes.items ?? {} );
		if ( ! changes.list && ! itemIds.length ) {
			return;
		}
		const {
			__unstableMarkNextChangeAsNotPersistent,
			updateBlockAttributes,
		} = registry.dispatch( blockEditorStore );
		__unstableMarkNextChangeAsNotPersistent();
		if ( changes.list ) {
			updateBlockAttributes( clientId, changes.list );
		} else {
			updateBlockAttributes( itemIds, changes.items, {
				uniqueByBlock: true,
			} );
		}
	}, [ registry, clientId, items, toDo ] );
}

function ListSync( { clientId, toDo } ) {
	useListSync( clientId, toDo );
	return null;
}

function useToggleChecked( clientId, checked ) {
	const { updateBlockAttributes } = useDispatch( blockEditorStore );
	return () => updateBlockAttributes( clientId, { checked: ! checked } );
}

function useToDoItemProps( clientId, checked ) {
	const registry = useRegistry();
	const toggle = useToggleChecked( clientId, checked );

	return {
		className: checked ? 'cortext-to-do is-checked' : 'cortext-to-do',
		onMouseDown( event ) {
			const item = event.currentTarget;
			const text = item.firstElementChild;
			// Nested items bubble up here too; only the item's own gutter counts.
			if ( event.target !== item || ! text ) {
				return;
			}
			const { left, right } = text.getBoundingClientRect();
			const rtl =
				item.ownerDocument.defaultView.getComputedStyle( item )
					.direction === 'rtl';
			if ( rtl ? event.clientX <= right : event.clientX >= left ) {
				return;
			}
			event.preventDefault();
			toggle();
		},
		// Capture, because rich text handles Enter on the editable element
		// itself, before the event bubbles up to the item.
		onKeyDownCapture( event ) {
			// Nested items sit inside this one, and capture reaches the
			// outermost item first; only the item's own text counts.
			if (
				event.defaultPrevented ||
				event.target.closest( '[data-block]' ) !== event.currentTarget
			) {
				return;
			}
			if ( isKeyboardEvent.primary( event, 'enter' ) ) {
				// Keep rich text from splitting the item too.
				event.preventDefault();
				toggle();
				return;
			}
			if (
				event.key !== 'Enter' ||
				event.shiftKey ||
				event.altKey ||
				event.metaKey ||
				event.ctrlKey
			) {
				return;
			}
			// Read the siblings before rich text adds the new item.
			const select = registry.select( blockEditorStore );
			const listId = select.getBlockRootClientId( clientId );
			const before = select.getBlockOrder( listId );
			setTimeout( () => {
				const added = itemAddedByEnter(
					registry.select( blockEditorStore ),
					listId,
					before
				);
				if ( ! added ) {
					return;
				}
				const {
					__unstableMarkNextChangeAsNotPersistent,
					updateBlockAttributes,
				} = registry.dispatch( blockEditorStore );
				__unstableMarkNextChangeAsNotPersistent();
				updateBlockAttributes( added, { checked: false } );
			} );
		},
	};
}

function ToDoItemBlock( { BlockListBlock, ...props } ) {
	const { clientId, attributes, wrapperProps } = props;
	const toDoProps = useToDoItemProps( clientId, attributes.checked );
	return (
		<BlockListBlock
			{ ...props }
			wrapperProps={ {
				...wrapperProps,
				...toDoProps,
				className: [ wrapperProps?.className, toDoProps.className ]
					.filter( Boolean )
					.join( ' ' ),
			} }
		/>
	);
}

const withToDoItemWrapper = createHigherOrderComponent(
	( BlockListBlock ) =>
		function ToDoItemWrapper( props ) {
			if (
				props.name !== 'core/list-item' ||
				! isToDo( props.attributes )
			) {
				return <BlockListBlock { ...props } />;
			}
			return (
				<ToDoItemBlock { ...props } BlockListBlock={ BlockListBlock } />
			);
		},
	'withToDoItemWrapper'
);

function ToDoItemControls( { clientId, checked } ) {
	const toggle = useToggleChecked( clientId, checked );
	return (
		<BlockControls group="block">
			<ToolbarButton
				icon={ check }
				label={ __( 'Done', 'cortext' ) }
				isPressed={ checked }
				onClick={ toggle }
			/>
		</BlockControls>
	);
}

function ToDoListControls( { clientId, toDo } ) {
	const { updateBlockAttributes } = useDispatch( blockEditorStore );
	return (
		<BlockControls group="block">
			<ToolbarButton
				icon={ toDoListIcon }
				label={ __( 'To-do list', 'cortext' ) }
				isPressed={ toDo }
				onClick={ () =>
					updateBlockAttributes( clientId, {
						toDo: toDo ? undefined : true,
					} )
				}
			/>
		</BlockControls>
	);
}

const withToDoControls = createHigherOrderComponent(
	( BlockEdit ) =>
		function ToDoControls( props ) {
			const { name, attributes, clientId, isSelected } = props;
			return (
				<>
					<BlockEdit { ...props } />
					{ isSelected &&
						name === 'core/list-item' &&
						isToDo( attributes ) && (
							<ToDoItemControls
								clientId={ clientId }
								checked={ attributes.checked }
							/>
						) }
					{ name === 'core/list' && (
						<ListSync
							clientId={ clientId }
							toDo={ !! attributes.toDo }
						/>
					) }
					{ isSelected && name === 'core/list' && (
						<ToDoListControls
							clientId={ clientId }
							toDo={ !! attributes.toDo }
						/>
					) }
				</>
			);
		},
	'withToDoControls'
);

addFilter(
	'editor.BlockListBlock',
	'cortext/to-do-list/item-wrapper',
	withToDoItemWrapper
);
addFilter(
	'editor.BlockEdit',
	'cortext/to-do-list/controls',
	withToDoControls
);

// "List" and "To-do list" are the two sides of the "Transform" menu. Picking
// one only sets the list attribute; the list's items follow (see
// `listChanges`).
registerBlockVariation( 'core/list', {
	name: 'cortext-plain-list',
	title: __( 'List', 'cortext' ),
	icon: list,
	scope: [ 'transform' ],
	attributes: { toDo: undefined },
	isActive: ( attributes ) => ! attributes.toDo,
} );

registerBlockVariation( 'core/list', {
	name: 'cortext-to-do-list',
	title: __( 'To-do list', 'cortext' ),
	description: __( 'Track tasks with checkboxes.', 'cortext' ),
	icon: toDoListIcon,
	keywords: [
		__( 'todo', 'cortext' ),
		__( 'checklist', 'cortext' ),
		__( 'checkbox', 'cortext' ),
		__( 'task', 'cortext' ),
	],
	scope: [ 'inserter', 'transform' ],
	attributes: { toDo: true },
	innerBlocks: [ [ 'core/list-item', { checked: false } ] ],
	isActive: ( attributes ) => !! attributes.toDo,
} );

// Gives to-dos their own icon and name in List View and the block toolbar.
registerBlockVariation( 'core/list-item', {
	name: 'cortext-to-do',
	title: __( 'To-do', 'cortext' ),
	icon: toDoIcon,
	scope: [],
	isActive: ( attributes ) => isToDo( attributes ),
} );
