import { __ } from '@wordpress/i18n';
import {
	Button,
	Icon,
	MenuGroup,
	MenuItem,
	Notice,
	Popover,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControl as ToggleGroupControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControlOption as ToggleGroupControlOption,
} from '@wordpress/components';
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { dragHandle, moreHorizontal } from '@wordpress/icons';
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
	sortableKeyboardCoordinates,
	useSortable,
	verticalListSortingStrategy,
} from '@dnd-kit/sortable';

import './EditOptionsPopover.scss';

import Chip from './Chip';
import OptionMenu from './OptionMenu';
import { isOptionColorName, pickNextOptionColor } from './optionPalette';
import DeleteOptionDialog from './DeleteOptionDialog';
import {
	useIsSchemaFrozen,
	useOptionGroups,
} from '../collectionFieldsContextObject';
import {
	useFlushFieldRecord,
	useUpdateFieldOptions,
} from '../../hooks/useFieldMutations';
import useSortableDrop from '../../hooks/useSortableDrop';
import { isComposingEvent } from '../../utils/keyboard';
import PopoverDragOverlay, {
	popoverDragListeners,
} from '../PopoverDragOverlay';

// Inlined to avoid pulling `@dnd-kit/utilities` into our explicit deps; it
// only ships `CSS.Transform.toString({x, y, scaleX, scaleY})`.
function transformToString( transform ) {
	if ( ! transform ) {
		return undefined;
	}
	const { x = 0, y = 0, scaleX = 1, scaleY = 1 } = transform;
	return `translate3d(${ x }px, ${ y }px, 0) scaleX(${ scaleX }) scaleY(${ scaleY })`;
}

function slugify( label ) {
	return (
		String( label )
			.toLowerCase()
			.trim()
			.replace( /[^\p{L}\p{N}]+/gu, '-' )
			.replace( /^-+|-+$/g, '' ) || 'option'
	);
}

function uniqueValue( base, taken ) {
	if ( ! taken.includes( base ) ) {
		return base;
	}
	let n = 2;
	while ( taken.includes( `${ base }-${ n }` ) ) {
		n++;
	}
	return `${ base }-${ n }`;
}

function SortableOptionRow( {
	option,
	groups,
	isLocked,
	isMenuOpen,
	isSelected,
	onPick,
	onToggleMenu,
	onCloseMenu,
	onLabelChange,
	onColorChange,
	onGroupChange,
	onIconChange,
	onDelete,
} ) {
	const {
		attributes,
		listeners,
		setNodeRef,
		transform,
		transition,
		isDragging,
	} = useSortable( { id: option.value, disabled: isLocked } );
	const moreRef = useRef( null );
	const style = {
		transform: transformToString( transform ),
		transition,
	};
	const displayColor = isOptionColorName( option.color )
		? option.color
		: undefined;
	const isPickable = typeof onPick === 'function';

	return (
		<div
			ref={ setNodeRef }
			style={ style }
			className={
				'cortext-edit-options-popover__row' +
				( isSelected ? ' is-selected' : '' ) +
				( isDragging ? ' cortext-drop-placeholder' : '' )
			}
		>
			{ ! isLocked && (
				<button
					type="button"
					className="cortext-edit-options-popover__handle"
					aria-label={ __( 'Reorder option', 'cortext' ) }
					{ ...attributes }
					{ ...popoverDragListeners( listeners, isDragging ) }
				>
					<Icon icon={ dragHandle } size={ 18 } />
				</button>
			) }
			{ isPickable ? (
				<button
					type="button"
					className="cortext-edit-options-popover__pick"
					onClick={ onPick }
					aria-pressed={ isSelected }
				>
					<Chip
						label={ option.label }
						color={ displayColor }
						group={ option.group }
						statusIcon={ option.icon }
					/>
				</button>
			) : (
				<span className="cortext-edit-options-popover__row-chip">
					<Chip
						label={ option.label }
						color={ displayColor }
						group={ option.group }
						statusIcon={ option.icon }
					/>
				</span>
			) }
			{ ! isLocked && (
				<Button
					ref={ moreRef }
					icon={ moreHorizontal }
					size="small"
					className="cortext-edit-options-popover__more"
					label={ __( 'Edit option', 'cortext' ) }
					onClick={ onToggleMenu }
					aria-haspopup="menu"
					aria-expanded={ isMenuOpen }
				/>
			) }
			{ isMenuOpen && ! isLocked ? (
				<Popover
					anchor={ moreRef.current }
					placement="right-start"
					offset={ 8 }
					onClose={ onCloseMenu }
					className="cortext-edit-options-popover__submenu"
				>
					<OptionMenu
						option={ option }
						groups={ groups }
						onGroupChange={ onGroupChange }
						onIconChange={ onIconChange }
						onLabelChange={ onLabelChange }
						onColorChange={ onColorChange }
						onDelete={ onDelete }
						onClose={ onCloseMenu }
					/>
				</Popover>
			) : null }
		</div>
	);
}

// The lifted copy of a dragged option. The option stays in the list as the
// place it will land on.
function OptionRowCopy( { option, isPickable, isSelected, isCompact } ) {
	const chip = (
		<Chip
			label={ option.label }
			color={
				isOptionColorName( option.color ) ? option.color : undefined
			}
			group={ option.group }
			statusIcon={ option.icon }
		/>
	);
	return (
		<div
			className={
				'cortext-drag-lift cortext-edit-options-popover__drag-copy' +
				( isCompact ? ' is-compact' : '' )
			}
			aria-hidden="true"
			inert=""
		>
			<div
				className={
					'cortext-edit-options-popover__row' +
					( isSelected ? ' is-selected' : '' )
				}
			>
				<span className="cortext-edit-options-popover__handle">
					<Icon icon={ dragHandle } size={ 18 } />
				</span>
				<span
					className={
						isPickable
							? 'cortext-edit-options-popover__pick'
							: 'cortext-edit-options-popover__row-chip'
					}
				>
					{ chip }
				</span>
				<Button
					icon={ moreHorizontal }
					size="small"
					className="cortext-edit-options-popover__more"
					label={ __( 'Edit option', 'cortext' ) }
					tabIndex={ -1 }
				/>
			</div>
		</div>
	);
}

const GROUP_DROP_PREFIX = 'group:';

// Title above a Status group's options. It is a drop target but never
// dragged itself: dropping an option on it moves the option to the top of
// this group, which is also how an option gets into an empty group.
function GroupHeading( { group } ) {
	const { setNodeRef, transform, transition, isOver } = useSortable( {
		id: GROUP_DROP_PREFIX + group.id,
	} );
	return (
		<div
			ref={ setNodeRef }
			style={ { transform: transformToString( transform ), transition } }
			className={
				'cortext-edit-options-popover__group' +
				( isOver ? ' is-drop-target' : '' )
			}
		>
			{ group.label }
		</div>
	);
}

// Unified options popover used by both the column-header "Edit options…"
// surface and the cell editor. When `onPick` is provided, the chip area
// of each row becomes a click target that commits the option as the
// cell's value; without `onPick` it is just a label and rows are pure
// management. The single search-or-create input at the top filters the
// list and offers a "Create [label]" suggestion when typing a value
// that doesn't exist yet, matching the inline create pattern.
//
// Local state mirrors the saved option list so user edits feel instant;
// each mutation calls `useUpdateFieldOptions` which refetches the field
// record into the entity store, so the next render syncs up via
// `initialOptions`. Deleting an option that has rows referencing it
// pops `DeleteOptionDialog` so the user can clear or replace.
export default function EditOptionsPopover( {
	recordId,
	fieldType,
	initialOptions,
	value,
	variant = 'default',
	onPick,
	onOptionsSaved,
	onRowsChanged,
	onRequestClose,
} ) {
	const update = useUpdateFieldOptions();
	const flush = useFlushFieldRecord();
	const [ options, setOptions ] = useState( () => initialOptions || [] );
	const groups = useOptionGroups( recordId );
	// The group a new Status option goes into. Starts at the first group.
	const [ createGroupIndex, setCreateGroupIndex ] = useState( 0 );
	const [ deleting, setDeleting ] = useState( null );
	const [ search, setSearch ] = useState( '' );
	const [ openMenuValue, setOpenMenuValue ] = useState( null );
	const searchInputRef = useRef( null );
	const popoverRef = useRef( null );
	const lastInitialRef = useRef( initialOptions );
	const dirtyRef = useRef( false );
	const commitSeqRef = useRef( 0 );

	useEffect( () => {
		if ( lastInitialRef.current !== initialOptions ) {
			lastInitialRef.current = initialOptions;
			setOptions( initialOptions || [] );
		}
	}, [ initialOptions ] );

	// On unmount, push the latest field record back into the entity
	// store so the row cells (which subscribe through useEntityRecords)
	// reflect any options the user added/recolored/deleted while the
	// popover was open. Saves go through a write-only path that skips
	// the store update so the table doesn't tear down the open editor
	// on every keystroke; this is the catch-up.
	useEffect( () => {
		return () => {
			if ( dirtyRef.current && recordId ) {
				flush( recordId );
			}
		};
	}, [ flush, recordId ] );

	// The keyboard moves an option past group titles too, so it can join
	// another group, even an empty one.
	const sensors = useSensors(
		useSensor( PointerSensor, { activationConstraint: { distance: 4 } } ),
		useSensor( KeyboardSensor, {
			coordinateGetter: sortableKeyboardCoordinates,
		} )
	);

	const isPickMode = typeof onPick === 'function';
	const isMultiselect = fieldType === 'multiselect';
	const isCompact = variant === 'compact';

	useEffect( () => {
		if ( ! openMenuValue || typeof onRequestClose !== 'function' ) {
			return undefined;
		}
		// tech-debt.md#td-wp-menu-popover-limitations: nested Popovers do not close the host picker
		// when the first outside click is consumed by the child menu.
		const onPointerDown = ( event ) => {
			const target = event.target;
			if ( ! target || typeof target.closest !== 'function' ) {
				return;
			}
			if (
				popoverRef.current?.contains( target ) ||
				target.closest( '.cortext-edit-options-popover__submenu' )
			) {
				return;
			}
			onRequestClose();
		};
		document.addEventListener( 'pointerdown', onPointerDown, true );
		return () =>
			document.removeEventListener( 'pointerdown', onPointerDown, true );
	}, [ onRequestClose, openMenuValue ] );

	const selectedValues = useMemo( () => {
		if ( ! isPickMode ) {
			return new Set();
		}
		if ( Array.isArray( value ) ) {
			return new Set( value );
		}
		if ( value === null || value === undefined || value === '' ) {
			return new Set();
		}
		return new Set( [ value ] );
	}, [ isPickMode, value ] );

	const commit = useCallback(
		async ( nextOptions, migration ) => {
			const seq = ++commitSeqRef.current;
			setOptions( nextOptions );
			const migrations = migration ? [ migration ] : undefined;
			try {
				const result = await update.run(
					recordId,
					nextOptions,
					migrations
				);
				dirtyRef.current = true;
				const savedOptions = Array.isArray( result?.options )
					? result.options
					: nextOptions;
				// The server files options into groups and orders them by
				// group, so take its list back, here and in the host, unless
				// a newer edit has already replaced it. Rows a migration
				// changed need a refresh either way.
				if ( seq === commitSeqRef.current ) {
					setOptions( savedOptions );
					if ( migration ) {
						onOptionsSaved?.( savedOptions, migration );
					} else {
						onOptionsSaved?.( savedOptions );
					}
				}
				if ( migration ) {
					onRowsChanged?.();
				}
				return true;
			} catch {
				// surfaced via update.error.
				return false;
			}
		},
		[ onOptionsSaved, onRowsChanged, recordId, update ]
	);

	const handleLabelChange = ( optionValue, label ) => {
		const next = options.map( ( o ) =>
			o.value === optionValue ? { ...o, label } : o
		);
		commit( next );
	};

	const handleColorChange = async ( optionValue, color ) => {
		const next = options.map( ( o ) => {
			if ( o.value !== optionValue ) {
				return o;
			}
			if ( ! color || ! isOptionColorName( color ) ) {
				const cleared = { ...o };
				delete cleared.color;
				return cleared;
			}
			return { ...o, color };
		} );
		await commit( next );
	};

	// An option that changes group takes the new group's default icon.
	const withGroup = ( option, group ) => {
		if ( option.group === group ) {
			return option;
		}
		const { icon: _icon, ...rest } = option;
		return { ...rest, group };
	};

	const handleGroupChange = ( optionValue, group ) => {
		commit(
			options.map( ( o ) =>
				o.value === optionValue ? withGroup( o, group ) : o
			)
		);
	};

	const handleIconChange = ( optionValue, icon ) => {
		commit(
			options.map( ( o ) =>
				o.value === optionValue ? { ...o, icon } : o
			)
		);
	};

	const handleAdd = async ( rawLabel ) => {
		const label = ( rawLabel ?? search ).trim();
		if ( ! label ) {
			return null;
		}
		const taken = options.map( ( o ) => o.value );
		const newValue = uniqueValue( slugify( label ), taken );
		const color = pickNextOptionColor( options );
		const created = { value: newValue, label, color };
		if ( groups.length > 0 ) {
			created.group = groups[ createGroupIndex ]?.id ?? groups[ 0 ].id;
		}
		const didSave = await commit( [ ...options, created ] );
		if ( ! didSave ) {
			setOptions( options );
			return null;
		}
		setSearch( '' );
		setCreateGroupIndex( 0 );
		return created;
	};

	// Options and group titles by name, for screen readers.
	const labels = useMemo(
		() =>
			new Map( [
				...options.map( ( o ) => [ o.value, o.label ] ),
				...groups.map( ( g ) => [ GROUP_DROP_PREFIX + g.id, g.label ] ),
			] ),
		[ groups, options ]
	);
	const moveOption = ( { active, over } ) => {
		const from = options.findIndex( ( o ) => o.value === active.id );
		if ( from < 0 ) {
			return;
		}
		const overId = String( over.id );
		if ( overId.startsWith( GROUP_DROP_PREFIX ) ) {
			// Land where the preview showed it: dragging down onto a title
			// opens a gap below it (top of that group), dragging up opens one
			// above it (end of the group before).
			let groupIndex = groups.findIndex(
				( g ) => GROUP_DROP_PREFIX + g.id === overId
			);
			const movingUp =
				sortableIds.indexOf( active.id ) >
				sortableIds.indexOf( overId );
			const atEnd = movingUp && groupIndex > 0;
			if ( atEnd ) {
				groupIndex -= 1;
			}
			const group = groups[ groupIndex ].id;
			const rest = options.filter( ( _, index ) => index !== from );
			const rank = ( o ) => groups.findIndex( ( g ) => g.id === o.group );
			const before = rest.filter( ( o ) =>
				atEnd ? rank( o ) <= groupIndex : rank( o ) < groupIndex
			);
			const after = rest.filter( ( o ) => ! before.includes( o ) );
			commit( [
				...before,
				withGroup( options[ from ], group ),
				...after,
			] );
			return;
		}
		const to = options.findIndex( ( o ) => o.value === over.id );
		if ( to < 0 ) {
			return;
		}
		const moved = arrayMove( options, from, to );
		// Dropping onto another group's option moves it into that group.
		if ( groups.length > 0 ) {
			moved[ to ] = withGroup( moved[ to ], options[ to ].group );
		}
		commit( moved );
	};

	const {
		draggedId: draggedValue,
		dropAnimation,
		...drag
	} = useSortableDrop( { labels, onMove: moveOption } );
	const draggedOption = options.find( ( o ) => o.value === draggedValue );

	const handleDeleteRequest = ( option ) => {
		setOpenMenuValue( null );
		setDeleting( option );
	};

	const remainingForReplacement = useMemo(
		() =>
			deleting
				? options.filter( ( o ) => o.value !== deleting.value )
				: [],
		[ deleting, options ]
	);

	const handleDeleteConfirm = async ( migration ) => {
		const target = deleting;
		const next = options.filter( ( o ) => o.value !== target.value );
		const didSave = await commit( next, migration );
		if ( didSave ) {
			setDeleting( null );
		}
	};

	const trimmedSearch = search.trim();
	const lowerSearch = trimmedSearch.toLowerCase();
	const filteredOptions = useMemo( () => {
		if ( ! trimmedSearch ) {
			return options;
		}
		return options.filter( ( o ) =>
			String( o.label ).toLowerCase().includes( lowerSearch )
		);
	}, [ options, trimmedSearch, lowerSearch ] );
	const exactMatch = useMemo(
		() =>
			options.find(
				( o ) => String( o.label ).toLowerCase() === lowerSearch
			),
		[ options, lowerSearch ]
	);
	const isSchemaFrozen = useIsSchemaFrozen();
	// With groups, every group gets a heading, even an empty one, unless a
	// search is hiding its options.
	const sections = useMemo( () => {
		if ( groups.length === 0 ) {
			return [ { group: null, options: filteredOptions } ];
		}
		return groups
			.map( ( group ) => ( {
				group,
				options: filteredOptions.filter(
					( o ) => ( o.group ?? groups[ 0 ].id ) === group.id
				),
			} ) )
			.filter(
				( section ) => ! trimmedSearch || section.options.length > 0
			);
	}, [ filteredOptions, groups, trimmedSearch ] );
	// Drag order follows what is on screen, group titles included, so an
	// option can be dropped on a title.
	const sortableIds = useMemo(
		() =>
			sections.flatMap( ( section ) => [
				...( section.group
					? [ GROUP_DROP_PREFIX + section.group.id ]
					: [] ),
				...section.options.map( ( o ) => o.value ),
			] ),
		[ sections ]
	);
	const canCreate = trimmedSearch && ! exactMatch && ! isSchemaFrozen;
	const previewColor = useMemo(
		() => ( canCreate ? pickNextOptionColor( options ) : null ),
		[ canCreate, options ]
	);
	const selectedOptions = useMemo( () => {
		if ( ! isPickMode || selectedValues.size === 0 ) {
			return [];
		}
		// Preserve the cell's value order rather than the option list's
		// order so newly toggled chips appear at the end where the user
		// last interacted.
		const ordered =
			Array.isArray( value ) && value.length
				? value
				: [ ...selectedValues ];
		return ordered.map( ( v ) => {
			const found = options.find( ( o ) => o.value === v );
			return found ?? { value: v, label: String( v ), color: 'default' };
		} );
	}, [ isPickMode, selectedValues, value, options ] );

	const handleRemoveSelected = ( optionValue ) => {
		if ( isMultiselect ) {
			onPick( optionValue );
		} else {
			onPick( null );
		}
	};

	const inputPrompt = isPickMode
		? __( 'Search or create option', 'cortext' )
		: __( 'Add option', 'cortext' );
	const inputPlaceholder = isCompact
		? __( 'Search options', 'cortext' )
		: inputPrompt;

	const handleCreateAndPick = async () => {
		const created = await handleAdd();
		if ( isPickMode && created?.value ) {
			await onPick( created.value );
		}
	};

	const handlePickExisting = async ( optionValue ) => {
		await onPick( optionValue );
	};

	return (
		<div
			className={
				'cortext-edit-options-popover' +
				( isCompact ? ' cortext-edit-options-popover--compact' : '' )
			}
			ref={ popoverRef }
		>
			{ update.error ? (
				<Notice status="error" isDismissible={ false }>
					{ update.error?.message ||
						__( "Couldn't save options.", 'cortext' ) }
				</Notice>
			) : null }
			<div
				className={
					'cortext-edit-options-popover__token-input' +
					( isCompact || selectedOptions.length === 0
						? ' is-empty'
						: '' )
				}
				onPointerDown={ ( event ) => {
					if ( event.target === event.currentTarget ) {
						searchInputRef.current?.focus();
					}
				} }
			>
				{ ! isCompact &&
					selectedOptions.map( ( opt ) => (
						<Chip
							key={ opt.value }
							label={ opt.label }
							color={ opt.color }
							group={ opt.group }
							statusIcon={ opt.icon }
							onRemove={ () => handleRemoveSelected( opt.value ) }
						/>
					) ) }
				<input
					ref={ searchInputRef }
					type="text"
					className="cortext-edit-options-popover__token-input-field"
					value={ search }
					placeholder={
						! isCompact && selectedOptions.length > 0
							? ''
							: inputPlaceholder
					}
					aria-label={ inputPrompt }
					onChange={ ( event ) => setSearch( event.target.value ) }
					onKeyDown={ ( event ) => {
						if ( isComposingEvent( event ) ) {
							return;
						}
						if (
							canCreate &&
							groups.length > 0 &&
							( event.key === 'ArrowDown' ||
								event.key === 'ArrowUp' )
						) {
							event.preventDefault();
							const step = event.key === 'ArrowDown' ? 1 : -1;
							setCreateGroupIndex(
								( index ) =>
									( index + step + groups.length ) %
									groups.length
							);
							return;
						}
						if ( event.key === 'Enter' && canCreate ) {
							event.preventDefault();
							if ( isPickMode ) {
								handleCreateAndPick();
							} else {
								handleAdd();
							}
							return;
						}
						if (
							! isCompact &&
							event.key === 'Backspace' &&
							search === '' &&
							selectedOptions.length > 0
						) {
							event.preventDefault();
							handleRemoveSelected(
								selectedOptions[ selectedOptions.length - 1 ]
									.value
							);
						}
					} }
				/>
			</div>
			{ filteredOptions.length === 0 &&
			! canCreate &&
			( groups.length === 0 || trimmedSearch ) ? (
				<p className="cortext-edit-options-popover__empty">
					{ trimmedSearch
						? __( 'No options match.', 'cortext' )
						: __( 'No options yet.', 'cortext' ) }
				</p>
			) : (
				<DndContext
					sensors={ sensors }
					collisionDetection={ closestCenter }
					{ ...drag }
				>
					<SortableContext
						items={ sortableIds }
						strategy={ verticalListSortingStrategy }
					>
						<div className="cortext-edit-options-popover__list">
							{ sections.flatMap( ( section ) => [
								section.group ? (
									<GroupHeading
										key={ `group-${ section.group.id }` }
										group={ section.group }
									/>
								) : null,
								...section.options.map( ( option ) => (
									<SortableOptionRow
										key={ option.value }
										option={ option }
										groups={ groups }
										isLocked={ isSchemaFrozen }
										isSelected={ selectedValues.has(
											option.value
										) }
										isMenuOpen={
											openMenuValue === option.value
										}
										onPick={
											isPickMode
												? () =>
														handlePickExisting(
															option.value
														)
												: undefined
										}
										onToggleMenu={ () =>
											setOpenMenuValue( ( prev ) =>
												prev === option.value
													? null
													: option.value
											)
										}
										onCloseMenu={ () =>
											setOpenMenuValue( ( prev ) =>
												prev === option.value
													? null
													: prev
											)
										}
										onLabelChange={ ( label ) =>
											handleLabelChange(
												option.value,
												label
											)
										}
										onColorChange={ ( color ) =>
											handleColorChange(
												option.value,
												color
											)
										}
										onGroupChange={ ( group ) =>
											handleGroupChange(
												option.value,
												group
											)
										}
										onIconChange={ ( icon ) =>
											handleIconChange(
												option.value,
												icon
											)
										}
										onDelete={ () =>
											handleDeleteRequest( option )
										}
									/>
								) ),
							] ) }
						</div>
					</SortableContext>
					<PopoverDragOverlay dropAnimation={ dropAnimation }>
						{ draggedOption ? (
							<OptionRowCopy
								option={ draggedOption }
								isPickable={ isPickMode }
								isSelected={ selectedValues.has(
									draggedOption.value
								) }
								isCompact={ isCompact }
							/>
						) : null }
					</PopoverDragOverlay>
				</DndContext>
			) }
			{ canCreate ? (
				<MenuGroup>
					<MenuItem
						className="cortext-edit-options-popover__create"
						onClick={ () =>
							isPickMode ? handleCreateAndPick() : handleAdd()
						}
					>
						<span className="cortext-edit-options-popover__create-label">
							{ __( 'Create', 'cortext' ) }
						</span>
						<Chip
							label={ trimmedSearch }
							color={ previewColor }
							group={ groups[ createGroupIndex ]?.id }
						/>
					</MenuItem>
					{ groups.length > 0 ? (
						<div className="cortext-edit-options-popover__create-groups">
							<ToggleGroupControl
								label={ __( 'Group', 'cortext' ) }
								hideLabelFromVision
								value={ groups[ createGroupIndex ]?.id }
								onChange={ ( groupId ) => {
									setCreateGroupIndex(
										Math.max(
											0,
											groups.findIndex(
												( g ) => g.id === groupId
											)
										)
									);
									searchInputRef.current?.focus();
								} }
								isBlock
								__next40pxDefaultSize={ false }
								__nextHasNoMarginBottom
							>
								{ groups.map( ( group ) => (
									<ToggleGroupControlOption
										key={ group.id }
										value={ group.id }
										label={ group.label }
									/>
								) ) }
							</ToggleGroupControl>
						</div>
					) : null }
				</MenuGroup>
			) : null }
			{ deleting ? (
				<DeleteOptionDialog
					recordId={ recordId }
					option={ deleting }
					remainingOptions={ remainingForReplacement }
					onConfirm={ handleDeleteConfirm }
					onCancel={ () => setDeleting( null ) }
				/>
			) : null }
		</div>
	);
}
