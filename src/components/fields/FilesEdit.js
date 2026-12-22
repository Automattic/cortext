import { __, sprintf } from '@wordpress/i18n';
import { Button, Popover } from '@wordpress/components';
import { useEffect, useMemo, useRef, useState } from '@wordpress/element';
import { Icon, external } from '@wordpress/icons';
import {
	DndContext,
	KeyboardSensor,
	PointerSensor,
	closestCenter,
	useSensor,
	useSensors,
} from '@dnd-kit/core';
import {
	SortableContext,
	arrayMove,
	rectSortingStrategy,
	sortableKeyboardCoordinates,
	useSortable,
} from '@dnd-kit/sortable';

import './FilesEdit.scss';

import useSortableDrop from '../../hooks/useSortableDrop';
import MediaPicker from '../MediaPicker';
import PopoverDragOverlay, {
	popoverDragListeners,
} from '../PopoverDragOverlay';
import ValueDescription, { useValueDescriptionId } from './ValueDescription';
import FilesPreview, {
	FileTile,
	fileFromAttachment,
	filesFromValue,
} from './FilesPreview';

// Tiles differ in width (thumbnails vs file names), and the grid strategy
// scales them to the slot they pass over. Translating only keeps each tile
// at its own size while it moves.
function translateOnly( transform ) {
	return transform
		? `translate3d(${ transform.x }px, ${ transform.y }px, 0)`
		: undefined;
}

function SortableFile( { file, onRemove } ) {
	const {
		attributes,
		listeners,
		setNodeRef,
		transform,
		transition,
		isDragging,
	} = useSortable( { id: file.id } );
	return (
		<li
			ref={ setNodeRef }
			style={ { transform: translateOnly( transform ), transition } }
			className={
				'cortext-files-edit__item' +
				( isDragging
					? ' cortext-drop-placeholder cortext-drop-placeholder--card'
					: '' )
			}
		>
			<button
				type="button"
				className="cortext-files-edit__handle"
				aria-label={ sprintf(
					/* translators: %s: file name */
					__( 'Reorder %s', 'cortext' ),
					file.filename
				) }
				{ ...attributes }
				{ ...popoverDragListeners( listeners, isDragging ) }
			>
				<FileTile file={ file } />
			</button>
			<a
				className="cortext-files-edit__open"
				href={ file.url }
				target="_blank"
				rel="noreferrer"
				aria-label={ sprintf(
					/* translators: %s: file name */
					__( 'Open %s', 'cortext' ),
					file.filename
				) }
			>
				<Icon icon={ external } size={ 12 } />
			</a>
			<button
				type="button"
				className="cortext-files-edit__remove"
				aria-label={ sprintf(
					/* translators: %s: file name */
					__( 'Remove %s', 'cortext' ),
					file.filename
				) }
				onClick={ onRemove }
			>
				×
			</button>
		</li>
	);
}

// Files cell and property editor. The trigger shows the current files; the
// popover lists them for drag-to-reorder and removal, and opens the media
// library to add more. Each change saves straight away with the new ID
// order, like the multiselect editor.
export default function FilesEdit( {
	rowId,
	value,
	onSave,
	onCancel,
	label,
	defaultOpen = true,
	triggerClassName = 'cortext-files-edit__toggle',
} ) {
	const [ anchor, setAnchor ] = useState( null );
	const [ isOpen, setIsOpen ] = useState( defaultOpen );
	const [ current, setCurrent ] = useState( () => filesFromValue( value ) );
	const valueId = useValueDescriptionId();
	const currentRef = useRef( current );
	const addButtonRef = useRef( null );

	useEffect( () => {
		const next = filesFromValue( value );
		currentRef.current = next;
		setCurrent( next );
	}, [ value ] );

	const sensors = useSensors(
		useSensor( PointerSensor, { activationConstraint: { distance: 4 } } ),
		useSensor( KeyboardSensor, {
			coordinateGetter: sortableKeyboardCoordinates,
		} )
	);

	// Files by name, for screen readers.
	const labels = useMemo(
		() => new Map( current.map( ( file ) => [ file.id, file.filename ] ) ),
		[ current ]
	);

	const save = ( next ) => {
		currentRef.current = next;
		setCurrent( next );
		onSave( next.map( ( file ) => file.id ) );
	};

	const handleAdd = ( attachments ) => {
		const known = new Set( currentRef.current.map( ( file ) => file.id ) );
		const added = attachments
			.filter( ( attachment ) => ! known.has( attachment.id ) )
			.map( fileFromAttachment );
		if ( added.length > 0 ) {
			save( [ ...currentRef.current, ...added ] );
		}
	};

	const { draggedId, dropAnimation, ...drag } = useSortableDrop( {
		labels,
		onMove: ( { active, over } ) => {
			const files = currentRef.current;
			const from = files.findIndex( ( file ) => file.id === active.id );
			const to = files.findIndex( ( file ) => file.id === over.id );
			if ( from >= 0 && to >= 0 ) {
				save( arrayMove( files, from, to ) );
			}
		},
	} );
	const draggedFile = current.find( ( file ) => file.id === draggedId );

	const close = () => {
		setIsOpen( false );
		onCancel?.();
	};

	return (
		<>
			<Button
				ref={ setAnchor }
				className={ triggerClassName }
				variant="tertiary"
				onClick={ () => setIsOpen( true ) }
				aria-expanded={ isOpen }
				aria-label={ label }
				aria-describedby={ valueId }
			>
				<ValueDescription id={ valueId }>
					{ current.length > 0 ? (
						<FilesPreview files={ current } />
					) : (
						<span className="cortext-select-edit__placeholder">
							{ __( 'Add files…', 'cortext' ) }
						</span>
					) }
				</ValueDescription>
			</Button>
			{ isOpen && anchor ? (
				<Popover
					anchor={ anchor }
					placement="bottom-start"
					onClose={ close }
					focusOnMount="firstElement"
				>
					<div className="cortext-files-edit">
						{ current.length > 0 ? (
							<DndContext
								sensors={ sensors }
								collisionDetection={ closestCenter }
								{ ...drag }
							>
								<SortableContext
									items={ current.map( ( file ) => file.id ) }
									strategy={ rectSortingStrategy }
								>
									<ul className="cortext-files-edit__list">
										{ current.map( ( file ) => (
											<SortableFile
												key={ file.id }
												file={ file }
												onRemove={ () => {
													save(
														currentRef.current.filter(
															( entry ) =>
																entry.id !==
																file.id
														)
													);
													// The removed tile takes the focus with it. Keep it
													// in the popover so Escape and clicks outside still
													// close it.
													addButtonRef.current?.focus();
												} }
											/>
										) ) }
									</ul>
								</SortableContext>
								<PopoverDragOverlay
									dropAnimation={ dropAnimation }
								>
									{ draggedFile ? (
										<div
											className="cortext-drag-lift cortext-drag-lift--card cortext-files-edit__drag-copy"
											aria-hidden="true"
										>
											<FileTile file={ draggedFile } />
										</div>
									) : null }
								</PopoverDragOverlay>
							</DndContext>
						) : null }
						<MediaPicker
							allowedTypes={ null }
							multiple
							postId={ rowId }
							title={ __( 'Add files', 'cortext' ) }
							onSelect={ handleAdd }
							render={ ( { open } ) => (
								<Button
									ref={ addButtonRef }
									variant="secondary"
									size="compact"
									onClick={ open }
								>
									{ __( 'Add files', 'cortext' ) }
								</Button>
							) }
						/>
					</div>
				</Popover>
			) : null }
		</>
	);
}
