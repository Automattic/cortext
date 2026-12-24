// The palette's filters as chips, and the list that sets one. The chips are
// the same below the search box and inside it.
import { Command } from 'cmdk';

import { Icon } from '@wordpress/components';
import { useEffect, useRef } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { check, chevronDown, closeSmall } from '@wordpress/icons';

import { listIconForRecord } from '../../documents';
import {
	TOGGLE_TYPES,
	filterLabel,
	filterOptions,
	fold,
	typeLabel,
} from './filterValues';

const LIST_KEYS = /^(Arrow|Enter$|Home$|End$|Backspace$|Delete$)/;

/**
 * @param {Object}   props
 * @param {string[]} props.types     Filter types to show, in order.
 * @param {Object[]} props.filters   Filters set.
 * @param {boolean}  props.hasSearch Whether something is typed.
 * @param {string}   props.className Where the chips are.
 * @param {?string}  props.openType  Type whose list is open.
 * @param {Function} props.onOpen    Opens a type's list below its chip.
 * @param {Function} props.onToggle  Turns "Titles only" on or off.
 * @param {Function} props.onRemove  Removes a filter.
 * @param {Function} props.onLeave   Goes back to the search box.
 */
export function FilterChips( {
	types,
	filters,
	hasSearch,
	className,
	openType,
	onOpen,
	onToggle,
	onRemove,
	onLeave,
} ) {
	const handleKeyDown = ( event ) => {
		const { key, currentTarget, target } = event;
		if ( key === 'Escape' ) {
			event.preventDefault();
			event.stopPropagation();
			onLeave();
			return;
		}
		if ( ! LIST_KEYS.test( key ) ) {
			return;
		}
		// The palette's list takes these keys everywhere else.
		event.stopPropagation();
		const chips = [
			...currentTarget.querySelectorAll( '[data-filter-type]' ),
		];
		const index = chips.indexOf( target );
		const type = target.dataset.filterType;
		if ( key === 'ArrowLeft' || key === 'ArrowRight' ) {
			event.preventDefault();
			const next = chips[ index + ( key === 'ArrowLeft' ? -1 : 1 ) ];
			if ( next ) {
				next.focus();
			} else if ( key === 'ArrowRight' ) {
				onLeave();
			}
		} else if ( key === 'ArrowDown' ) {
			event.preventDefault();
			if ( TOGGLE_TYPES.includes( type ) ) {
				onLeave();
			} else {
				onOpen( type, target );
			}
		} else if ( key === 'ArrowUp' ) {
			event.preventDefault();
			onLeave();
		} else if ( key === 'Backspace' || key === 'Delete' ) {
			event.preventDefault();
			onRemove( type );
		}
	};

	return (
		// eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
		<div
			className={ `cortext-search-filters ${ className }` }
			role="group"
			aria-label={ __( 'Filters', 'cortext' ) }
			onKeyDown={ handleKeyDown }
		>
			{ types.map( ( type ) => {
				const filter = filters.find( ( one ) => one.type === type );
				const isToggle = TOGGLE_TYPES.includes( type );
				// Without words there are no titles to look in.
				const isDimmed =
					type === 'titles_only' && ! hasSearch && ! filter;
				const label = filter
					? filterLabel( filter )
					: typeLabel( type );
				return (
					<span
						key={ type }
						className={ `cortext-search-filters__chip${
							filter ? ' is-set' : ''
						}` }
					>
						<button
							type="button"
							data-filter-type={ type }
							aria-disabled={ isDimmed || undefined }
							title={ filter ? label : undefined }
							aria-pressed={ isToggle ? !! filter : undefined }
							aria-haspopup={ isToggle ? undefined : 'listbox' }
							aria-expanded={
								isToggle ? undefined : openType === type
							}
							onClick={ ( event ) =>
								isToggle
									? ! isDimmed && onToggle( type )
									: onOpen( type, event.currentTarget )
							}
						>
							<span>{ label }</span>
							{ ! filter && ! isToggle && (
								<Icon icon={ chevronDown } size={ 16 } />
							) }
						</button>
						{ filter && (
							<button
								type="button"
								className="cortext-search-filters__remove"
								tabIndex={ -1 }
								aria-label={ sprintf(
									/* translators: %s: filter, like "In Tasks" */
									__( 'Remove “%s”', 'cortext' ),
									label
								) }
								onClick={ () => onRemove( type ) }
							>
								<Icon icon={ closeSmall } size={ 16 } />
							</button>
						) }
					</span>
				);
			} ) }
		</div>
	);
}

// Few enough to read at a glance, so no search box.
const SEARCHABLE_FROM = 8;

function matchName( value, search, keywords ) {
	const name = fold( keywords?.join( ' ' ) ?? '' );
	const at = name.indexOf( fold( search.trim() ) );
	return at === -1 ? 0 : 1 / ( 1 + Math.min( at, 1 ) );
}

/**
 * The list that sets a filter, below its chip.
 *
 * @param {Object}   props
 * @param {string}   props.type    Filter type.
 * @param {?Object}  props.filter  Filter set, if any.
 * @param {Object}   props.values  People and places.
 * @param {string[]} props.hidden  Types set already, which \"More\" leaves out.
 * @param {Object}   props.style   Position.
 * @param {Function} props.onPick  Sets the filter.
 * @param {Function} props.onClear Removes it.
 * @param {Function} props.onClose Closes the list and goes back to the chip.
 * @param {Function} props.onBlur  Called when focus goes elsewhere.
 */
export function FilterPicker( {
	type,
	filter,
	values,
	hidden,
	style,
	onPick,
	onClear,
	onClose,
	onBlur,
} ) {
	const ref = useRef();
	const options = filterOptions( type, values ).filter(
		( { value } ) => type !== 'more' || ! hidden.includes( value )
	);
	const hasSearch = options.length >= SEARCHABLE_FROM;
	const anyLabel = {
		within: __( 'Anywhere', 'cortext' ),
		author: __( 'Anyone', 'cortext' ),
		edited: __( 'Any time', 'cortext' ),
		created: __( 'Any time', 'cortext' ),
	}[ type ];

	useEffect( () => {
		( ref.current.querySelector( 'input' ) ?? ref.current ).focus();
	}, [ hasSearch, type ] );

	return (
		<Command
			ref={ ref }
			className="cortext-search-picker"
			label={ typeLabel( type ) }
			loop
			filter={ matchName }
			defaultValue={ filter ? String( filter.value ) : undefined }
			style={ style }
			onKeyDown={ ( event ) => {
				if ( event.key === 'Escape' ) {
					event.preventDefault();
					onClose();
				}
				if ( event.key === 'Tab' ) {
					event.preventDefault();
					onClose();
				}
				if ( ! event.metaKey && ! event.ctrlKey ) {
					event.stopPropagation();
				}
			} }
			onBlur={ ( event ) => {
				if ( ! event.currentTarget.contains( event.relatedTarget ) ) {
					onBlur( event.relatedTarget );
				}
			} }
		>
			{ hasSearch && (
				<Command.Input
					placeholder={
						type === 'within'
							? __( 'Find a page or collection', 'cortext' )
							: __( 'Find a person', 'cortext' )
					}
				/>
			) }
			<Command.List label={ typeLabel( type ) }>
				<Command.Empty>
					{ __( 'Nothing matches.', 'cortext' ) }
				</Command.Empty>
				{ filter && (
					<Command.Item value="any" onSelect={ onClear }>
						<span className="cortext-search-picker__icon" />
						<span className="cortext-search-picker__name">
							{ anyLabel }
						</span>
					</Command.Item>
				) }
				{ options.map( ( { value, name, label, detail, place } ) => (
					<Command.Item
						key={ value }
						value={ String( value ) }
						keywords={ [ name ] }
						onSelect={ () => onPick( { type, value, name } ) }
					>
						{ place && (
							<span className="cortext-search-picker__icon">
								{ listIconForRecord( place ) }
							</span>
						) }
						<span className="cortext-search-picker__name">
							{ label ?? name }
						</span>
						{ detail && (
							<span className="cortext-search-picker__detail">
								{ detail }
							</span>
						) }
						{ filter?.value === value && (
							<Icon icon={ check } size={ 16 } />
						) }
					</Command.Item>
				) ) }
			</Command.List>
		</Command>
	);
}
