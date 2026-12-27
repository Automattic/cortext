// The filters of a search as chips, and the list that sets one.
import { Command, useCommandState } from 'cmdk';

import { Icon } from '@wordpress/components';
import { useEffect, useRef, useState } from '@wordpress/element';
import { __, isRTL, sprintf } from '@wordpress/i18n';
import { check, chevronDown, closeSmall } from '@wordpress/icons';

import { listIconForRecord } from '../../documents';
import {
	TOGGLE_TYPES,
	filterLabel,
	filterOptions,
	fold,
	removeFilter,
	setFilter,
	typeLabel,
	visibleTypes,
} from './filterValues';

const PICKER_WIDTH = 280;
const PICKER_GAP = 8;

// The list takes these keys everywhere else in the palette.
const LIST_KEYS = /^(Arrow|Enter$|Home$|End$|Backspace$|Delete$)/;

function FilterChip( { type, filter, isDimmed, isOpen, onPress, ...props } ) {
	const isToggle = TOGGLE_TYPES.includes( type );
	const label = filter ? filterLabel( filter ) : typeLabel( type );
	return (
		<button
			type="button"
			data-filter-type={ type }
			aria-disabled={ isDimmed || undefined }
			aria-pressed={ isToggle ? Boolean( filter ) : undefined }
			aria-haspopup={ isToggle ? undefined : 'listbox' }
			aria-expanded={ isToggle ? undefined : isOpen }
			aria-keyshortcuts={ filter ? 'Delete' : undefined }
			title={ filter ? label : undefined }
			onClick={ ( event ) =>
				! isDimmed && onPress( type, event.currentTarget )
			}
			{ ...props }
		>
			<span>{ label }</span>
			{ ! filter && ! isToggle && (
				<Icon icon={ chevronDown } size={ 16 } />
			) }
		</button>
	);
}

/**
 * The filters of a search, for below its box. Tab reaches them as one stop,
 * and the arrows move between them.
 *
 * @param {Object}   props
 * @param {Object[]} props.filters   Filters set, from `filterValues.js`.
 * @param {Function} props.onChange  Gets a function that changes them.
 * @param {boolean}  props.hasSearch Whether something is typed.
 * @param {Object}   props.values    People and places, from
 *                                   `useSearchFilterValues()`.
 * @param {Function} props.onUse     Called when someone reaches for them.
 * @param {Function} props.onLeave   Goes back to the search box.
 */
export default function SearchFilterBar( {
	filters,
	onChange,
	hasSearch,
	values,
	onUse,
	onLeave,
} ) {
	const barRef = useRef();
	const [ picker, setPicker ] = useState( null );
	const [ tabStop, setTabStop ] = useState( null );
	const setTypes = filters.map( ( { type } ) => type );
	const types = visibleTypes( setTypes, values );
	const filterOf = ( type ) =>
		filters.find( ( filter ) => filter.type === type );

	const change = ( nextFilters ) => {
		setPicker( null );
		onChange( nextFilters );
		onLeave();
	};
	const remove = ( type ) =>
		change( ( current ) => removeFilter( current, type ) );
	const press = ( type, chip ) => {
		if ( TOGGLE_TYPES.includes( type ) ) {
			change( ( current ) =>
				filterOf( type )
					? removeFilter( current, type )
					: setFilter( current, { type, value: 1 } )
			);
			return;
		}
		if ( picker?.type === type ) {
			setPicker( null );
			return;
		}
		const bar = barRef.current.getBoundingClientRect();
		const box = chip.getBoundingClientRect();
		const start = isRTL() ? bar.right - box.right : box.left - bar.left;
		setPicker( {
			type,
			chip,
			start: Math.max(
				PICKER_GAP,
				Math.min( start, bar.width - PICKER_WIDTH - PICKER_GAP )
			),
		} );
	};
	const pick = ( filter ) => {
		if ( filter.type !== 'more' ) {
			change( ( current ) => setFilter( current, filter ) );
		} else if ( TOGGLE_TYPES.includes( filter.value ) ) {
			change( ( current ) =>
				setFilter( current, { type: filter.value, value: 1 } )
			);
		} else {
			// The period comes next, in the same place.
			setPicker( { ...picker, type: filter.value } );
		}
	};

	const handleKeyDown = ( event ) => {
		const { key, target } = event;
		if ( key === 'Escape' ) {
			event.preventDefault();
			event.stopPropagation();
			onLeave();
			return;
		}
		if ( ! LIST_KEYS.test( key ) || event.metaKey || event.ctrlKey ) {
			return;
		}
		event.stopPropagation();
		if ( key === 'Enter' ) {
			return;
		}
		event.preventDefault();
		const forward = isRTL() ? 'ArrowLeft' : 'ArrowRight';
		const type = target.dataset.filterType;
		const focusChip = ( at ) =>
			barRef.current
				.querySelector( `[data-filter-type="${ types[ at ] }"]` )
				?.focus();
		if ( key === 'ArrowLeft' || key === 'ArrowRight' ) {
			focusChip( types.indexOf( type ) + ( key === forward ? 1 : -1 ) );
		} else if ( key === 'Home' || key === 'End' ) {
			focusChip( key === 'Home' ? 0 : types.length - 1 );
		} else if ( key === 'ArrowDown' && ! TOGGLE_TYPES.includes( type ) ) {
			press( type, target );
		} else if ( key === 'ArrowUp' || key === 'ArrowDown' ) {
			onLeave();
		} else if ( filterOf( type ) ) {
			remove( type );
		}
	};

	// On a phone the filter just set can be out of sight.
	const lastSet = setTypes.at( -1 );
	useEffect( () => {
		if ( lastSet ) {
			barRef.current
				.querySelector( `[data-filter-type="${ lastSet }"]` )
				.parentElement.scrollIntoView( {
					block: 'nearest',
					inline: 'nearest',
				} );
		}
	}, [ lastSet, filters ] );

	const stop = types.includes( tabStop ) ? tabStop : types[ 0 ];
	return (
		<div
			className="cortext-search-filters"
			ref={ barRef }
			onFocus={ onUse }
			onPointerEnter={ onUse }
		>
			<div
				className="cortext-search-filters__chips"
				role="toolbar"
				aria-label={ __( 'Filters', 'cortext' ) }
				onKeyDown={ handleKeyDown }
			>
				{ types.map( ( type ) => {
					const filter = filterOf( type );
					return (
						<span
							key={ type }
							className={ `cortext-search-filters__chip${
								filter ? ' is-set' : ''
							}` }
						>
							<FilterChip
								type={ type }
								filter={ filter }
								// Without words there are no titles to look in.
								isDimmed={
									type === 'titles_only' &&
									! hasSearch &&
									! filter
								}
								isOpen={ picker?.type === type }
								onPress={ press }
								tabIndex={ type === stop ? 0 : -1 }
								onFocus={ () => setTabStop( type ) }
							/>
							{ filter && (
								<button
									type="button"
									className="cortext-search-filters__remove"
									// Delete does it from the chip.
									tabIndex={ -1 }
									aria-label={ sprintf(
										/* translators: %s: filter, like "In Tasks" */
										__( 'Remove “%s”', 'cortext' ),
										filterLabel( filter )
									) }
									onClick={ () => remove( type ) }
								>
									<Icon icon={ closeSmall } size={ 16 } />
								</button>
							) }
						</span>
					);
				} ) }
			</div>
			{ picker && (
				<FilterPicker
					key={ picker.type }
					type={ picker.type }
					style={ { insetInlineStart: picker.start } }
					values={ values }
					filter={ filterOf( picker.type ) }
					hidden={ setTypes }
					onPick={ pick }
					onClear={ () => remove( picker.type ) }
					onClose={ () => {
						picker.chip.focus();
						setPicker( null );
					} }
					onBlur={ ( target ) => {
						if ( target !== picker.chip ) {
							setPicker( null );
						}
					} }
				/>
			) }
		</div>
	);
}

// Few enough to read at a glance, so no search box.
const SEARCHABLE_FROM = 8;

// Names that start with what's typed go first.
function matchingOptions( options, search ) {
	const typed = fold( search.trim() );
	const starts = ( { name } ) => fold( name ).startsWith( typed );
	const found = options.filter( ( { name } ) =>
		fold( name ).includes( typed )
	);
	return [
		...found.filter( starts ),
		...found.filter( ( option ) => ! starts( option ) ),
	];
}

// Not cmdk's own input: when the palette behind changes its highlight, cmdk
// takes the focus from any of its inputs back to the palette's.
function PickerInput( { inputRef, ...props } ) {
	const selectedItemId = useCommandState( ( state ) => state.selectedItemId );
	return (
		<input
			ref={ inputRef }
			className="cortext-search-picker__input"
			type="text"
			role="combobox"
			aria-expanded="true"
			aria-autocomplete="list"
			aria-activedescendant={ selectedItemId }
			autoComplete="off"
			spellCheck={ false }
			{ ...props }
		/>
	);
}

/**
 * The list that sets a filter, below its chip.
 *
 * @param {Object}   props
 * @param {string}   props.type    Filter type.
 * @param {?Object}  props.filter  Filter set, if any.
 * @param {Object}   props.values  People and places.
 * @param {string[]} props.hidden  Types set already, which "More" leaves out.
 * @param {Object}   props.style   Position.
 * @param {Function} props.onPick  Sets the filter.
 * @param {Function} props.onClear Removes it.
 * @param {Function} props.onClose Closes the list and goes back to the chip.
 * @param {Function} props.onBlur  Called when focus goes elsewhere.
 */
function FilterPicker( {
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
	const inputRef = useRef();
	const listRef = useRef();
	const [ search, setSearch ] = useState( '' );
	const options = filterOptions( type, values ).filter(
		( { value } ) => type !== 'more' || ! hidden.includes( value )
	);
	const hasSearch = options.length >= SEARCHABLE_FROM;
	const needsValues = type === 'within' || type === 'author';
	const emptyText = () => {
		if ( needsValues && values.status === 'loading' ) {
			return __( 'Loading…', 'cortext' );
		}
		if ( needsValues && values.status === 'error' ) {
			return type === 'within'
				? __(
						'Couldn’t load the pages and collections. Open the list again to retry.',
						'cortext'
				  )
				: __(
						'Couldn’t load the people. Open the list again to retry.',
						'cortext'
				  );
		}
		return options.length > 0
			? __( 'Nothing matches.', 'cortext' )
			: __( 'No page or collection has documents yet.', 'cortext' );
	};
	const anyLabel = {
		within: __( 'Anywhere', 'cortext' ),
		author: __( 'Anyone', 'cortext' ),
		edited: __( 'Any time', 'cortext' ),
		created: __( 'Any time', 'cortext' ),
	}[ type ];

	const shown = matchingOptions( options, search );
	const itemValues = [
		...( filter && ! search ? [ 'any' ] : [] ),
		...shown.map( ( { value } ) => String( value ) ),
	];
	const [ highlighted, setHighlighted ] = useState(
		filter && String( filter.value )
	);

	useEffect( () => {
		inputRef.current?.setAttribute( 'aria-controls', listRef.current.id );
		( inputRef.current ?? listRef.current ).focus();
	}, [ hasSearch ] );

	return (
		<Command
			className="cortext-search-picker"
			label={ typeLabel( type ) }
			loop
			shouldFilter={ false }
			value={
				itemValues.includes( highlighted )
					? highlighted
					: itemValues[ 0 ] ?? ''
			}
			onValueChange={ setHighlighted }
			style={ style }
			onKeyDown={ ( event ) => {
				if ( event.key === 'Escape' ) {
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
				<PickerInput
					inputRef={ inputRef }
					value={ search }
					onChange={ ( event ) => {
						setSearch( event.target.value );
						setHighlighted( undefined );
					} }
					aria-label={ typeLabel( type ) }
					placeholder={
						type === 'within'
							? __( 'Find a page or collection', 'cortext' )
							: __( 'Find a person', 'cortext' )
					}
				/>
			) }
			<Command.List ref={ listRef } label={ typeLabel( type ) }>
				<Command.Empty>{ emptyText() }</Command.Empty>
				{ filter && ! search && (
					<Command.Item value="any" onSelect={ onClear }>
						<span className="cortext-search-picker__icon" />
						<span className="cortext-search-picker__name">
							{ anyLabel }
						</span>
					</Command.Item>
				) }
				{ shown.map( ( { value, name, label, detail, place } ) => (
					<Command.Item
						key={ value }
						value={ String( value ) }
						title={ label ?? name }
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
