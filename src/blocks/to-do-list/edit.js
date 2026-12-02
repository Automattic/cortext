// Editor half of the to-do list (see `./index` for the data model).
//
// The checkbox is drawn by CSS in the item's start gutter, so clicking there
// ticks it; Mod+Enter ticks it from the keyboard, and the toolbar's Done
// button is the accessible control. The list toolbar turns a whole list into
// to-dos and back into bullets.
import { __ } from '@wordpress/i18n';
import { createHigherOrderComponent } from '@wordpress/compose';
import {
	BlockControls,
	store as blockEditorStore,
} from '@wordpress/block-editor';
import { registerBlockVariation } from '@wordpress/blocks';
import { ToolbarButton } from '@wordpress/components';
import { useDispatch, useRegistry, useSelect } from '@wordpress/data';
import { addFilter } from '@wordpress/hooks';
import { check } from '@wordpress/icons';
import { isKeyboardEvent } from '@wordpress/keycodes';

import { isToDo } from '.';
import { toDoListIcon } from '../../components/cortextIcons';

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

function ToDoListControls( { clientId } ) {
	const items = useSelect(
		( select ) => select( blockEditorStore ).getBlocks( clientId ),
		[ clientId ]
	);
	const { updateBlockAttributes } = useDispatch( blockEditorStore );
	const isToDoList =
		items.length > 0 &&
		items.every( ( item ) => isToDo( item.attributes ) );

	return (
		<BlockControls group="block">
			<ToolbarButton
				icon={ toDoListIcon }
				label={ __( 'To-do list', 'cortext' ) }
				isPressed={ isToDoList }
				onClick={ () => {
					const changes = toggleListAttributes( items, ! isToDoList );
					updateBlockAttributes( Object.keys( changes ), changes, {
						uniqueByBlock: true,
					} );
				} }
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
					{ isSelected && name === 'core/list' && (
						<ToDoListControls clientId={ clientId } />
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
	scope: [ 'inserter' ],
	innerBlocks: [ [ 'core/list-item', { checked: false } ] ],
} );
