import {
	closestCenter,
	DndContext,
	KeyboardSensor,
	PointerSensor,
	useSensor,
	useSensors,
} from '@dnd-kit/core';
import {
	arrayMove,
	SortableContext,
	sortableKeyboardCoordinates,
	useSortable,
	verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { Button } from '@wordpress/components';
import { useEffect, useMemo, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { dragHandle } from '@wordpress/icons';

import useSortableDrop from '../hooks/useSortableDrop';
import { reorderTemplates } from '../templates';
import PopoverDragOverlay, { popoverDragListeners } from './PopoverDragOverlay';

import './SortableTemplateItems.scss';

function templateTitle( template ) {
	return template.title || __( 'Untitled template', 'cortext' );
}

function moveLabel( template ) {
	return sprintf(
		/* translators: %s: template title. */
		__( 'Move “%s”', 'cortext' ),
		templateTitle( template )
	);
}

function SortableTemplateItem( { template, children } ) {
	const {
		attributes,
		listeners,
		setNodeRef,
		setActivatorNodeRef,
		transform,
		transition,
		isDragging,
	} = useSortable( { id: template.id } );

	return (
		<div
			ref={ setNodeRef }
			className={
				'cortext-sortable-template' +
				( isDragging ? ' cortext-drop-placeholder' : '' )
			}
			style={ {
				transform: transform
					? `translate3d(0, ${ transform.y }px, 0)`
					: undefined,
				transition,
			} }
		>
			{ children }
			<Button
				ref={ setActivatorNodeRef }
				className="cortext-sortable-template__handle"
				icon={ dragHandle }
				iconSize={ 16 }
				size="small"
				label={ moveLabel( template ) }
				{ ...attributes }
				{ ...popoverDragListeners( listeners, isDragging ) }
			/>
		</div>
	);
}

// The lifted copy of a dragged template. The template stays in the menu as
// the place it will land on.
function TemplateItemCopy( { template, children } ) {
	return (
		<div
			className="cortext-drag-lift cortext-sortable-template cortext-sortable-template__drag-copy"
			aria-hidden="true"
			inert=""
		>
			{ children }
			<Button
				className="cortext-sortable-template__handle"
				icon={ dragHandle }
				iconSize={ 16 }
				size="small"
				label={ moveLabel( template ) }
				tabIndex={ -1 }
			/>
		</div>
	);
}

/**
 * Menu items for templates that can be dragged into a new order. The order
 * is saved on the templates, so every New menu follows it.
 *
 * @param {Object}   props
 * @param {Array}    props.templates  Templates in menu order.
 * @param {Function} props.renderItem Renders a template's menu item.
 * @param {Function} props.onError    Called with a message when a save fails.
 */
export default function SortableTemplateItems( {
	templates,
	renderItem,
	onError,
} ) {
	// The order being saved shows until the reloaded templates bring it.
	const [ pendingIds, setPendingIds ] = useState( null );
	useEffect( () => setPendingIds( null ), [ templates ] );
	const items = useMemo( () => {
		if ( ! pendingIds ) {
			return templates;
		}
		const byId = new Map(
			templates.map( ( template ) => [ template.id, template ] )
		);
		return pendingIds.map( ( id ) => byId.get( id ) ).filter( Boolean );
	}, [ templates, pendingIds ] );
	const sensors = useSensors(
		useSensor( PointerSensor, { activationConstraint: { distance: 5 } } ),
		useSensor( KeyboardSensor, {
			coordinateGetter: sortableKeyboardCoordinates,
		} )
	);

	// Templates by title, for screen readers.
	const labels = useMemo(
		() =>
			new Map(
				items.map( ( template ) => [
					template.id,
					templateTitle( template ),
				] )
			),
		[ items ]
	);
	const { draggedId, dropAnimation, ...drag } = useSortableDrop( {
		labels,
		onMove: ( { active, over } ) => {
			const ids = items.map( ( template ) => template.id );
			const next = arrayMove(
				items,
				ids.indexOf( active.id ),
				ids.indexOf( over.id )
			);
			setPendingIds( next.map( ( template ) => template.id ) );
			reorderTemplates( next ).catch( () => {
				setPendingIds( null );
				onError(
					__( "Couldn't save the templates' order.", 'cortext' )
				);
			} );
		},
	} );
	const draggedTemplate = items.find(
		( template ) => template.id === draggedId
	);

	return (
		<DndContext
			sensors={ sensors }
			collisionDetection={ closestCenter }
			{ ...drag }
		>
			<SortableContext
				items={ items.map( ( template ) => template.id ) }
				strategy={ verticalListSortingStrategy }
			>
				{ items.map( ( template ) => (
					<SortableTemplateItem
						key={ template.id }
						template={ template }
					>
						{ renderItem( template ) }
					</SortableTemplateItem>
				) ) }
			</SortableContext>
			<PopoverDragOverlay dropAnimation={ dropAnimation }>
				{ draggedTemplate ? (
					<TemplateItemCopy template={ draggedTemplate }>
						{ renderItem( draggedTemplate ) }
					</TemplateItemCopy>
				) : null }
			</PopoverDragOverlay>
		</DndContext>
	);
}
